import { prisma } from "./prisma.js";
import { isStoreOwnerPerson } from "./accountRealm.js";
import { hashToken } from "../utils/hashToken.js";

// Productos que están en los carritos (ProductCartAdd). El navegador dice qué productos tiene su carrito cada vez que cambian
// (POST /cart/presence): así se cuenta también a quien compra sin cuenta, que no guarda carrito en el servidor.
//  - "veces": cuántas veces un producto entró a un carrito en el periodo (una por carrito y día).
//  - "carritos": cuántos carritos lo tienen ahora (visto en los últimos 30 días y sin quitarlo ni pedirlo).
const DAY = 24 * 60 * 60 * 1000;
export const CART_FRESH_MS = 30 * DAY;

const havanaDay = (date = new Date()) => new Date(`${new Intl.DateTimeFormat("en-CA", { timeZone: "America/Havana" }).format(date)}T00:00:00Z`);

export async function syncCartPresence({ productIds, browserId, userId = null }) {
  const browserKey = `b:${hashToken(browserId)}`;
  const cartKey = userId ? `u:${userId}` : browserKey;
  const now = new Date();

  // Quien armó el carrito sin cuenta y entra a la suya sigue siendo el mismo carrito: sus filas pasan a la cuenta.
  if (userId) {
    const guest = await prisma.productCartAdd.findMany({ where: { cartKey: browserKey, removedAt: null }, select: { id: true } });
    for (const row of guest) {
      await prisma.productCartAdd.update({ where: { id: row.id }, data: { cartKey, userId } }).catch(() => prisma.productCartAdd.delete({ where: { id: row.id } }).catch(() => {}));
    }
  }

  const found = productIds.length
    ? await prisma.product.findMany({ where: { id: { in: [...new Set(productIds)] } }, select: { id: true, vendorId: true, vendor: { select: { userId: true } } } })
    : [];
  // El dueño de la tienda con su cuenta de cliente no cuenta como interés (cuentas separadas, lib/accountRealm.js).
  const products = [];
  const ownerOf = new Map();
  for (const p of found) {
    if (userId) {
      if (!ownerOf.has(p.vendorId)) ownerOf.set(p.vendorId, await isStoreOwnerPerson(userId, p.vendor.userId));
      if (ownerOf.get(p.vendorId)) continue;
    }
    products.push(p);
  }

  const wanted = new Set(products.map((p) => p.id));
  const active = await prisma.productCartAdd.findMany({ where: { cartKey, removedAt: null }, select: { id: true, productId: true } });
  const gone = active.filter((r) => !wanted.has(r.productId)).map((r) => r.id);
  const still = active.filter((r) => wanted.has(r.productId));
  if (gone.length) await prisma.productCartAdd.updateMany({ where: { id: { in: gone } }, data: { removedAt: now } });
  if (still.length) await prisma.productCartAdd.updateMany({ where: { id: { in: still.map((r) => r.id) } }, data: { lastSeenAt: now } });

  const present = new Set(still.map((r) => r.productId));
  const day = havanaDay(now);
  for (const p of products) {
    if (present.has(p.id)) continue;
    await prisma.productCartAdd
      .upsert({
        where: { productId_cartKey_day: { productId: p.id, cartKey, day } },
        create: { productId: p.id, vendorId: p.vendorId, cartKey, userId, day },
        update: { removedAt: null, lastSeenAt: now },
      })
      // Dos pestañas a la vez pueden crear la misma fila: ya quedó guardada.
      .catch(() => {});
  }
}

// Productos publicados de la tienda que alguien agregó desde `since` o que siguen en algún carrito, con los dos números.
export async function cartDemand(vendorId, since = new Date(Date.now() - 7 * DAY), { take = 20 } = {}) {
  const fresh = new Date(Date.now() - CART_FRESH_MS);
  const [added, holding] = await Promise.all([
    prisma.productCartAdd.groupBy({ by: ["productId"], where: { vendorId, createdAt: { gte: since } }, _count: { _all: true } }),
    prisma.productCartAdd.groupBy({ by: ["productId", "cartKey"], where: { vendorId, removedAt: null, lastSeenAt: { gte: fresh } } }),
  ]);
  const rows = new Map();
  const row = (id) => rows.get(id) ?? rows.set(id, { productId: id, times: 0, carts: 0 }).get(id);
  for (const a of added) row(a.productId).times = a._count._all;
  for (const h of holding) row(h.productId).carts += 1;
  if (!rows.size) return [];
  const products = await prisma.product.findMany({
    where: { id: { in: [...rows.keys()] }, vendorId, isActive: true, suspendedAt: null, overQuota: false },
    select: { id: true, name: true, slug: true, images: true, price: true, currency: true },
  });
  return products
    .map((p) => ({ ...rows.get(p.id), name: p.name, slug: p.slug, image: p.images[0] ?? null, price: Number(p.price), currency: p.currency }))
    .sort((a, b) => b.carts - a.carts || b.times - a.times || a.name.localeCompare(b.name))
    .slice(0, take);
}

// Se guardan 90 días.
export async function purgeOldCartRows() {
  const cutoff = new Date(Date.now() - 90 * DAY);
  await prisma.productCartAdd.deleteMany({ where: { createdAt: { lt: cutoff }, OR: [{ removedAt: { not: null } }, { lastSeenAt: { lt: cutoff } }] } }).catch(() => {});
}
