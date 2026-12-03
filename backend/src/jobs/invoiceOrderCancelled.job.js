import cron from "node-cron";
import { prisma } from "../lib/prisma.js";

// Una factura emitida de un pedido que se anuló después sigue vigente (es un documento firmado): no se suspende sola. Se le avisa a
// la tienda, una vez por factura, para que decida si la suspende. Cubre todos los caminos por los que un pedido se anula.
export async function sweepInvoicesOfCancelledOrders() {
  const invoices = await prisma.invoice.findMany({
    where: { deletionRequestedAt: null, orderId: { not: null }, order: { status: "CANCELLED" } },
    select: { id: true, vendorId: true, number: true, orderCode: true },
    take: 200,
  });
  if (!invoices.length) return 0;
  const already = await prisma.vendorNotification.findMany({
    where: { type: "INVOICE_ORDER_CANCELLED", refCode: { in: invoices.map((i) => i.id) } },
    select: { refCode: true },
  });
  const done = new Set(already.map((n) => n.refCode));
  let created = 0;
  for (const i of invoices) {
    if (done.has(i.id)) continue;
    await prisma.vendorNotification
      .create({
        data: {
          vendorId: i.vendorId, type: "INVOICE_ORDER_CANCELLED", refCode: i.id,
          title: "Una factura quedó con su pedido anulado",
          body: `El pedido ${i.orderCode} se anuló y su factura ${i.number} sigue emitida. Si no corresponde, suspéndela en Facturas.`,
        },
      })
      .then(() => { created += 1; })
      .catch(() => {});
  }
  return created;
}

export function startInvoiceOrderCancelledJob() {
  cron.schedule("*/15 * * * *", async () => {
    try {
      const n = await sweepInvoicesOfCancelledOrders();
      if (n) console.log(`[facturas] ${n} aviso(s) de factura con pedido anulado`);
    } catch (err) {
      console.error("[facturas] revisión de pedidos anulados:", err?.message ?? err);
    }
  });
}
