import cron from "node-cron";
import { prisma } from "../lib/prisma.js";
import { PEAK_MIN_VIEWS, peakLabel, peakWindows, pruneTrafficStats, topDwellProducts } from "../lib/vendorDailyStats.js";
import { VENDOR_NOTICE_SELECT, enqueueVendorPeak, vendorNoticePhone } from "../whatsapp/outbox.js";

// Aviso antes del mejor momento de cada tienda (Bloque 157): una vez por semana, una hora antes del día y el tramo de 2 horas
// en que más gente visitó la tienda en las últimas 4 semanas (VendorHourlyStat), un mensaje corto para que comparta su tienda
// o su producto donde más se detiene la gente. Si la tienda tiene pocas visitas todavía, se usa el mejor momento de toda la
// plataforma. Solo tiendas activas con productos y con avisos por WhatsApp. Se apaga desde Admin > WhatsApp ("Tiendas: aviso
// antes de su mejor hora"). Los tramos van de las 9:00 a las 22:00, así que el aviso sale entre las 8:00 y las 19:00.

const DAY_MS = 24 * 60 * 60 * 1000;
const REPEAT_GUARD_MS = 6 * DAY_MS;

function havanaNow(date = new Date()) {
  const parts = new Intl.DateTimeFormat("en-US", { weekday: "short", hour: "numeric", hourCycle: "h23", timeZone: "America/Havana" }).formatToParts(date);
  const wd = parts.find((p) => p.type === "weekday").value;
  return { dow: ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(wd), hour: Number(parts.find((p) => p.type === "hour").value) };
}

// `now`: { dow, hour } en hora de Cuba (se pasa en las pruebas). Manda el aviso a las tiendas cuyo mejor momento empieza
// dentro de una hora.
export async function runVendorPeakHourJob({ now = havanaNow(), onlyIds = null } = {}) {
  const target = { dow: now.dow, hour: now.hour + 1 };
  if (target.hour < 9 || target.hour > 20) return { queued: 0, checked: 0 };
  const vendors = await prisma.vendor.findMany({
    where: {
      deletedAt: null, isBlocked: false, status: "ACTIVE", whatsappNoticesOff: false, whatsappVerifiedPhone: { not: null },
      products: { some: { isActive: true } },
      ...(onlyIds ? { id: { in: onlyIds } } : {}),
    },
    select: { ...VENDOR_NOTICE_SELECT, slug: true },
  });
  const ready = vendors.filter((v) => vendorNoticePhone(v));
  if (!ready.length) return { queued: 0, checked: 0 };
  const peaks = await peakWindows(null);
  const platform = peaks.get("*");
  const recent = new Set(
    (await prisma.whatsappMessage.findMany({
      where: { kind: "VENDOR:peak", createdAt: { gt: new Date(Date.now() - REPEAT_GUARD_MS) }, vendorId: { in: ready.map((v) => v.id) } },
      select: { vendorId: true },
    })).map((m) => m.vendorId),
  );
  let queued = 0;
  for (const vendor of ready) {
    const own = peaks.get(vendor.id);
    const useOwn = own && own.total >= PEAK_MIN_VIEWS;
    const peak = useOwn ? own : platform && platform.total >= PEAK_MIN_VIEWS ? platform : null;
    if (!peak || peak.dow !== target.dow || peak.hour !== target.hour || recent.has(vendor.id)) continue;
    try {
      const [topProduct] = await topDwellProducts(vendor.id, new Date(Date.now() - 14 * DAY_MS), { take: 1 });
      const key = await enqueueVendorPeak(vendor, { slug: vendor.slug, label: capitalize(peakLabel(peak)), own: useOwn, topProduct: topProduct ?? null });
      if (key) queued++;
    } catch (err) {
      console.error(`[vendorPeakHour] ${vendor.companyName}:`, err?.message ?? err);
    }
  }
  if (queued) console.log(`[vendorPeakHour] en cola=${queued} de ${ready.length} tiendas`);
  return { queued, checked: ready.length };
}

function capitalize(s) {
  return s ? s[0].toUpperCase() + s.slice(1) : s;
}

export function startVendorPeakHourJob() {
  cron.schedule("0 * * * *", () => runVendorPeakHourJob().catch((err) => console.error("[vendorPeakHour] error:", err)), { timezone: "America/Havana" });
  // Una vez al día se borran las estadísticas por hora y por producto de más de 8 semanas.
  cron.schedule("40 3 * * *", () => pruneTrafficStats().catch(() => {}), { timezone: "America/Havana" });
}
