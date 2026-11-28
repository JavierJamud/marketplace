import cron from "node-cron";
import { prisma } from "../lib/prisma.js";
import { sendStoreSetupReminderEmail } from "../lib/email.js";
import { pendingRegistrationWhere } from "../lib/pendingRegistrations.js";

// Recordatorio de registro sin terminar: cada día a las 10:00 de Cuba, UNA sola vez por persona y solo a quien se registró
// hace entre 1 y 7 días (así, al instalarlo, no les llega de golpe a cuentas viejas). Se apaga en Admin > Configuración.
const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_AGE_DAYS = 7;
const BATCH = 50;

export async function runStoreSetupReminders({ now = new Date(), onlyIds = null, send = sendStoreSetupReminderEmail } = {}) {
  const settings = await prisma.siteSettings.findFirst({ select: { storeSetupReminderEnabled: true } });
  if (settings && settings.storeSetupReminderEnabled === false) return { sent: 0, failed: 0, skipped: true };
  const base = pendingRegistrationWhere(now);
  const users = await prisma.user.findMany({
    where: {
      ...base,
      createdAt: { ...base.createdAt, gte: new Date(now.getTime() - MAX_AGE_DAYS * DAY_MS) },
      storeSetupReminderAt: null,
      marketingEmails: true,
      ...(onlyIds ? { id: { in: onlyIds } } : {}),
    },
    select: { id: true, email: true, fullName: true },
    take: BATCH,
  });
  let sent = 0;
  let failed = 0;
  for (const user of users) {
    // Se marca antes de enviar y solo si nadie lo marcó: dos corridas a la vez no mandan dos correos.
    const claimed = await prisma.user.updateMany({ where: { id: user.id, storeSetupReminderAt: null }, data: { storeSetupReminderAt: now } });
    if (!claimed.count) continue;
    const result = await send(user).catch((err) => ({ ok: false, error: err.message }));
    if (result.ok) sent += 1;
    else {
      failed += 1;
      // No salió: se quita la marca para probar otra vez mañana, mientras siga dentro de los 7 días.
      await prisma.user.updateMany({ where: { id: user.id, storeSetupReminderAt: now }, data: { storeSetupReminderAt: null } });
    }
  }
  return { sent, failed };
}

export function startStoreSetupReminderJob() {
  cron.schedule(
    "0 10 * * *",
    () => runStoreSetupReminders().then((r) => console.log("[storeSetupReminder]", JSON.stringify(r))).catch((err) => console.error("[storeSetupReminder] error:", err?.message ?? err)),
    { timezone: "America/Havana" },
  );
}
