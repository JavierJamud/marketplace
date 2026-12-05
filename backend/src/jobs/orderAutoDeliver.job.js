import cron from "node-cron";
import { prisma } from "../lib/prisma.js";
import { autoDeliverOrder } from "../controllers/orders.controller.js";
import { AUTO_DELIVER_HOURS } from "../lib/orderStatus.js";

// Un pedido marcado Enviado (o Recolectado) que la tienda no pasa a Entregado en 48 horas se marca solo como Entregado, avisando al
// cliente y a la tienda. Cuenta desde el último movimiento "Enviado/Recolectado" del pedido. Los que llevan más de 14 días así
// (pedidos viejos de antes de esta regla) se cierran sin avisar a nadie, para no mandar correos de hace semanas.
const HOUR_MS = 60 * 60 * 1000;
const QUIET_AFTER_DAYS = 14;

export async function sweepAutoDeliveries(now = new Date()) {
  const cutoff = new Date(now.getTime() - AUTO_DELIVER_HOURS * HOUR_MS);
  const quietBefore = new Date(now.getTime() - QUIET_AFTER_DAYS * 24 * HOUR_MS);
  const orders = await prisma.order.findMany({
    where: {
      status: "READY",
      tableNumber: null,
      // El último "Enviado/Recolectado" fue hace más de 48 horas (no hay uno más reciente).
      events: { some: { type: "READY", createdAt: { lt: cutoff } }, none: { type: "READY", createdAt: { gte: cutoff } } },
    },
    select: { id: true, events: { where: { type: "READY" }, orderBy: { createdAt: "desc" }, take: 1, select: { createdAt: true } } },
    orderBy: { createdAt: "asc" },
    take: 60,
  });
  let done = 0;
  for (const o of orders) {
    const readyAt = o.events[0]?.createdAt ?? cutoff;
    try {
      if (await autoDeliverOrder(o.id, { quiet: readyAt < quietBefore })) done += 1;
    } catch (err) {
      console.error("[entrega automática] pedido", o.id, err?.message ?? err);
    }
  }
  return done;
}

export function startOrderAutoDeliverJob() {
  cron.schedule("20 * * * *", async () => {
    try {
      const n = await sweepAutoDeliveries();
      if (n) console.log(`[entrega automática] ${n} pedido(s) marcados como entregados`);
    } catch (err) {
      console.error("[entrega automática] revisión:", err?.message ?? err);
    }
  });
}
