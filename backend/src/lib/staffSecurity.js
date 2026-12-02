import { prisma } from "./prisma.js";
import { logActivity } from "./activityLog.js";
import { notifyAdmins } from "./notify.js";
import { sendAdminReportEmail } from "./email.js";
import { emailShell, paragraph, esc } from "../templates/_shared.js";
import { getBrandSettings } from "../controllers/settings.controller.js";

// Un usuario del equipo intentó algo que su cuenta no permite (entrar a una sección sin acceso, modificar donde solo puede ver,
// tocar precios o montos de un pedido...). La petición ya fue bloqueada por quien la detectó; aquí queda el registro y se avisa
// al admin (correo, WhatsApp y pantalla) y al dueño de la tienda. Con muchos intentos seguidos la cuenta se bloquea sola.
const ALERT_EVERY_MS = 10 * 60 * 1000;
const LOCK_AFTER = 8;
const LOCK_WINDOW_MS = 10 * 60 * 1000;
const lastAlert = new Map();

const KIND_TEXT = {
  SECTION_DENIED: "intentó entrar a una sección a la que no tiene acceso",
  WRITE_DENIED: "intentó modificar una sección donde solo puede ver",
  INVOICE_TAMPER: "intentó cambiar los productos, precios o descuentos de una factura de pedido",
  DATA_DENIED: "intentó ver información de la tienda que no le corresponde",
};

export async function reportStaffViolation({ userId, kind, detail = "", path = "", ip = null }) {
  try {
    const staff = await prisma.vendorStaff.findUnique({
      where: { userId },
      select: { id: true, vendorId: true, isActive: true, user: { select: { fullName: true, email: true } }, vendor: { select: { companyName: true } } },
    });
    if (!staff) return;
    const what = `${staff.user.fullName ?? staff.user.email} ${KIND_TEXT[kind] ?? "hizo algo no autorizado"}${detail ? `: ${detail}` : ""}`;
    await logActivity({
      actorId: userId, actorRole: "VENDOR_STAFF", vendorId: staff.vendorId, action: "security_violation",
      description: `Intento no autorizado: ${what}`, meta: { kind, path, ip },
    });

    // Bloqueo automático por insistir.
    const recent = await prisma.activityLog.count({ where: { actorId: userId, action: "security_violation", createdAt: { gt: new Date(Date.now() - LOCK_WINDOW_MS) } } });
    let locked = false;
    if (recent >= LOCK_AFTER && staff.isActive) {
      await prisma.vendorStaff.update({ where: { id: staff.id }, data: { isActive: false } });
      await prisma.session.updateMany({ where: { userId, revokedAt: null }, data: { revokedAt: new Date() } });
      locked = true;
    }

    const key = `${userId}:${kind}`;
    if (!locked && Date.now() - (lastAlert.get(key) ?? 0) < ALERT_EVERY_MS) return;
    lastAlert.set(key, Date.now());
    if (lastAlert.size > 2000) lastAlert.clear();

    const title = locked ? "Usuario bloqueado por intentos no autorizados" : "Intento no autorizado de un usuario";
    const body = `${staff.vendor.companyName}: ${what}.${locked ? " Su cuenta quedó bloqueada y sus sesiones cerradas." : ""}`;
    await prisma.vendorNotification.create({ data: { vendorId: staff.vendorId, type: "STAFF_ACTIVITY", title, body } }).catch(() => {});
    void notifyAdmins({ category: "approvals", title, body, url: "/admin/tiendas", tag: `staff-violation-${userId}` }).catch(() => {});

    const { siteName } = await getBrandSettings();
    const html = await emailShell({
      preview: title,
      title,
      badge: { label: "Seguridad", color: "#b3261e" },
      storeName: siteName,
      bodyMjml: `${paragraph(`<strong>${esc(staff.vendor.companyName)}</strong>`)}${paragraph(esc(`${what}.`))}${paragraph(locked ? "La cuenta quedó bloqueada y sus sesiones se cerraron. El dueño de la tienda puede reactivarla desde Usuarios." : "La petición fue bloqueada. Si se repite, la cuenta se bloquea sola.")}${paragraph(`Sección o ruta: ${esc(path || "no indicada")}${ip ? ` · IP ${esc(ip)}` : ""}`)}`,
    });
    const admins = await prisma.user.findMany({ where: { role: "ADMIN", deletedAt: null }, select: { email: true } });
    for (const a of admins) await sendAdminReportEmail({ to: a.email, subject: `Seguridad: ${title}`, html, type: "STAFF_SECURITY_ALERT", vendorId: staff.vendorId }).catch(() => {});
  } catch (err) {
    console.error("[seguridad] reporte de intento no autorizado:", err?.message ?? err);
  }
}
