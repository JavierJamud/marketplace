import { prisma } from "./prisma.js";
import { CART_FRESH_MS } from "./cartDemand.js";
import { filterVisibleStoreOffers, publicStoreOfferWhere } from "./storeOfferVisibility.js";

// Ofertas de carrito: las que ve quien tiene el producto en su carrito, y el aviso al lanzarlas.
const DAY = 24 * 60 * 60 * 1000;
// Como mucho un aviso de oferta de carrito por tienda y cliente en este plazo, aunque la tienda lance varias.
const NOTIFY_GAP = 3 * DAY;

export async function offersForProducts(productIds, now = new Date()) {
  if (!productIds.length) return [];
  const found = await prisma.storeOffer.findMany({
    where: { ...publicStoreOfferWhere(now), vendor: { status: "ACTIVE", isBlocked: false, deletedAt: null, products: { some: { id: { in: productIds } } } } },
    include: { discountCode: true, vendor: { select: { id: true, companyName: true, planType: true, verificationStatus: true } } },
  });
  const byVendor = new Map();
  for (const o of found) byVendor.set(o.vendorId, [...(byVendor.get(o.vendorId) ?? []), o]);
  const out = [];
  for (const offers of byVendor.values()) {
    for (const o of await filterVisibleStoreOffers(offers[0].vendor, offers)) {
      const code = o.discountCode;
      if (!o.productOnly || !productIds.includes(o.product.id)) continue;
      if (code.startsAt > now || (code.expiresAt && code.expiresAt <= now) || (code.maxUses != null && code.usesCount >= code.maxUses)) continue;
      out.push({
        id: o.id,
        vendorId: o.vendorId,
        vendorName: o.vendor.companyName,
        productId: o.product.id,
        productName: o.product.name,
        code: code.code,
        type: code.type,
        value: Number(code.value),
        currency: code.currency,
        expiresAt: o.expiresAt ?? code.expiresAt,
      });
    }
  }
  return out;
}

// Clientes con cuenta que tienen el producto en su carrito. Devuelve cuántos son; los mensajes salen por detrás y por los
// canales que cada uno activó (aviso en la web o el teléfono, correo y WhatsApp), con los mismos topes de siempre.
export async function notifyCartHolders({ vendorId, product, percent, code, expiresAt }) {
  const fresh = new Date(Date.now() - CART_FRESH_MS);
  const rows = await prisma.productCartAdd.findMany({
    where: { productId: product.id, removedAt: null, lastSeenAt: { gte: fresh }, userId: { not: null }, user: { role: "CUSTOMER", deletedAt: null, isSuspended: false } },
    select: { userId: true },
    distinct: ["userId"],
    take: 500,
  });
  const ids = rows.map((r) => r.userId);
  if (!ids.length) return 0;
  const recent = await prisma.productCartAdd.findMany({
    where: { vendorId, userId: { in: ids }, offerNotifiedAt: { gte: new Date(Date.now() - NOTIFY_GAP) } },
    select: { userId: true },
    distinct: ["userId"],
  });
  const skip = new Set(recent.map((r) => r.userId));
  const targets = ids.filter((id) => !skip.has(id));
  if (targets.length) {
    await prisma.productCartAdd.updateMany({ where: { productId: product.id, userId: { in: targets }, removedAt: null }, data: { offerNotifiedAt: new Date() } });
    const { sendCartOfferNotices } = await import("../jobs/customerInterest.job.js");
    void sendCartOfferNotices({ userIds: targets, vendorId, product, percent, code, expiresAt }).catch((err) => console.error("[ofertas de carrito] aviso:", err?.message ?? err));
  }
  return ids.length;
}
