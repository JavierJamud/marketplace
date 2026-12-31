import crypto from "node:crypto";
import { prisma } from "../lib/prisma.js";
import { logActivity } from "../lib/activityLog.js";
import { PRIORITY_CODE, enqueueDirect } from "../whatsapp/outbox.js";
import { normalizePhone, phoneVariants, samePhone, sameWhatsappPhone } from "../whatsapp/phone.js";
import { verifiedReplyText, wrongNumberReplyText } from "../whatsapp/templates.js";

// Bloque 172 (pedido explícito — "que el cliente sea el primero en escribirnos... que envíe el código a ese WhatsApp"):
// verificación al revés. La plataforma enseña un código, la persona lo envía desde su WhatsApp al número de la plataforma y
// aquí se comprueba que llegó desde el número que registró. La plataforma nunca escribe primero.

export const CODE_PREFIX = "BAZNOVA";
export const CODE_MINUTES = 15;
// Sin 0, O, 1 ni I, que se confunden al copiarlos a mano.
const ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";
const CODE_RE = new RegExp(`${CODE_PREFIX}[\\s-]*([${ALPHABET}]{6})(?![A-Z0-9])`, "i");
// Un código que llega desde otro número se contesta pocas veces: nadie puede usar la plataforma para llenar un chat.
const MAX_WRONG_REPLIES = 3;

export function newCode() {
  return `${CODE_PREFIX}-${Array.from({ length: 6 }, () => ALPHABET[crypto.randomInt(ALPHABET.length)]).join("")}`;
}

// El código se guarda como huella: al llegar un mensaje se busca por ella.
export const hashCode = (code) => crypto.createHash("sha256").update(String(code).toUpperCase()).digest("hex");

// El código dentro de un mensaje cualquiera, o null.
export function codeInText(text) {
  const found = String(text ?? "").match(CODE_RE);
  return found ? `${CODE_PREFIX}-${found[1].toUpperCase()}` : null;
}

// Guarda el número como confirmado donde corresponde, solo si sigue siendo el que está registrado. Devuelve los datos para la
// respuesta, o null si la persona ya lo cambió (o la cuenta no existe).
async function confirmSubject(row, now) {
  const confirmed = { whatsappVerifiedPhone: row.phone, whatsappVerifiedAt: now };
  if (row.target === "VENDOR") {
    const vendor = row.vendorId ? await prisma.vendor.findUnique({ where: { id: row.vendorId }, select: { whatsapp: true, deletedAt: true } }) : null;
    if (!vendor || vendor.deletedAt || !samePhone(vendor.whatsapp, row.phone)) return null;
    await prisma.vendor.update({ where: { id: row.vendorId }, data: { ...confirmed, whatsappNoticesOff: false } });
    return {};
  }
  // Número de alguien a quien la tienda va a dar de alta: todavía no existe como usuario. Solo queda comprobado que ese número
  // tiene WhatsApp y que su dueño envió el código; al crear al usuario se vuelve a leer esta comprobación.
  if (row.target === "STAFF_INVITE") {
    const vendor = row.vendorId ? await prisma.vendor.findUnique({ where: { id: row.vendorId }, select: { companyName: true, deletedAt: true } }) : null;
    if (!vendor || vendor.deletedAt) return null;
    return { storeName: vendor.companyName };
  }
  if (row.target === "STAFF") {
    const staff = await prisma.vendorStaff.findUnique({ where: { userId: row.userId }, select: { id: true, phone: true, isActive: true, vendor: { select: { companyName: true } } } });
    if (!staff || !staff.isActive || !samePhone(staff.phone, row.phone)) return null;
    await prisma.vendorStaff.update({ where: { id: staff.id }, data: { ...confirmed, whatsappTables: true } });
    return { storeName: staff.vendor.companyName };
  }
  const user = await prisma.user.findUnique({ where: { id: row.userId }, select: { phone: true, deletedAt: true } });
  if (!user || user.deletedAt || !samePhone(user.phone, row.phone)) return null;
  await prisma.user.update({ where: { id: row.userId }, data: confirmed });
  return {};
}

// Todo intento de verificar un WhatsApp queda en Actividad (admin), con quién lo pidió y desde qué número llegó el código: así se
// ve si alguien intenta verificar un número que no es suyo.
const actorRoleOf = (row) => (row.target === "VENDOR" ? "VENDOR" : row.target === "USER" ? "CUSTOMER" : "VENDOR_STAFF");
const last4 = (p) => String(p ?? "").replace(/\D/g, "").slice(-4);
function logAttempt(row, action, description, meta) {
  logActivity({ actorId: row.userId, actorRole: actorRoleOf(row), vendorId: row.vendorId ?? null, action, description, meta: { target: row.target, registeredEnding: last4(row.phone), ...meta } });
}

function reply(row, phone, body) {
  return enqueueDirect({ phone, kind: "verify", audience: row.target === "USER" ? "CLIENT" : "VENDOR", userId: row.userId, vendorId: row.vendorId, body, priority: PRIORITY_CODE, ttlMs: 10 * 60 * 1000 });
}

// Un mensaje que llegó al número de la plataforma. `phone` es el de quien escribe (null si WhatsApp solo dio su id interno
// `lid`); `isContact(telefono, lid)` pregunta a WhatsApp si ese id es el de ese teléfono. Devuelve true si el mensaje traía un
// código (haya servido o no). A un código desconocido o vencido no se le contesta nada.
export async function handleVerificationMessage({ text, phone = null, lid = null, isContact = null, now = new Date() }) {
  const code = codeInText(text);
  if (!code) return false;
  const row = await prisma.whatsappVerification.findFirst({ where: { codeHash: hashCode(code), consumedAt: null, expiresAt: { gt: now } } });
  if (!row) return true;
  const sender = normalizePhone(phone);
  let same = !!sender && sameWhatsappPhone(sender, row.phone);
  if (!same && !sender && lid && isContact) same = await isContact(row.phone, lid).catch(() => false);
  if (!same) {
    await prisma.whatsappVerification.update({ where: { id: row.id }, data: { fromPhone: sender ?? "?", attempts: { increment: 1 } } });
    if (row.attempts < MAX_WRONG_REPLIES + 2) {
      logAttempt(row, "whatsapp_wrong_number", `Alguien envió el código de verificación de WhatsApp desde otro número (termina en ${sender ? last4(sender) : "desconocido"}); el registrado termina en ${last4(row.phone)}. No se verificó.`, { from: sender ?? null, attempt: row.attempts + 1 });
    }
    if (sender && row.attempts < MAX_WRONG_REPLIES) await reply(row, sender, wrongNumberReplyText());
    return true;
  }
  // updateMany con consumedAt null: si el mensaje llega dos veces, solo una lo usa.
  const claimed = await prisma.whatsappVerification.updateMany({ where: { id: row.id, consumedAt: null }, data: { consumedAt: now } });
  if (!claimed.count) return true;
  const done = await confirmSubject(row, now);
  if (!done) return true;
  logAttempt(row, "whatsapp_verified", `WhatsApp verificado: el código llegó desde el número registrado (termina en ${last4(row.phone)}).`, { from: sender ?? null });
  await prisma.whatsappVerification.update({ where: { id: row.id }, data: { verifiedAt: now, fromPhone: null } });
  // Los otros códigos que hubiera pedido para lo mismo ya no hacen falta.
  await prisma.whatsappVerification.updateMany({ where: { userId: row.userId, target: row.target, consumedAt: null }, data: { consumedAt: now } });
  // Quien verifica quiere los avisos: se quita la baja que hubiera dado antes respondiendo BAJA.
  await prisma.whatsappOptOut.deleteMany({ where: { phone: { in: [...phoneVariants(row.phone), ...(sender ? phoneVariants(sender) : [])] } } });
  await reply(row, sender ?? row.phone, verifiedReplyText({ target: row.target, storeName: done.storeName }));
  return true;
}
