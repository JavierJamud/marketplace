import { z } from "zod";
import { prisma } from "../lib/prisma.js";
import { AppError } from "../utils/AppError.js";
import { PRIORITY_CODE, canSendNow, enqueueDirect, getSession, isOptedOut, kindEnabled } from "../whatsapp/outbox.js";
import { staffInviteAskText } from "../whatsapp/templates.js";
import { normalizePhone, samePhone } from "../whatsapp/phone.js";
import { CODE_MINUTES, hashCode, newCode } from "../services/whatsappVerify.service.js";
import { assertPhoneFree, assertStaffPhoneFree } from "../lib/phoneUniqueness.js";
import { assertNotBlacklisted } from "../lib/blacklist.js";

// Verificación del WhatsApp de una cuenta (su teléfono), de una tienda (su WhatsApp) o de un usuario del equipo. Un número solo
// recibe avisos después de que su dueño nos envía, desde ese mismo número, el código que se le enseña aquí
// (services/whatsappVerify.service.js). La plataforma no escribe primero.

// Códigos que puede pedir una cuenta por hora (generarlos no envía nada; el tope evita llenar la tabla).
const PER_ACCOUNT_HOURLY = 15;

// "staff-invite": el número de alguien a quien la tienda va a dar de alta (todavía no es usuario); lo pide el dueño con `phone`.
// `ask`: solo para "staff-invite". La plataforma le escribe al número y la persona responde ACEPTAR o RECHAZAR (en vez de enviar un código).
const targetSchema = z.object({ target: z.enum(["user", "vendor", "staff", "staff-invite"]), staffId: z.string().max(40).optional(), phone: z.string().max(30).optional(), ask: z.boolean().optional(), long: z.boolean().optional() });

// Horas que vale el código que la tienda le pasa a una persona de su equipo (la ventana de conversación de WhatsApp es de 24 h).
const LONG_HOURS = 24;


// A quién se le confirma el número: la cuenta que hizo la solicitud, o la tienda de la que esa cuenta es dueña.
async function subjectOf(req, target, staffId, phone) {
  if (target === "staff-invite") {
    if (req.user.role !== "VENDOR") throw new AppError("Solo el dueño de la tienda puede verificar el número de un usuario nuevo.", 403);
    const vendor = await prisma.vendor.findUnique({ where: { userId: req.user.id }, select: { id: true, deletedAt: true } });
    if (!vendor || vendor.deletedAt) throw new AppError("Tienda no encontrada.", 404);
    return { target: "STAFF_INVITE", userId: req.user.id, vendorId: vendor.id, phone: normalizePhone(phone), verifiedPhone: null, verifiedAt: null, save: async () => {} };
  }
  if (target === "staff") {
    // El personal solo puede el suyo (se ignora staffId); el dueño, el de su propio equipo.
    const where = req.user.role === "VENDOR_STAFF" ? { userId: req.user.id } : { id: staffId ?? "", vendor: { userId: req.user.id } };
    const staff = await prisma.vendorStaff.findFirst({
      where,
      select: { id: true, userId: true, vendorId: true, isActive: true, phone: true, whatsappTables: true, whatsappVerifiedPhone: true, whatsappVerifiedAt: true, vendor: { select: { deletedAt: true } } },
    });
    if (!staff || !staff.isActive || staff.vendor.deletedAt) throw new AppError("Usuario no encontrado.", 404);
    return {
      target: "STAFF", userId: staff.userId, vendorId: staff.vendorId, phone: normalizePhone(staff.phone),
      verifiedPhone: staff.whatsappVerifiedPhone, verifiedAt: staff.whatsappVerifiedAt, tablesOn: staff.whatsappTables,
      save: (data) => prisma.vendorStaff.update({ where: { id: staff.id }, data }),
    };
  }
  if (target === "vendor") {
    const vendor = await prisma.vendor.findUnique({
      where: { userId: req.user.id },
      select: { id: true, deletedAt: true, whatsapp: true, whatsappVerifiedPhone: true, whatsappVerifiedAt: true, whatsappNoticesOff: true },
    });
    if (!vendor || vendor.deletedAt) throw new AppError("Solo el dueño de la tienda puede confirmar su WhatsApp.", 403);
    return {
      target: "VENDOR", userId: req.user.id, vendorId: vendor.id, phone: normalizePhone(vendor.whatsapp),
      verifiedPhone: vendor.whatsappVerifiedPhone, verifiedAt: vendor.whatsappVerifiedAt, noticesOff: vendor.whatsappNoticesOff,
      save: (data) => prisma.vendor.update({ where: { id: vendor.id }, data }),
    };
  }
  const user = await prisma.user.findUnique({
    where: { id: req.user.id },
    select: { id: true, phone: true, whatsappVerifiedPhone: true, whatsappVerifiedAt: true, whatsappPromos: true },
  });
  if (!user) throw new AppError("Inicia sesión de nuevo.", 401);
  return {
    target: "USER", userId: user.id, vendorId: null, phone: normalizePhone(user.phone),
    verifiedPhone: user.whatsappVerifiedPhone, verifiedAt: user.whatsappVerifiedAt, promos: user.whatsappPromos,
    save: (data) => prisma.user.update({ where: { id: user.id }, data }),
  };
}

function codesAvailable(session) {
  return canSendNow(session) && kindEnabled(session, "verify");
}

// Público: ¿la plataforma puede enviar códigos ahora? El registro lo usa para mostrar o no la opción.
export async function getAvailability(req, res) {
  res.json({ available: codesAvailable(await getSession()) });
}

export async function getStatus(req, res) {
  const { target, staffId, phone } = targetSchema.parse(req.query);
  const subject = await subjectOf(req, target, staffId, phone);
  const verified = Boolean(subject.phone && subject.verifiedPhone && samePhone(subject.verifiedPhone, subject.phone));
  const optedOut = subject.phone ? await isOptedOut(subject.phone) : false;
  res.json({
    available: codesAvailable(await getSession()),
    phone: subject.phone,
    hasPhone: Boolean(subject.phone),
    verified,
    verifiedAt: verified ? subject.verifiedAt : null,
    optedOut,
    // Solo tiendas: le llegan si confirmó el número de ahora (o el admin se los activó), no los apagó y no respondió BAJA.
    ...(subject.target === "VENDOR" ? { noticesOn: Boolean(verified && !subject.noticesOff && !optedOut) } : {}),
    ...(subject.target === "STAFF" ? { noticesOn: Boolean(verified && subject.tablesOn && !optedOut) } : {}),
    // Solo personas: si eligió recibir ofertas y recordatorios de tiendas por WhatsApp (Bloque 157).
    ...(subject.target === "USER" ? { promos: Boolean(subject.promos) } : {}),
  });
}

export async function startVerification(req, res) {
  const { target, staffId, phone, ask, long } = targetSchema.parse(req.body);
  const subject = await subjectOf(req, target, staffId, phone);
  if (!subject.phone) throw new AppError("Primero guarda un número de teléfono.", 400);
  // El código largo (24 horas, con el mensaje listo para mandárselo a la persona) lo pide el dueño para alguien de su equipo.
  const longCode = !!long && subject.target === "STAFF" && req.user.role === "VENDOR";
  // Un usuario nuevo no puede usar un número que ya tiene otra cuenta ni uno de la lista negra: se dice antes de pedir el código.
  if (subject.target === "STAFF_INVITE") {
    await assertNotBlacklisted({ phone: subject.phone });
    await assertPhoneFree(subject.phone, {}, "Ese teléfono ya lo usa otra cuenta.");
    await assertStaffPhoneFree(subject.phone);
  }
  const session = await getSession();
  // El número vinculado es el de la plataforma: no puede verificarse escribiéndose a sí mismo.
  if (samePhone(subject.phone, session.phone)) {
    throw new AppError("Ese es el número desde el que Baznova envía los mensajes. Para recibir avisos usa otro número.", 400, { reason: "PLATFORM_NUMBER" });
  }
  if (!codesAvailable(session) || !session.phone) {
    throw new AppError("Ahora mismo no se pueden verificar números de WhatsApp. Prueba más tarde.", 409);
  }
  const hourAgo = new Date(Date.now() - 60 * 60 * 1000);
  if ((await prisma.whatsappVerification.count({ where: { userId: subject.userId, createdAt: { gt: hourAgo } } })) >= PER_ACCOUNT_HOURLY) {
    throw new AppError("Ya pediste varios códigos. Espera una hora y prueba de nuevo.", 429);
  }

  // La plataforma le escribe una vez y la persona solo responde ACEPTAR o RECHAZAR. Límites para que nadie lo use para molestar:
  // no a quien respondió BAJA, y como mucho 3 mensajes por número cada 24 horas (de cualquier tienda).
  if (ask && subject.target === "STAFF_INVITE") {
    if (await isOptedOut(subject.phone)) {
      throw new AppError("Esa persona pidió no recibir mensajes de Baznova (respondió BAJA). Verifica su número con la otra opción: que ella nos escriba el código.", 409, { reason: "OPTED_OUT" });
    }
    const dayAgo = new Date(Date.now() - 24 * 60 * 60 * 1000);
    if ((await prisma.whatsappVerification.count({ where: { target: "STAFF_INVITE", mode: "ASK", phone: subject.phone, createdAt: { gt: dayAgo } } })) >= 3) {
      throw new AppError("Ya le enviamos varios mensajes a ese número hoy. Espera a que responda o prueba con la otra opción.", 429);
    }
    const vendor = await prisma.vendor.findUnique({ where: { id: subject.vendorId }, select: { companyName: true } });
    const row = await prisma.whatsappVerification.create({
      data: { target: "STAFF_INVITE", mode: "ASK", userId: subject.userId, vendorId: subject.vendorId, phone: subject.phone, codeHash: `ask-${newCode()}`, expiresAt: new Date(Date.now() + CODE_MINUTES * 60 * 1000) },
    });
    await enqueueDirect({
      phone: subject.phone, kind: "verify", audience: "VENDOR", userId: subject.userId, vendorId: subject.vendorId,
      body: staffInviteAskText({ storeName: vendor?.companyName ?? "Una tienda" }), priority: PRIORITY_CODE, ttlMs: CODE_MINUTES * 60 * 1000,
    });
    return res.json({ id: row.id, phone: subject.phone, mode: "ask", expiresInSec: CODE_MINUTES * 60 });
  }

  const code = newCode();
  const minutes = longCode ? LONG_HOURS * 60 : CODE_MINUTES;
  const verification = await prisma.whatsappVerification.create({
    data: {
      target: subject.target, userId: subject.userId, vendorId: subject.vendorId, phone: subject.phone,
      codeHash: hashCode(code), expiresAt: new Date(Date.now() + minutes * 60 * 1000),
    },
  });
  const platformPhone = normalizePhone(session.phone);
  // El mensaje ya va escrito: en WhatsApp la persona solo toca Enviar.
  const link = `https://wa.me/${platformPhone.slice(1)}?text=${encodeURIComponent(`Verificar mi WhatsApp: ${code}`)}`;
  const out = { id: verification.id, code, phone: subject.phone, platformPhone, link, expiresInSec: minutes * 60 };
  if (longCode) {
    // Lo que la tienda le manda a la persona (desde su propio WhatsApp, por ejemplo) para que ella nos envíe el código.
    const [person, vendor] = await Promise.all([
      prisma.user.findUnique({ where: { id: subject.userId }, select: { fullName: true } }),
      prisma.vendor.findUnique({ where: { id: subject.vendorId }, select: { companyName: true } }),
    ]);
    const first = (person?.fullName ?? "").trim().split(/\s+/)[0] || "hola";
    const message = [
      `Hola ${first}, soy de ${vendor?.companyName ?? "la tienda"}. Para recibir tus avisos por WhatsApp en Baznova, envía este mensaje al número de Baznova ${platformPhone}, desde este mismo WhatsApp:`,
      "",
      `Verificar mi WhatsApp: ${code}`,
      "",
      `Tienes ${LONG_HOURS} horas. O toca este enlace y solo pulsa Enviar: ${link}`,
    ].join("\n");
    out.long = true;
    out.hours = LONG_HOURS;
    out.message = message;
    // Abre WhatsApp con ese texto hacia la persona, para mandárselo desde el teléfono de la tienda.
    out.personLink = `https://wa.me/${subject.phone.replace(/\D/g, "")}?text=${encodeURIComponent(message)}`;
  }
  res.json(out);
}

// Cómo va una verificación. La pantalla pregunta cada pocos segundos mientras espera el mensaje.
export async function getVerificationState(req, res) {
  const { target, staffId, phone, id } = targetSchema.extend({ id: z.string().max(40) }).parse(req.query);
  const subject = await subjectOf(req, target, staffId, phone);
  const row = await prisma.whatsappVerification.findFirst({ where: { id, userId: subject.userId, target: subject.target } });
  if (!row) throw new AppError("Ese código ya no existe. Pide uno nuevo.", 404);
  const verifiedNow = subject.phone && subject.verifiedPhone && samePhone(subject.verifiedPhone, subject.phone);
  if (row.verifiedAt || (row.consumedAt && verifiedNow)) return res.json({ state: "VERIFIED" });
  // Respondió RECHAZAR a la confirmación de un usuario nuevo.
  if (row.declinedAt) return res.json({ state: "DECLINED" });
  if (!subject.phone || !samePhone(row.phone, subject.phone)) return res.json({ state: "PHONE_CHANGED" });
  if (row.consumedAt || row.expiresAt.getTime() <= Date.now()) return res.json({ state: "EXPIRED" });
  // Llegó, pero desde otro número ("?" = WhatsApp no dejó ver cuál).
  if (row.fromPhone) return res.json({ state: "WRONG_NUMBER", from: row.fromPhone === "?" ? null : row.fromPhone.slice(-4) });
  res.json({ state: "WAITING" });
}

export async function disableWhatsapp(req, res) {
  const { target, staffId } = targetSchema.parse(req.body);
  const subject = await subjectOf(req, target, staffId);
  // La tienda apaga sus avisos sin perder el número confirmado: si los vuelve a encender no le pedimos otro código.
  if (subject.target === "VENDOR") await subject.save({ whatsappNoticesOff: true });
  else if (subject.target === "STAFF") await subject.save({ whatsappTables: false });
  else await subject.save({ whatsappVerifiedPhone: null, whatsappVerifiedAt: null });
  res.json({ verified: false, noticesOn: false });
}

// La tienda vuelve a encender los avisos que había apagado. Sin verificar de nuevo solo si ese mismo número ya está confirmado:
// un número nuevo, o uno que respondió BAJA, se verifica otra vez (así se sabe que quiere recibir mensajes).
export async function enableVendorWhatsapp(req, res) {
  const subject = await subjectOf(req, "vendor");
  if (!subject.phone) throw new AppError("Primero guarda el WhatsApp de la tienda.", 400);
  if (!subject.verifiedPhone || !samePhone(subject.verifiedPhone, subject.phone)) {
    throw new AppError("Verifica tu WhatsApp para recibir avisos.", 409, { reason: "NEEDS_CODE" });
  }
  if (await isOptedOut(subject.phone)) {
    throw new AppError("Respondiste BAJA desde este número. Para volver a recibir avisos verifícalo otra vez.", 409, { reason: "OPTED_OUT" });
  }
  await subject.save({ whatsappNoticesOff: false });
  res.json({ noticesOn: true });
}

// Volver a encender los avisos de mesa de un usuario del equipo: sin código solo si ese mismo número ya está confirmado.
export async function enableStaffWhatsapp(req, res) {
  const { staffId } = z.object({ staffId: z.string().max(40).optional() }).parse(req.body ?? {});
  const subject = await subjectOf(req, "staff", staffId);
  if (!subject.phone || !subject.verifiedPhone || !samePhone(subject.verifiedPhone, subject.phone)) {
    throw new AppError("Verifica el WhatsApp para recibir avisos.", 409, { reason: "NEEDS_CODE" });
  }
  if (await isOptedOut(subject.phone)) {
    throw new AppError("Desde ese número se respondió BAJA. Para volver a recibir avisos verifícalo otra vez.", 409, { reason: "OPTED_OUT" });
  }
  await subject.save({ whatsappTables: true });
  res.json({ noticesOn: true });
}

// Ofertas y recordatorios de tiendas por WhatsApp para la persona (Bloque 157). Encenderlos pide el número confirmado y que
// no haya respondido BAJA; apagarlos siempre se puede.
const promosSchema = z.object({ on: z.boolean() });
export async function setWhatsappPromos(req, res) {
  const { on } = promosSchema.parse(req.body ?? {});
  const subject = await subjectOf(req, "user");
  if (on) {
    if (!subject.phone || !subject.verifiedPhone || !samePhone(subject.verifiedPhone, subject.phone)) {
      throw new AppError("Primero verifica tu WhatsApp.", 409, { reason: "NEEDS_CODE" });
    }
    if (await isOptedOut(subject.phone)) {
      throw new AppError("Respondiste BAJA desde este número. Para volver a recibir mensajes verifícalo otra vez.", 409, { reason: "OPTED_OUT" });
    }
  }
  await subject.save({ whatsappPromos: on });
  res.json({ promos: on });
}
