import cron from "node-cron";
import { prisma } from "../lib/prisma.js";
import { currencyLabel } from "../lib/catalog.js";
import { notifyUsers } from "../lib/notify.js";
import { sendPriceDropEmail, sendCartOfferEmail } from "../lib/email.js";
import { unsubscribeUrl, canSendMarketingEmail, markMarketingEmailSent } from "../lib/marketingEmail.js";
import { customerPromoPhone, enqueueCustomerPromo } from "../whatsapp/outbox.js";

// Bloque 160 (pedido del dueño, 2026-11-20): bajó de precio un producto que el cliente guardó en favoritos (10:15 y 17:15 de
// Cuba). Una vez por bajada: la marca Product.priceDropNotifiedAt evita repetirlo. Solo bajadas de 5 % o más, ya asentadas
// (una hora sin volver a cambiar).
// Bloque 161 (el dueño, 2026-11-20): se quitó el aviso de "tiendas nuevas en tu provincia". Al cliente no se le avisa de
// cosas que no tienen que ver con lo que él hizo (sus pedidos, compras, envíos, devoluciones, facturas, lo que guardó o pidió).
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

// Una tienda lanzó una oferta de un producto que estos clientes tienen en su carrito (lib/cartOffers.js).
export async function sendCartOfferNotices({ userIds, vendorId, product, percent, code, expiresAt, waNow = new Set() }) {
  const [vendor, users] = await Promise.all([
    prisma.vendor.findUnique({ where: { id: vendorId }, select: { id: true, slug: true, companyName: true, logoUrl: true, color: true } }),
    prisma.user.findMany({ where: { id: { in: userIds } }, select: USER_FIELDS }),
  ]);
  const discountLabel = `${percent} % de descuento`;
  let notified = 0;
  for (const user of users) {
    const used = await reach(user, {
      push: { category: "favorites", title: `${discountLabel} en ${product.name.slice(0, 60)}`, body: `${vendor.companyName} te lo ofrece porque lo tienes en tu carrito. Termina tu pedido.`, url: "/carrito", tag: `cart-offer-${product.id}` },
      email: () => sendCartOfferEmail({ customer: user, vendor, product, percent, code, expiresAt, unsubscribeUrl: unsubscribeUrl(user.id) }),
      whatsapp: { kind: "cart_offer", vendor, product: { name: product.name }, offer: { discountLabel, code, expiresAt } },
    }, waNow);
    if (used) notified++;
  }
  return { users: users.length, notified };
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

export function startCustomerInterestJob() {
  const drops = () => sendPriceDropNotices().then((r) => console.log(`[customerInterest] bajadas de precio: productos=${r.products} avisados=${r.notified}`)).catch((err) => console.error("[customerInterest] bajadas:", err));
  cron.schedule("15 10 * * *", drops, { timezone: "America/Havana" });
  cron.schedule("15 17 * * *", drops, { timezone: "America/Havana" });
}
