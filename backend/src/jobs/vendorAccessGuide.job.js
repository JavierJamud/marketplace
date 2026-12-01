import cron from "node-cron";
import { prisma } from "../lib/prisma.js";
import { sendVendorAccessGuideEmail } from "../lib/email.js";
import { enqueueVendorAccessGuide } from "../whatsapp/outbox.js";
import { lastStoreAccess } from "./vendorLifecycle.job.js";

// Tiendas recién creadas a las que nadie ha vuelto: cada día a las 10:15 de Cuba reciben cómo entrar, al día siguiente de
// crearla y otra vez a los 4 días (después sigue el aviso de inactividad de cada 7 días, que lleva los mismos pasos). Solo
// tiendas creadas en los últimos 14 días, para que al instalarlo no les llegue a todas las viejas. Se apaga con el mismo
// interruptor de los registros sin terminar (Admin > Configuración). Lo enviado se guarda en UsageInsight ("access:<tienda>").
const DAY_MS = 24 * 60 * 60 * 1000;
const SEND_AT_DAYS = [1, 4];
const MAX_AGE_DAYS = 14;
// Volver = entrar al menos 20 horas después de crearla (el registro mismo cuenta como un primer acceso).
const RETURNED_AFTER_MS = 20 * 60 * 60 * 1000;
const scopeOf = (vendorId) => `access:${vendorId}`;

export async function runVendorAccessGuides({ now = new Date(), onlyIds = null, send = sendVendorAccessGuideEmail } = {}) {
  const settings = await prisma.siteSettings.findFirst({ select: { storeSetupReminderEnabled: true } });
  if (settings && settings.storeSetupReminderEnabled === false) return { sent: 0, failed: 0, skipped: true };
  const vendors = await prisma.vendor.findMany({
    where: {
      status: "ACTIVE",
      isBlocked: false,
      deletedAt: null,
      createdAt: { lte: new Date(now.getTime() - SEND_AT_DAYS[0] * DAY_MS), gte: new Date(now.getTime() - MAX_AGE_DAYS * DAY_MS) },
      ...(onlyIds ? { id: { in: onlyIds } } : {}),
    },
    include: { user: true, _count: { select: { products: { where: { isActive: true, hiddenFromStore: false, overQuota: false } } } } },
  });
  const access = await lastStoreAccess(vendors);
  let sent = 0;
  let failed = 0;
  for (const vendor of vendors) {
    if (access.get(vendor.id) - vendor.createdAt > RETURNED_AFTER_MS) continue;
    const scope = scopeOf(vendor.id);
    const before = await prisma.usageInsight.findUnique({ where: { scope }, select: { data: true } });
    const count = before?.data?.count ?? 0;
    const ageDays = (now - vendor.createdAt) / DAY_MS;
    if (count >= SEND_AT_DAYS.length || ageDays < SEND_AT_DAYS[count]) continue;
    // Entre uno y otro pasan al menos dos días, aunque la tienda entre en la lista con varios días de creada.
    if (before?.data?.lastAt && now - new Date(before.data.lastAt) < 2 * DAY_MS) continue;
    // Se anota antes de enviar: un reinicio a mitad de corrida no lo repite.
    const data = { count: count + 1, lastAt: now.toISOString() };
    await prisma.usageInsight.upsert({ where: { scope }, create: { scope, data }, update: { data } });
    const mail = vendor.user?.email && vendor.user.marketingEmails !== false ? await send({ vendor, email: vendor.user.email, hasProducts: vendor._count.products > 0 }).catch((err) => ({ ok: false, error: err.message })) : null;
    const whatsapp = await enqueueVendorAccessGuide(vendor, { hasProducts: vendor._count.products > 0 }).catch(() => null);
    if (mail?.ok || whatsapp) sent += 1;
    else {
      failed += 1;
      // No salió por ningún lado: se vuelve a intentar mañana.
      await prisma.usageInsight.update({ where: { scope }, data: { data: before?.data ?? { count: 0 } } });
    }
  }
  return { sent, failed };
}

export function startVendorAccessGuideJob() {
  cron.schedule(
    "15 10 * * *",
    () => runVendorAccessGuides().then((r) => console.log("[vendorAccessGuide]", JSON.stringify(r))).catch((err) => console.error("[vendorAccessGuide] error:", err?.message ?? err)),
    { timezone: "America/Havana" },
  );
}
