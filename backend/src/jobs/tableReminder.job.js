import cron from "node-cron";
import { prisma } from "../lib/prisma.js";
import { TABLE_VENDOR_SELECT, sendTableReminder } from "../services/tableNotify.service.js";

// Bloque 171 (pedido explícito — "cuando pase cierto tiempo que aún no se ha cerrado la cuenta de la mesa y no se ha tenido más
// actividad... se debe recordar al mesero"): cada 5 minutos busca cuentas abiertas sin actividad. El plazo lo elige la tienda
// (30 min por defecto, 0 = sin recordatorios) y cada rato sin actividad se recuerda como mucho 3 veces.
const MIN = 60 * 1000;
export const MAX_REMINDERS = 3;
// Una cuenta olvidada desde hace más de esto ya no se recuerda (y al instalar la función no llegan avisos de cuentas viejas).
const MAX_QUIET_MS = 12 * 60 * MIN;
const SHORTEST_MIN = 15;

export async function runTableReminders({ now = new Date(), onlyVendorId = null } = {}) {
  const candidates = await prisma.tableOrder.findMany({
    where: {
      clearedAt: null,
      cancelledAt: null,
      updatedAt: { lte: new Date(now.getTime() - SHORTEST_MIN * MIN), gte: new Date(now.getTime() - MAX_QUIET_MS) },
      table: { deletedAt: null, vendor: { tableReminderMinutes: { gt: 0 }, ...(onlyVendorId ? { id: onlyVendorId } : {}) } },
    },
    include: { table: { include: { vendor: { select: TABLE_VENDOR_SELECT } } } },
  });
  let sent = 0;
  for (const order of candidates) {
    const every = order.table.vendor.tableReminderMinutes * MIN;
    const quiet = now.getTime() - order.updatedAt.getTime();
    // Lo recordado antes de la última actividad no cuenta: empieza un rato nuevo.
    const current = order.waiterReminderAt && order.waiterReminderAt > order.updatedAt;
    const count = current ? order.waiterReminderCount : 0;
    if (quiet < every || count >= MAX_REMINDERS || (current && now.getTime() - order.waiterReminderAt.getTime() < every)) continue;
    const queued = await sendTableReminder(order, Math.floor(quiet / MIN)).catch((err) => {
      console.error("[tableReminder] cuenta", order.orderNumber, err?.message ?? err);
      return 0;
    });
    if (!queued) continue;
    // SQL directo: un update de Prisma cambiaría updatedAt y el recordatorio contaría como actividad.
    await prisma.$executeRaw`UPDATE "TableOrder" SET "waiterReminderAt" = ${now}, "waiterReminderCount" = ${count + 1} WHERE id = ${order.id}`;
    sent += queued;
  }
  return { sent };
}

export function startTableReminderJob() {
  cron.schedule("*/5 * * * *", () =>
    runTableReminders()
      .then((r) => r.sent && console.log("[tableReminder]", JSON.stringify(r)))
      .catch((err) => console.error("[tableReminder] error:", err?.message ?? err))
  );
}
