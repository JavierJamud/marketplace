import { prisma } from "./prisma.js";
import { purgeOldCartRows } from "./cartDemand.js";

// Contador diario de visitas a la tienda y vistas de sus productos (VendorDailyStat), en el día de Cuba. Nunca rompe lo que
// lo llama: si falla, la página del cliente sigue igual. Lo lee el resumen semanal (controllers/usage.controller.js).
const BOT = /bot|crawl|spider|slurp|preview|facebookexternalhit|whatsapp|telegram|headless/i;

function havanaDay(date = new Date()) {
  const s = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Havana" }).format(date);
  return new Date(`${s}T00:00:00Z`);
}

export function isBotRequest(req) {
  return BOT.test(String(req.get?.("user-agent") ?? req.headers?.["user-agent"] ?? ""));
}

export async function bumpVendorStat(vendorId, field) {
  if (!vendorId || !["storeViews", "productViews"].includes(field)) return;
  const day = havanaDay();
  await prisma.vendorDailyStat
    .upsert({ where: { vendorId_day: { vendorId, day } }, create: { vendorId, day, [field]: 1 }, update: { [field]: { increment: 1 } } })
    .catch(() => {});
  // La misma visita, por hora: de ahí sale a qué hora la mira más gente.
  await bumpVendorHour(vendorId);
}

export async function vendorStatsSince(vendorId, since) {
  const agg = await prisma.vendorDailyStat.aggregate({ where: { vendorId, day: { gte: havanaDay(since) } }, _sum: { storeViews: true, productViews: true } });
  return { storeViews: agg._sum.storeViews ?? 0, productViews: agg._sum.productViews ?? 0 };
}

// ── Por producto y por hora (Bloque 157) ─────────────────────────────────────────────────────────────

function havanaHour(date = new Date()) {
  return Number(new Intl.DateTimeFormat("en-US", { hour: "numeric", hourCycle: "h23", timeZone: "America/Havana" }).format(date));
}

// Una visita más a la tienda en esta hora de Cuba (para saber a qué hora la mira más gente).
export async function bumpVendorHour(vendorId) {
  if (!vendorId) return;
  const day = havanaDay();
  const hour = havanaHour();
  await prisma.vendorHourlyStat
    .upsert({ where: { vendorId_day_hour: { vendorId, day, hour } }, create: { vendorId, day, hour, views: 1 }, update: { views: { increment: 1 } } })
    .catch(() => {});
}

// Una vista más de la ficha del producto (`views`) o más tiempo en ella (`dwellMs`), en el día de Cuba.
export async function bumpProductStat(productId, vendorId, { views = 0, dwellMs = 0 } = {}) {
  if (!productId || !vendorId || (!views && !dwellMs)) return;
  const day = havanaDay();
  await prisma.productDailyStat
    .upsert({
      where: { productId_day: { productId, day } },
      create: { productId, vendorId, day, views, dwellMs },
      update: { views: { increment: views }, dwellMs: { increment: dwellMs } },
    })
    .catch(() => {});
}

// Productos donde más se detuvo la gente desde `since`: los de más tiempo total en la ficha, con su promedio por vista.
// Solo los que se vieron al menos `minViews` veces, para que una sola visita larga no los ponga arriba.
export async function topDwellProducts(vendorId, since, { take = 3, minViews = 2 } = {}) {
  const rows = await prisma.productDailyStat.groupBy({
    by: ["productId"],
    where: { vendorId, day: { gte: havanaDay(since) } },
    _sum: { views: true, dwellMs: true },
  });
  const ranked = rows
    .filter((r) => (r._sum.views ?? 0) >= minViews && (r._sum.dwellMs ?? 0) > 0)
    .sort((a, b) => b._sum.dwellMs - a._sum.dwellMs)
    .slice(0, take);
  if (!ranked.length) return [];
  const names = await prisma.product.findMany({ where: { id: { in: ranked.map((r) => r.productId) }, isActive: true }, select: { id: true, name: true, slug: true } });
  const byId = new Map(names.map((p) => [p.id, p]));
  return ranked
    .filter((r) => byId.has(r.productId))
    .map((r) => ({
      name: byId.get(r.productId).name,
      slug: byId.get(r.productId).slug,
      views: r._sum.views,
      avgSeconds: Math.round(r._sum.dwellMs / r._sum.views / 1000),
    }));
}

// Productos muy vistos que no recibieron ningún pedido desde `since`: una señal para revisar foto, precio o descripción.
export async function viewedWithoutOrders(vendorId, since, { minViews = 5, take = 3 } = {}) {
  const rows = await prisma.productDailyStat.groupBy({
    by: ["productId"],
    where: { vendorId, day: { gte: havanaDay(since) } },
    _sum: { views: true },
  });
  const viewed = rows.filter((r) => (r._sum.views ?? 0) >= minViews).sort((a, b) => b._sum.views - a._sum.views);
  if (!viewed.length) return [];
  const ordered = await prisma.orderItem.findMany({
    where: { productId: { in: viewed.map((r) => r.productId) }, order: { createdAt: { gte: since } } },
    select: { productId: true },
    distinct: ["productId"],
  });
  const sold = new Set(ordered.map((o) => o.productId));
  const left = viewed.filter((r) => !sold.has(r.productId)).slice(0, take);
  if (!left.length) return [];
  const names = await prisma.product.findMany({ where: { id: { in: left.map((r) => r.productId) }, isActive: true }, select: { id: true, name: true } });
  const byId = new Map(names.map((p) => [p.id, p.name]));
  return left.filter((r) => byId.has(r.productId)).map((r) => ({ name: byId.get(r.productId), views: r._sum.views }));
}

export const WEEKDAYS = ["domingos", "lunes", "martes", "miércoles", "jueves", "viernes", "sábados"];
const PEAK_WEEKS = 4;
// Con menos visitas que esto en 4 semanas, la hora de la tienda no dice nada: se usa la de toda la plataforma.
export const PEAK_MIN_VIEWS = 30;

// El mejor momento de la semana: el día y el tramo de 2 horas con más visitas en las últimas 4 semanas. Si `vendorIds` es
// null, cuenta toda la plataforma. Devuelve un Map vendorId -> { dow, hour, views, total } (clave "*" para la plataforma).
export async function peakWindows(vendorIds = null) {
  const since = havanaDay(new Date(Date.now() - PEAK_WEEKS * 7 * 24 * 60 * 60 * 1000));
  const rows = await prisma.vendorHourlyStat.findMany({
    where: { day: { gte: since }, ...(vendorIds ? { vendorId: { in: vendorIds } } : {}) },
    select: { vendorId: true, day: true, hour: true, views: true },
  });
  const grids = new Map();
  const add = (key, dow, hour, views) => {
    if (!grids.has(key)) grids.set(key, { cells: new Array(7 * 24).fill(0), total: 0 });
    const g = grids.get(key);
    g.cells[dow * 24 + hour] += views;
    g.total += views;
  };
  for (const r of rows) {
    const dow = r.day.getUTCDay();
    add(r.vendorId, dow, r.hour, r.views);
    if (!vendorIds) add("*", dow, r.hour, r.views);
  }
  const out = new Map();
  for (const [key, g] of grids) {
    let best = null;
    for (let dow = 0; dow < 7; dow++) {
      // Solo tramos que empiezan entre las 9:00 y las 20:00: el aviso sale una hora antes y nunca de madrugada.
      for (let hour = 9; hour <= 20; hour++) {
        const views = g.cells[dow * 24 + hour] + (hour < 23 ? g.cells[dow * 24 + hour + 1] : 0);
        if (!best || views > best.views) best = { dow, hour, views };
      }
    }
    if (best?.views) out.set(key, { ...best, total: g.total });
  }
  return out;
}

export function peakLabel(peak) {
  if (!peak) return null;
  return `los ${WEEKDAYS[peak.dow]} entre las ${peak.hour}:00 y las ${peak.hour + 2}:00`;
}

// Las estadísticas por hora y por producto se guardan 8 semanas; lo de más atrás no se usa.
export async function pruneTrafficStats() {
  const cutoff = havanaDay(new Date(Date.now() - 8 * 7 * 24 * 60 * 60 * 1000));
  await prisma.vendorHourlyStat.deleteMany({ where: { day: { lt: cutoff } } }).catch(() => {});
  await prisma.productDailyStat.deleteMany({ where: { day: { lt: cutoff } } }).catch(() => {});
  await purgeOldCartRows();
}
