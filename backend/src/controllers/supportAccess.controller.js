import jwt from "jsonwebtoken";
import zlib from "node:zlib";
import { promisify } from "node:util";
import { z } from "zod";
import { prisma } from "../lib/prisma.js";
import { env } from "../config/env.js";
import { AppError } from "../utils/AppError.js";
import { runWithContext } from "../lib/requestContext.js";
import { notifyAdmins } from "../lib/notify.js";
import { sendAdminDirectEmail } from "../lib/email.js";
import { logActivity } from "../lib/activityLog.js";
import { siteLink } from "../lib/siteUrl.js";
import { esc } from "../templates/_shared.js";
import { SUPPORT_GRANT_HOURS, supportOverview, supportStatus } from "../lib/supportAccess.js";
import { dropScreen, pushScreen, readScreen } from "../lib/supportScreen.js";

const gunzip = promisify(zlib.gunzip);
const havana = (date) => new Date(date).toLocaleString("es-CU", { timeZone: "America/Havana", day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit", hour12: false });

const grantExpiry = () => new Date(Date.now() + SUPPORT_GRANT_HOURS * 3_600_000);

async function findVendor(id) {
  const vendor = await prisma.vendor.findUnique({ where: { id }, select: { id: true, companyName: true, email: true, deletedAt: true, userId: true, user: { select: { email: true } } } });
  if (!vendor || vendor.deletedAt) throw new AppError("Tienda no encontrada.", 404);
  return vendor;
}

// El permiso vigente o la solicitud sin responder de una tienda (como mucho hay uno).
async function openAccess(vendorId) {
  const rows = await prisma.supportAccess.findMany({ where: { vendorId, status: { in: ["PENDING", "ACTIVE"] } }, orderBy: { requestedAt: "desc" } });
  return rows.find((r) => supportStatus(r) === "ACTIVE") ?? rows.find((r) => supportStatus(r) === "PENDING") ?? null;
}

// --- Tienda -----------------------------------------------------------------------------------------------------------------
// Solo el dueño (rutas con requireRole("VENDOR")); soporte no puede darse ni alargarse un permiso: estas rutas no están en
// su lista (lib/supportAccess.js).
async function myVendor(req) {
  const vendor = await prisma.vendor.findUnique({ where: { userId: req.user.id }, select: { id: true, companyName: true } });
  if (!vendor) throw new AppError("No tienes una tienda registrada.", 404);
  return vendor;
}

async function myAccess(req) {
  const vendor = await myVendor(req);
  const row = await prisma.supportAccess.findFirst({ where: { id: req.params.id, vendorId: vendor.id } });
  if (!row) throw new AppError("Ese acceso no existe.", 404);
  return { vendor, row };
}

// Aviso al admin por la campana, el teléfono y WhatsApp. Con `email`, también por correo (cuando la tienda da el permiso).
function tellAdmins(vendor, title, body, { email = false } = {}) {
  const url = `/admin/tiendas/${vendor.id}?tab=soporte`;
  void notifyAdmins({ category: "approvals", title, body, url, tag: `support-${vendor.id}` }).catch(() => {});
  if (!email) return;
  void (async () => {
    const admins = await prisma.user.findMany({ where: { role: "ADMIN", deletedAt: null }, select: { email: true } });
    for (const admin of admins) {
      if (!admin.email) continue;
      await sendAdminDirectEmail({ to: admin.email, recipientName: "Administrador", subject: title, message: esc(body), cta: { label: "Abrir el soporte de la tienda", url: siteLink(url) } }).catch(() => {});
    }
  })().catch((err) => console.error("[soporte] correo al admin:", err?.message ?? err));
}

const approvedBody = (vendor, expiresAt) => `${vendor.companyName} permitió el soporte. Puedes entrar a su panel y ver su pantalla hasta el ${havana(expiresAt)} (hora de Cuba).`;

const logStore = (req, vendor, action, description) => logActivity({ actorId: req.user.id, actorRole: "VENDOR", vendorId: vendor.id, action, description });

export async function getMySupportAccess(req, res) {
  const vendor = await myVendor(req);
  res.json(await supportOverview(vendor.id));
}

// La tienda da permiso por su cuenta. Si había una solicitud sin responder, la aprueba.
export async function grantMySupportAccess(req, res) {
  const vendor = await myVendor(req);
  const open = await openAccess(vendor.id);
  if (open && supportStatus(open) === "ACTIVE") throw new AppError("Soporte ya tiene acceso a tu panel.", 409);
  const data = { status: "ACTIVE", grantedById: req.user.id, grantedAt: new Date(), expiresAt: grantExpiry() };
  if (open) await prisma.supportAccess.update({ where: { id: open.id }, data });
  else await prisma.supportAccess.create({ data: { vendorId: vendor.id, ...data } });
  await logStore(req, vendor, "support_access_granted", `Dio acceso de soporte por ${SUPPORT_GRANT_HOURS} horas`);
  tellAdmins(vendor, "Soporte aprobado por la tienda", approvedBody(vendor, data.expiresAt), { email: true });
  res.status(201).json(await supportOverview(vendor.id));
}

export async function approveMySupportAccess(req, res) {
  const { vendor, row } = await myAccess(req);
  if (supportStatus(row) !== "PENDING") throw new AppError("Esa solicitud ya no está pendiente.", 409);
  // La condición sobre el estado evita aprobar algo que se respondió en otra pestaña entre medias.
  const { count } = await prisma.supportAccess.updateMany({
    where: { id: row.id, status: "PENDING" },
    data: { status: "ACTIVE", grantedById: req.user.id, grantedAt: new Date(), expiresAt: grantExpiry() },
  });
  if (!count) throw new AppError("Esa solicitud ya no está pendiente.", 409);
  const fresh = await prisma.supportAccess.findUnique({ where: { id: row.id }, select: { expiresAt: true } });
  await logStore(req, vendor, "support_access_granted", `Aprobó el acceso de soporte por ${SUPPORT_GRANT_HOURS} horas`);
  tellAdmins(vendor, "Soporte aprobado por la tienda", approvedBody(vendor, fresh.expiresAt), { email: true });
  res.json(await supportOverview(vendor.id));
}

// Rechazar una solicitud o quitar un permiso vigente.
export async function endMySupportAccess(req, res) {
  const { vendor, row } = await myAccess(req);
  const status = supportStatus(row);
  if (status !== "PENDING" && status !== "ACTIVE") throw new AppError("Ese acceso ya terminó.", 409);
  const next = status === "PENDING" ? "REJECTED" : "REVOKED";
  await prisma.supportAccess.update({ where: { id: row.id }, data: { status: next, endedAt: new Date() } });
  dropScreen(row.id);
  const what = next === "REJECTED" ? "Rechazó la solicitud de acceso de soporte" : "Quitó el acceso de soporte";
  await logStore(req, vendor, next === "REJECTED" ? "support_access_rejected" : "support_access_revoked", what);
  tellAdmins(vendor, next === "REJECTED" ? "Acceso de soporte rechazado" : "Acceso de soporte retirado", `${vendor.companyName}: ${what.toLowerCase()}.`);
  res.json(await supportOverview(vendor.id));
}

// --- Admin ------------------------------------------------------------------------------------------------------------------
export async function adminGetSupportAccess(req, res) {
  const vendor = await findVendor(req.params.id);
  res.json(await supportOverview(vendor.id));
}

const requestSchema = z.object({ reason: z.string().trim().min(5, "Escribe el motivo: la tienda lo lee antes de aprobar.").max(300) });

export async function adminRequestSupportAccess(req, res) {
  const vendor = await findVendor(req.params.id);
  const { reason } = requestSchema.parse(req.body);
  const open = await openAccess(vendor.id);
  if (open) throw new AppError(supportStatus(open) === "ACTIVE" ? "Ya tienes acceso a esta tienda." : "Ya hay una solicitud esperando respuesta.", 409);
  await prisma.supportAccess.create({ data: { vendorId: vendor.id, reason, requestedById: req.user.id } });
  const body = `Soporte pide entrar a tu panel para ayudarte: «${reason}». Apruébalo o recházalo en tu panel. Sin tu permiso nadie entra.`;
  // La solicitud siempre se avisa (campana, teléfono y WhatsApp), aunque el admin no tenga marcado "Avisar a la tienda".
  await runWithContext({ notifyVendor: true }, async () => {
    await prisma.vendorNotification.create({ data: { vendorId: vendor.id, type: "SUPPORT_ACCESS", title: "Soporte pide acceso a tu panel", body: body.slice(0, 500) } });
  });
  const to = vendor.user?.email ?? vendor.email;
  if (to) {
    void sendAdminDirectEmail({
      to,
      vendorId: vendor.id,
      recipientName: vendor.companyName,
      subject: "Soporte pide acceso a tu panel",
      message:
        `Para ayudarte, el equipo pide entrar a tu panel.\n\nMotivo: ${esc(reason)}\n\n` +
        `Si lo apruebas, el acceso dura ${SUPPORT_GRANT_HOURS} horas y puedes quitarlo cuando quieras. Soporte puede ver tu panel y corregir productos y ajustes; no ve tu contraseña ni tus documentos de identidad, y no cambia tu plan ni tus pagos.\n\n` +
        "Si no esperabas esta solicitud, recházala.",
      cta: { label: "Revisar la solicitud", url: siteLink("/vendedor") },
    }).catch((err) => console.error("[soporte] correo de solicitud:", err?.message ?? err));
  }
  res.status(201).json(await supportOverview(vendor.id));
}

export async function adminCloseSupportAccess(req, res) {
  const vendor = await findVendor(req.params.id);
  const row = await prisma.supportAccess.findFirst({ where: { id: req.params.accessId, vendorId: vendor.id } });
  if (!row) throw new AppError("Ese acceso no existe.", 404);
  if (!["PENDING", "ACTIVE"].includes(supportStatus(row))) throw new AppError("Ese acceso ya terminó.", 409);
  await prisma.supportAccess.update({ where: { id: row.id }, data: { status: "CLOSED", endedAt: new Date() } });
  dropScreen(row.id);
  res.json(await supportOverview(vendor.id));
}

// Entrar: un token propio, atado a la sesión del admin (si la cierra, deja de servir) y al permiso, que se revisa en cada
// petición. Pide el código de confirmación (routes/admin.routes.js).
export async function adminStartSupportSession(req, res) {
  const vendor = await findVendor(req.params.id);
  const row = await prisma.supportAccess.findFirst({ where: { id: req.params.accessId, vendorId: vendor.id } });
  if (!row || supportStatus(row) !== "ACTIVE") throw new AppError("La tienda no tiene un permiso vigente.", 409);
  const seconds = Math.max(60, Math.floor((row.expiresAt.getTime() - Date.now()) / 1000));
  const token = jwt.sign({ sub: req.user.id, purpose: "support", sid: req.user.sid, grant: row.id }, env.jwtSecret, { expiresIn: seconds });
  await logActivity({ actorId: req.user.id, actorRole: "ADMIN", vendorId: vendor.id, action: "support_session_started", description: "Soporte entró al panel de la tienda con su permiso" });
  res.json({ token, expiresAt: row.expiresAt, vendor: { id: vendor.id, companyName: vendor.companyName } });
}

// --- Pantalla en vivo ------------------------------------------------------------------------------------------------------
// La tienda manda lo que cambia en su pantalla (comprimido). Solo el dueño y solo con el permiso vigente.
export async function postMyScreen(req, res) {
  const vendor = await myVendor(req);
  const row = await prisma.supportAccess.findFirst({ where: { id: req.params.id, vendorId: vendor.id } });
  if (!row || supportStatus(row) !== "ACTIVE") throw new AppError("Soporte ya no tiene acceso.", 409, { support: "over" });
  let body;
  try {
    // Comprimido (gzip). Los navegadores sin compresión mandan el JSON tal cual, que empieza por "{".
    const raw = Buffer.isBuffer(req.body) && req.body[0] === 0x7b ? req.body : await gunzip(req.body, { maxOutputLength: 12 * 1024 * 1024 });
    body = JSON.parse(raw.toString("utf8"));
  } catch {
    throw new AppError("Datos de pantalla no válidos.", 400);
  }
  const input = z
    .object({
      stream: z.string().min(8).max(64),
      reset: z.boolean().optional(),
      stop: z.boolean().optional(),
      hidden: z.boolean().optional(),
      path: z.string().max(200).optional(),
      events: z.array(z.any()).optional(),
    })
    .parse(body);
  const out = pushScreen(row.id, { ...input, events: input.events ?? [] });
  if (out.error) throw new AppError(out.error, 400);
  res.json(out);
}

const viewSchema = z.object({ gen: z.coerce.number().int().min(0).default(0), after: z.coerce.number().int().min(0).default(0) });

// El admin pide ver la pantalla (con su código de confirmación) y recibe un permiso corto para ir consultándola.
export async function adminStartScreenView(req, res) {
  const vendor = await findVendor(req.params.id);
  const row = await prisma.supportAccess.findFirst({ where: { id: req.params.accessId, vendorId: vendor.id } });
  if (!row || supportStatus(row) !== "ACTIVE") throw new AppError("La tienda no tiene un permiso vigente.", 409);
  const seconds = Math.max(60, Math.floor((row.expiresAt.getTime() - Date.now()) / 1000));
  const viewToken = jwt.sign({ sub: req.user.id, purpose: "support-view", grant: row.id }, env.jwtSecret, { expiresIn: seconds });
  await prisma.supportAccessAction.create({ data: { accessId: row.id, adminId: req.user.id, method: "GET", path: "/screen", label: "Vio tu pantalla en vivo", status: 200 } });
  res.json({ viewToken });
}

export async function adminReadScreen(req, res) {
  const vendor = await findVendor(req.params.id);
  const row = await prisma.supportAccess.findFirst({ where: { id: req.params.accessId, vendorId: vendor.id } });
  if (!row || supportStatus(row) !== "ACTIVE") throw new AppError("El permiso terminó.", 409, { support: "over" });
  try {
    const token = jwt.verify(String(req.get("x-view-token") ?? ""), env.jwtSecret, { algorithms: ["HS256"] });
    if (token.purpose !== "support-view" || token.sub !== req.user.id || token.grant !== row.id) throw new Error("token");
  } catch {
    throw new AppError("Vuelve a abrir la pantalla.", 403, { support: "view_token" });
  }
  res.json(readScreen(row.id, viewSchema.parse(req.query)));
}
