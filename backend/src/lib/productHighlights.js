import { prisma } from "./prisma.js";
import { discountPercent } from "./offerPrice.js";
import { passesQualityFloor, seededUnit } from "./productRanking.js";

// Productos que la portada muestra en una tarjeta horizontal entre los demás. Cada uno sale con el motivo que de verdad
// cumple; al público solo le llega el texto, nunca las cifras.
export const HIGHLIGHT_RULES = {
  windowDays: 30,
  // Personas distintas que lo pidieron o lo tienen en el carrito.
  demandPeople: 3,
  // Los carritos sin cuenta se pueden fabricar desde un navegador: cuentan como mucho estos, nunca alcanzan solos.
  anonymousCartsMax: 2,
  // Personas distintas que lo abrieron desde una tarjeta (una misma conexión cuenta una vez).
  viewVisitors: 10,
  minDiscountPct: 10,
  // Tarjetas horizontales por carga, en total y de una misma tienda.
  max: 6,
  perStore: 3,
};

const PRIORITY = { demand: 0, discount: 1, viewed: 2 };

async function interestOf(ids) {
  const since = new Date(Date.now() - HIGHLIGHT_RULES.windowDays * 86_400_000);
  const [demand, views] = await Promise.all([
    prisma.$queryRaw`
      SELECT t.id, COUNT(DISTINCT t.person) FILTER (WHERE NOT t.anon)::int AS known, COUNT(DISTINCT t.person) FILTER (WHERE t.anon)::int AS anon
      FROM (
        SELECT oi."productId" AS id, COALESCE(o."customerId", o."customerPhone", o.id) AS person, false AS anon
        FROM "OrderItem" oi
        JOIN "Order" o ON o.id = oi."orderId"
        JOIN "Vendor" v ON v.id = o."vendorId"
        WHERE oi."productId" = ANY(${ids}) AND o."createdAt" >= ${since} AND o.status <> 'CANCELLED' AND (o."customerId" IS NULL OR o."customerId" <> v."userId")
        UNION ALL
        SELECT c."productId", COALESCE(c."userId", c."cartKey"), c."userId" IS NULL
        FROM "ProductCartAdd" c
        JOIN "Vendor" v ON v.id = c."vendorId"
        WHERE c."productId" = ANY(${ids}) AND c."lastSeenAt" >= ${since} AND (c."userId" IS NULL OR c."userId" <> v."userId")
      ) t
      GROUP BY t.id`,
    prisma.$queryRaw`
      SELECT "productId" AS id, COUNT(DISTINCT "ipHash")::int AS n
      FROM "ProductClickEvent"
      WHERE "productId" = ANY(${ids}) AND "createdAt" >= ${since}
      GROUP BY "productId"`,
  ]);
  return {
    people: new Map(demand.map((r) => [r.id, r.known + Math.min(r.anon, HIGHLIGHT_RULES.anonymousCartsMax)])),
    visitors: new Map(views.map((r) => [r.id, r.n])),
  };
}

const inStock = (p) => (p.salePoints ? p.salePoints.some((o) => o.inStock) : p.unlimitedStock || p.stock > 0);

// Map id -> { kind, label, reason } con los productos que cumplen alguna regla. `products` son filas de Product ya
// presentadas (precio vigente) y con `vendor.verificationStatus`; `reviewStats` el de loadRankingSignals.
export async function highlightReasons(products, reviewStats = new Map()) {
  const candidates = products.filter((p) => p.images?.length && inStock(p) && passesQualityFloor(p, reviewStats.get(p.id)));
  const out = new Map();
  if (!candidates.length) return out;
  const { people, visitors } = await interestOf(candidates.map((p) => p.id));
  for (const p of candidates) {
    const pct = discountPercent(p);
    if ((people.get(p.id) ?? 0) >= HIGHLIGHT_RULES.demandPeople) out.set(p.id, { kind: "demand", label: "Alta demanda", reason: "Varios clientes lo quieren este mes" });
    else if (pct >= HIGHLIGHT_RULES.minDiscountPct) out.set(p.id, { kind: "discount", label: "Rebajado", reason: `Bajó ${pct} %` });
    else if ((visitors.get(p.id) ?? 0) >= HIGHLIGHT_RULES.viewVisitors) out.set(p.id, { kind: "viewed", label: "Muy visto", reason: "De los más abiertos este mes" });
  }
  return out;
}

// Los que se muestran en esta carga: como mucho `perStore` por tienda y `max` en total, repartidos por turnos (primero uno
// de cada tienda, luego el segundo de cada una...). Dentro de una tienda manda el motivo; entre iguales y entre tiendas, la
// semilla de la visita, así se van turnando.
export async function pickHighlights(products, reviewStats, seed) {
  const reasons = await highlightReasons(products, reviewStats);
  const byVendor = new Map();
  for (const p of products) {
    const reason = reasons.get(p.id);
    if (!reason) continue;
    if (!byVendor.has(p.vendorId)) byVendor.set(p.vendorId, []);
    byVendor.get(p.vendorId).push({ id: p.id, reason, order: seededUnit(seed, p.id) });
  }
  const stores = [...byVendor.keys()].sort((a, b) => seededUnit(seed, a) - seededUnit(seed, b));
  for (const list of byVendor.values()) list.sort((a, b) => PRIORITY[a.reason.kind] - PRIORITY[b.reason.kind] || a.order - b.order);
  const chosen = [];
  for (let turn = 0; turn < HIGHLIGHT_RULES.perStore; turn++) {
    for (const id of stores) {
      const candidate = byVendor.get(id)[turn];
      if (candidate && chosen.length < HIGHLIGHT_RULES.max) chosen.push(candidate);
    }
  }
  return new Map(chosen.map((c) => [c.id, c.reason]));
}
