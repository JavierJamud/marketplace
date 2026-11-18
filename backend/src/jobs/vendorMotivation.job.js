import cron from "node-cron";
import { prisma } from "../lib/prisma.js";
import { vendorStatsSince } from "../lib/vendorDailyStats.js";
import { VENDOR_NOTICE_SELECT, enqueueVendorMotivation } from "../whatsapp/outbox.js";

// Motivación entre semana por WhatsApp (pedido del dueño, 2026-11-17): martes y jueves a las 10:00 de Cuba, un mensaje a cada
// tienda activa que recibe avisos por WhatsApp, tenga o no productos, hecho con sus propios números (whatsapp/templates.js,
// motivationText). Sin IA.
// Va a la cola como mensaje masivo: sale despacio y solo de día. Se apaga desde Admin > WhatsApp ("Tiendas: motivación
// entre semana"). Las tiendas pausadas o bloqueadas no la reciben: a esas ya les llegó el aviso de por qué están así.

const DAY_MS = 24 * 60 * 60 * 1000;
// Si el servidor se reinicia el mismo día, no se repite: una tienda que ya tiene una motivación de hace menos de esto se salta.
const REPEAT_GUARD_MS = 30 * 60 * 60 * 1000;

function weekNumber(date = new Date()) {
  return Math.floor(date.getTime() / (7 * DAY_MS));
}

async function vendorNumbers(vendorId, since) {
  const [products, noPhoto, views, orders, pending, unanswered] = await Promise.all([
    prisma.product.count({ where: { vendorId, isActive: true } }),
    prisma.product.count({ where: { vendorId, isActive: true, images: { isEmpty: true } } }),
    vendorStatsSince(vendorId, since),
    prisma.order.count({ where: { vendorId, createdAt: { gte: since }, status: { not: "CANCELLED" } } }),
    prisma.order.count({ where: { vendorId, status: "NEW" } }),
    prisma.review.count({ where: { vendorReply: null, OR: [{ vendorId }, { product: { vendorId } }] } }),
  ]);
  return { products, noPhoto, views: views.storeViews + views.productViews, orders, pending, unanswered };
}

// `slot`: "TUE" o "THU". Devuelve cuántas quedaron en la cola y cuántas no.
export async function runVendorMotivationJob(slot) {
  const since = new Date(Date.now() - 7 * DAY_MS);
  const vendors = await prisma.vendor.findMany({
    where: { deletedAt: null, isBlocked: false, status: "ACTIVE" },
    select: { ...VENDOR_NOTICE_SELECT, slug: true },
    orderBy: { createdAt: "asc" },
  });
  const recent = new Set(
    (await prisma.whatsappMessage.findMany({
      where: { kind: "VENDOR:motivation", createdAt: { gt: new Date(Date.now() - REPEAT_GUARD_MS) }, vendorId: { not: null } },
      select: { vendorId: true },
    })).map((m) => m.vendorId),
  );
  const week = weekNumber();
  let queued = 0;
  let skipped = 0;
  for (const vendor of vendors) {
    if (recent.has(vendor.id)) {
      skipped++;
      continue;
    }
    try {
      const numbers = await vendorNumbers(vendor.id, since);
      const key = await enqueueVendorMotivation(vendor, { companyName: vendor.companyName, slug: vendor.slug, ...numbers, slot, week });
      if (key) queued++;
      else skipped++;
    } catch (err) {
      skipped++;
      console.error(`[vendorMotivation] ${vendor.companyName}:`, err?.message ?? err);
    }
  }
  console.log(`[vendorMotivation] ${slot}: en cola=${queued} sin enviar=${skipped} de ${vendors.length} tiendas`);
  return { queued, skipped, total: vendors.length };
}

export function startVendorMotivationJob() {
  const run = (slot) => () => runVendorMotivationJob(slot).catch((err) => console.error("[vendorMotivation] error:", err));
  cron.schedule("0 10 * * 2", run("TUE"), { timezone: "America/Havana" });
  cron.schedule("0 10 * * 4", run("THU"), { timezone: "America/Havana" });
}
