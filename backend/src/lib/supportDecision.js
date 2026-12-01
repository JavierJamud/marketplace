import { prisma } from "./prisma.js";
import { notifyAdmins } from "./notify.js";
import { sendAdminDirectEmail } from "./email.js";
import { logActivity } from "./activityLog.js";
import { siteLink } from "./siteUrl.js";
import { esc } from "../templates/_shared.js";
import { SUPPORT_GRANT_HOURS } from "./supportAccess.js";

// Lo que pasa cuando la tienda contesta una solicitud de soporte, venga de su panel o de su WhatsApp (la respuesta de WhatsApp
// la atiende services/supportWhatsapp.service.js). Un solo lugar, para que las dos vías hagan exactamente lo mismo.
export const havana = (date) => new Date(date).toLocaleString("es-CU", { timeZone: "America/Havana", day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit", hour12: false });
export const grantExpiry = () => new Date(Date.now() + SUPPORT_GRANT_HOURS * 3_600_000);

// Aviso al admin por la campana, el teléfono y WhatsApp. Con `email`, también por correo (cuando la tienda da el permiso).
export function tellAdmins(vendor, title, body, { email = false } = {}) {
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

export const approvedBody = (vendor, expiresAt, via = "PANEL") =>
  `${vendor.companyName} permitió el soporte${via === "WHATSAPP" ? " por WhatsApp" : ""}. Puedes entrar a su panel y ver su pantalla hasta el ${havana(expiresAt)} (hora de Cuba).`;

const logStore = (vendor, actorId, action, description) => logActivity({ actorId, actorRole: "VENDOR", vendorId: vendor.id, action, description });

// Da el permiso a una solicitud pendiente. La condición sobre el estado evita aprobar algo que ya se respondió por otro lado
// (otra pestaña, o el panel y WhatsApp a la vez). Devuelve { ok: false } si ya no estaba pendiente.
export async function approvePending({ vendor, row, actorId, via }) {
  const expiresAt = grantExpiry();
  const { count } = await prisma.supportAccess.updateMany({
    where: { id: row.id, status: "PENDING" },
    data: { status: "ACTIVE", grantedById: actorId, grantedAt: new Date(), expiresAt, grantedVia: via },
  });
  if (!count) return { ok: false };
  await logStore(vendor, actorId, "support_access_granted", `Aprobó el acceso de soporte por ${SUPPORT_GRANT_HOURS} horas${via === "WHATSAPP" ? " (por WhatsApp)" : ""}`);
  tellAdmins(vendor, "Soporte aprobado por la tienda", approvedBody(vendor, expiresAt, via), { email: true });
  return { ok: true, expiresAt };
}

export async function rejectPending({ vendor, row, actorId, via }) {
  const { count } = await prisma.supportAccess.updateMany({
    where: { id: row.id, status: "PENDING" },
    data: { status: "REJECTED", endedAt: new Date(), endedVia: via },
  });
  if (!count) return { ok: false };
  const what = `Rechazó la solicitud de acceso de soporte${via === "WHATSAPP" ? " por WhatsApp" : ""}`;
  await logStore(vendor, actorId, "support_access_rejected", what);
  tellAdmins(vendor, "Acceso de soporte rechazado", `${vendor.companyName}: ${what.toLowerCase()}.`);
  return { ok: true };
}
