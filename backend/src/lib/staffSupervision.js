import { prisma } from "./prisma.js";

// Supervisión del equipo (fase 4). Todo lo que hace un usuario del equipo queda en el registro de actividad (activityLog.js).
// Lo que mueve dinero o inventario, además, le llega al dueño como aviso, para que lo vea cuando pasa y no cuando ya es tarde.

// Avisos que son solo del dueño: ni el equipo los ve en su campana ni le llegan al teléfono.
export const OWNER_ONLY_NOTIFICATION_TYPES = [
  "STAFF_REVIEW_REQUEST", "STAFF_JOINED", "AGENT_ORDER_PENDING", "STAFF_PAYOUT_REQUEST", "WALLET_TAMPERED", "STAFF_ACTIVITY",
  "AGENT_REQUEST", "AGENT_PAYOUT_REQUEST",
];

// Acciones que avisan al dueño: título corto y, si hace falta, una condición sobre lo que se hizo.
const SUPERVISED = {
  order_status_changed: { label: "cambió el estado de un pedido", when: (meta) => ["DELIVERED", "CANCELLED"].includes(meta?.status) },
  order_cancelled: { label: "anuló un pedido" },
  order_reactivated: { label: "reactivó un pedido" },
  product_created: { label: "creó un producto" },
  product_updated: { label: "editó un producto" },
  product_deleted: { label: "eliminó un producto" },
  invoice_generated: { label: "emitió una factura" },
  invoice_updated: { label: "modificó una factura" },
  invoice_deletion_requested: { label: "pidió eliminar una factura" },
  invoice_restored: { label: "restauró una factura" },
  invoice_sent: { label: "envió una factura" },
  staff_manual_sale_registered: { label: "registró una venta manual" },
  staff_manual_sale_returned: { label: "devolvió una venta manual" },
  staff_allocation_claimed: { label: "reclamó inventario" },
  staff_cash_close_reported: { label: "reportó el cierre de caja" },
  pos_sale_paid: { label: "cobró una venta en la caja" },
  table_order_cancelled: { label: "anuló una cuenta de mesa" },
};

export const supervisedLabel = (action) => SUPERVISED[action]?.label ?? null;

// Una misma persona haciendo lo mismo no genera un aviso nuevo cada vez: uno cada 10 minutos. El registro sí guarda todas.
const DEDUPE_MS = 10 * 60 * 1000;

// Se llama desde logActivity cuando quien actúa es un usuario del equipo. Nunca falla ni retrasa la acción.
export async function superviseStaffAction({ actorId, vendorId, action, description, meta }) {
  try {
    const rule = SUPERVISED[action];
    if (!rule || !vendorId || (rule.when && !rule.when(meta))) return;
    const vendor = await prisma.vendor.findUnique({ where: { id: vendorId }, select: { superviseStaffAlerts: true } });
    if (!vendor?.superviseStaffAlerts) return;
    const refCode = `${actorId}:${action}`;
    const recent = await prisma.vendorNotification.findFirst({ where: { vendorId, type: "STAFF_ACTIVITY", refCode, createdAt: { gt: new Date(Date.now() - DEDUPE_MS) } }, select: { id: true } });
    if (recent) return;
    const actor = await prisma.user.findUnique({ where: { id: actorId }, select: { fullName: true } });
    await prisma.vendorNotification.create({
      data: { vendorId, type: "STAFF_ACTIVITY", title: `${actor?.fullName ?? "Un usuario"} ${rule.label}`, body: String(description ?? "").slice(0, 500), refCode },
    });
  } catch (err) {
    console.error("[supervisión] no se pudo avisar:", err?.message ?? err);
  }
}
