import { prisma } from "./prisma.js";
import { env } from "../config/env.js";
import { enqueueAgentOrderNotice, isOptedOut } from "../whatsapp/outbox.js";
import { samePhone } from "../whatsapp/phone.js";
import { agentOrderText } from "../whatsapp/templates.js";
import { sendAgentOrderEmail } from "./email.js";

// Aviso a un agente de un pedido hecho con SU código. Por pantalla (su panel y su teléfono) y por WhatsApp; si el WhatsApp no
// se puede mandar, o no sale en unas horas, le llega por correo (jobs/agentOrderAlerts.job.js). El aviso no lleva el teléfono ni
// la dirección del cliente: el agente ve solo lo de sus ventas.
export const WHATSAPP_WAIT_MS = 2 * 60 * 60 * 1000;

const moneyText = (n, c) => `${Number(n).toLocaleString("es-CU", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${c}`;

export function describeOrder(order) {
  const totals = new Map();
  for (const i of order.items) totals.set(i.currency, (totals.get(i.currency) ?? 0) + Number(i.price) * i.quantity);
  return {
    code: order.code,
    customer: String(order.customerName ?? "Un cliente").trim().split(/\s+/)[0],
    items: order.items.slice(0, 6).map((i) => `${i.quantity} × ${i.name}`),
    more: Math.max(0, order.items.length - 6),
    total: [...totals].map(([c, n]) => moneyText(n, c)).join(" + "),
  };
}

const panelUrl = () => `${env.frontendUrl.split(",")[0].trim().replace(/\/+$/, "")}/vendedor/mis-ventas?tab=pedidos`;

// Se llama al crearse un pedido con agente. Solo avisa a quien tiene "solo ve sus pedidos" y "recibe avisos de pedidos nuevos":
// los demás ya reciben los avisos generales de la tienda (y no se les repite).
export async function notifyAgentOfOrder(orderId) {
  try {
    const order = await prisma.order.findUnique({ where: { id: orderId }, include: { items: true, vendor: { select: { companyName: true } } } });
    if (!order?.agentId) return;
    const staff = await prisma.vendorStaff.findUnique({ where: { id: order.agentId }, include: { user: { select: { fullName: true, email: true, isSuspended: true } } } });
    if (!staff || !staff.isActive || !staff.profileConfirmedAt || !staff.ordersOnlyOwn || !staff.receivesOrderNotifications || staff.user.isSuspended) return;
    const info = describeOrder(order);

    // 1) En su panel y en su teléfono.
    await prisma.vendorNotification
      .create({
        data: {
          vendorId: order.vendorId, userId: staff.userId, type: "AGENT_ORDER_RECEIVED", refCode: order.code,
          title: `Pedido con tu código · ${info.total}`,
          body: [`${order.code} · ${info.customer}`, ...info.items, info.more ? `y ${info.more} más` : null].filter(Boolean).join("\n"),
        },
      })
      .catch(() => {});

    // 2) WhatsApp, solo al número que él confirmó y mientras sea el suyo; si no hay camino, correo ya.
    const canWhatsapp = staff.phone && staff.whatsappVerifiedPhone && samePhone(staff.whatsappVerifiedPhone, staff.phone) && !(await isOptedOut(staff.phone));
    let message = null;
    if (canWhatsapp) {
      message = await enqueueAgentOrderNotice({
        phone: staff.phone, userId: staff.userId, vendorId: order.vendorId, refCode: order.code,
        render: (ref) => agentOrderText({ ...info, url: panelUrl() }, ref), ttlMs: WHATSAPP_WAIT_MS,
      });
    }
    const alert = await prisma.agentOrderAlert.create({ data: { orderId: order.id, vendorStaffId: staff.id, whatsappMessageId: message?.id ?? null } }).catch(() => null);
    if (alert && !message) await emailAlert(alert, "NO_WHATSAPP");
  } catch (err) {
    console.error("[agente] aviso de pedido:", err?.message ?? err);
  }
}

// Correo de respaldo. Marca el aviso como enviado por correo para no repetirlo.
export async function emailAlert(alert, reason) {
  const claimed = await prisma.agentOrderAlert.updateMany({ where: { id: alert.id, status: "PENDING" }, data: { status: "EMAILED", emailReason: reason, emailedAt: new Date() } });
  if (!claimed.count) return false;
  const [order, staff] = await Promise.all([
    prisma.order.findUnique({ where: { id: alert.orderId }, include: { items: true, vendor: { select: { companyName: true } } } }),
    prisma.vendorStaff.findUnique({ where: { id: alert.vendorStaffId }, include: { user: { select: { fullName: true, email: true } } } }),
  ]);
  if (!order || !staff) return false;
  await sendAgentOrderEmail(staff.user, order.vendor.companyName, { ...describeOrder(order), url: panelUrl(), reason }).catch((err) => console.error("[agente] correo de pedido:", err?.message ?? err));
  return true;
}

// Cada pocos minutos: los avisos cuyo WhatsApp ya salió se dan por buenos; los que no salieron (omitido, fallido, vencido o sin
// salir pasadas las horas de espera) se mandan por correo.
export async function sweepAgentOrderAlerts() {
  const pending = await prisma.agentOrderAlert.findMany({ where: { status: "PENDING" }, orderBy: { createdAt: "asc" }, take: 100 });
  let emailed = 0;
  for (const alert of pending) {
    const msg = alert.whatsappMessageId ? await prisma.whatsappMessage.findUnique({ where: { id: alert.whatsappMessageId }, select: { status: true } }) : null;
    if (msg?.status === "SENT") {
      await prisma.agentOrderAlert.updateMany({ where: { id: alert.id, status: "PENDING" }, data: { status: "DONE" } });
      continue;
    }
    const failed = !msg || ["FAILED", "EXPIRED", "SKIPPED"].includes(msg.status);
    const stale = Date.now() - alert.createdAt.getTime() > WHATSAPP_WAIT_MS;
    if (failed || stale) {
      if (await emailAlert(alert, failed ? `WHATSAPP_${msg?.status ?? "MISSING"}` : "WHATSAPP_SLOW")) emailed += 1;
    }
  }
  return emailed;
}
