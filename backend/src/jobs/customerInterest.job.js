import cron from "node-cron";
import { prisma } from "../lib/prisma.js";
import { currencyLabel } from "../lib/catalog.js";
import { notifyUsers } from "../lib/notify.js";
import { sendNearbyStoresEmail, sendPriceDropEmail } from "../lib/email.js";
import { unsubscribeUrl, canSendMarketingEmail, markMarketingEmailSent } from "../lib/marketingEmail.js";
import { customerPromoPhone, enqueueCustomerPromo } from "../whatsapp/outbox.js";

// Bloque 160 (pedido del dueño, 2026-11-20): razones reales para que el cliente vuelva.
//  1. Bajó de precio un producto que tiene en favoritos (10:00 y 17:00 de Cuba). Una vez por bajada: la marca
//     Product.priceDropNotifiedAt evita repetirlo. Solo bajadas de 5 % o más, ya asentadas (una hora sin volver a cambiar).
//  2. Tiendas nuevas en su provincia (sábados 11:00): las que abrieron en los últimos 7 días, públicas y con productos.
// Mismas reglas que los recordatorios de carrito y tienda (customerReminders.job.js): correo solo a quien no los apagó y como
// mucho uno cada 3 días; WhatsApp solo a quien lo eligió en su perfil, como mucho uno por semana; y el aviso en la web o el
// teléfono (push) a todos los que tienen cuenta, sin WhatsApp por esa vía.

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const MIN_DROP = 0.05;
const PUBLIC_VENDOR = { status: "ACTIVE", isBlocked: false, deletedAt: null };
const USER_FIELDS = {
  id: true, email: true, fullName: true, marketingEmails: true, lastMarketingEmailAt: true, isSuspended: true, deletedAt: true,
  phone: true, whatsappVerifiedPhone: true, whatsappPromos: true, lastWhatsappPromoAt: true,
};
const money = (n, currency) => `${Number(n).toLocaleString("es-CU", { maximumFractionDigits: 2 })} ${currencyLabel(currency ?? "CUP")}`;

// Le escribe a una persona por los canales que permite. `waNow`: a quién ya se le dejó un WhatsApp en esta pasada.
async function reach(user, { push, email, whatsapp }, waNow) {
  const now = Date.now();
  let used = false;
  if (push) await notifyUsers([user.id], { ...push, whatsapp: false }).catch(() => {});
  if (user.marketingEmails && user.email && canSendMarketingEmail(user, now)) {
    const result = await email().catch(() => null);
    if (result?.ok) {
      await markMarketingEmailSent(user.id);
      used = true;
    }
  }
  if (!waNow.has(user.id) && customerPromoPhone(user, now)) {
    if (await enqueueCustomerPromo(user, whatsapp).catch(() => null)) {
      waNow.add(user.id);
      used = true;
    }
  }
  return used;
}

export async function sendPriceDropNotices({ waNow = new Set() } = {}) {
  const settled = new Date(Date.now() - HOUR);
  const products = await prisma.product.findMany({
    where: {
      priceDroppedAt: { not: null, lte: settled, gte: new Date(Date.now() - 7 * DAY) },
      priceDropNotifiedAt: null,
      isActive: true,
      suspendedAt: null,
      overQuota: false,
      vendor: PUBLIC_VENDOR,
    },
    select: {
      id: true, name: true, slug: true, price: true, priceDropFrom: true, currency: true,
      vendor: { select: { id: true, slug: true, companyName: true, logoUrl: true, color: true } },
    },
    take: 200,
  });
  let notified = 0;
  for (const product of products) {
    // Se marca primero: si el envío falla a mitad, no se repite la bajada a los que ya la recibieron.
    await prisma.product.update({ where: { id: product.id }, data: { priceDropNotifiedAt: new Date() } });
    const from = Number(product.priceDropFrom);
    if (!from || Number(product.price) > from * (1 - MIN_DROP)) continue;
    const fans = await prisma.favorite.findMany({
      where: { productId: product.id, user: { role: "CUSTOMER", deletedAt: null, isSuspended: false } },
      select: { user: { select: USER_FIELDS } },
    });
    const url = `/producto/${product.vendor.slug}/${product.slug}`;
    for (const { user } of fans) {
      const used = await reach(user, {
        push: { category: "favorites", title: `Bajó de precio: ${product.name.slice(0, 60)}`, body: `Ahora cuesta ${money(product.price, product.currency)} en ${product.vendor.companyName}.`, url, tag: `drop-${product.id}` },
        email: () => sendPriceDropEmail({ customer: user, vendor: product.vendor, product, url, unsubscribeUrl: unsubscribeUrl(user.id) }),
        whatsapp: { kind: "price_drop", vendor: product.vendor, product: { name: product.name, url, fromLabel: money(from, product.currency), priceLabel: money(product.price, product.currency) } },
      }, waNow);
      if (used) notified++;
    }
  }
  return { products: products.length, notified };
}

export async function sendNearbyStoresNotices({ waNow = new Set(), onlyUserIds = null } = {}) {
  const since = new Date(Date.now() - 7 * DAY);
  const stores = await prisma.vendor.findMany({
    where: { ...PUBLIC_VENDOR, isPrivate: false, createdAt: { gte: since }, products: { some: { isActive: true, suspendedAt: null, overQuota: false } } },
    select: {
      id: true, slug: true, companyName: true,
      businessCategory: { select: { name: true } },
      locations: { select: { provinceId: true }, take: 1 },
      _count: { select: { products: { where: { isActive: true } } } },
    },
    orderBy: { createdAt: "desc" },
  });
  const byProvince = new Map();
  for (const s of stores) {
    const provinceId = s.locations[0]?.provinceId;
    if (!provinceId) continue;
    const list = byProvince.get(provinceId) ?? [];
    list.push({ companyName: s.companyName, slug: s.slug, category: s.businessCategory?.name ?? null, products: s._count.products });
    byProvince.set(provinceId, list);
  }
  if (!byProvince.size) return { provinces: 0, notified: 0 };
  const provinces = new Map((await prisma.province.findMany({ where: { id: { in: [...byProvince.keys()] } }, select: { id: true, name: true } })).map((p) => [p.id, p.name]));
  let notified = 0;
  for (const [provinceId, list] of byProvince) {
    const provinceName = provinces.get(provinceId);
    if (!provinceName) continue;
    const users = await prisma.user.findMany({
      where: { role: "CUSTOMER", deletedAt: null, isSuspended: false, provinceId, ...(onlyUserIds ? { id: { in: onlyUserIds } } : {}) },
      select: USER_FIELDS,
    });
    const shown = list.slice(0, 5);
    for (const user of users) {
      const used = await reach(user, {
        push: { category: "favorites", title: `Tiendas nuevas en ${provinceName}`, body: shown.slice(0, 3).map((s) => s.companyName).join(", "), url: shown.length === 1 ? `/tienda/${shown[0].slug}` : "/tiendas", tag: `nearby-${provinceId}` },
        email: () => sendNearbyStoresEmail({ customer: user, provinceName, stores: shown, unsubscribeUrl: unsubscribeUrl(user.id) }),
        whatsapp: { kind: "nearby", vendor: { companyName: "Baznova" }, provinceName, stores: shown },
      }, waNow);
      if (used) notified++;
    }
  }
  return { provinces: byProvince.size, notified };
}

export function startCustomerInterestJob() {
  const drops = () => sendPriceDropNotices().then((r) => console.log(`[customerInterest] bajadas de precio: productos=${r.products} avisados=${r.notified}`)).catch((err) => console.error("[customerInterest] bajadas:", err));
  cron.schedule("15 10 * * *", drops, { timezone: "America/Havana" });
  cron.schedule("15 17 * * *", drops, { timezone: "America/Havana" });
  cron.schedule(
    "0 11 * * 6",
    () => sendNearbyStoresNotices().then((r) => console.log(`[customerInterest] tiendas nuevas: provincias=${r.provinces} avisados=${r.notified}`)).catch((err) => console.error("[customerInterest] tiendas nuevas:", err)),
    { timezone: "America/Havana" },
  );
}
