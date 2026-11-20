import { prisma } from "./prisma.js";
import { notifyUsers } from "./notify.js";
import { sendRestockEmail } from "./email.js";

// Bloque 160 (pedido del dueño, 2026-11-20): avisos que empujan a vender y a volver, siempre con datos reales.
//  - A la tienda (aviso GROWTH_TIP: campanita, push y WhatsApp "Tiendas: ideas para vender más"): compartir el producto que
//    acaba de publicar (como mucho uno al día) y su primera venta entregada (una sola vez en la vida de la tienda).
//  - Al cliente que pidió "Avísame" de un producto agotado: que ya hay otra vez (lo había pedido, así que no depende de las
//    preferencias de promociones). Antes la solicitud se borraba al reponer sin avisarle a nadie.

const SHARE_EVERY_MS = 20 * 60 * 60 * 1000;

const productPath = (vendorSlug, productSlug) => `/producto/${vendorSlug}/${productSlug}`;

// Producto recién publicado. El tope se toma con un update condicional: dos productos creados a la vez no mandan dos avisos.
export async function nudgeShareProduct(vendorId, product) {
  if (!product?.isActive || !product.slug) return false;
  const cutoff = new Date(Date.now() - SHARE_EVERY_MS);
  const vendor = await prisma.vendor.findUnique({ where: { id: vendorId }, select: { slug: true, status: true, isBlocked: true } });
  if (!vendor || vendor.status !== "ACTIVE" || vendor.isBlocked) return false;
  const { count } = await prisma.vendor.updateMany({
    where: { id: vendorId, OR: [{ lastShareNudgeAt: null }, { lastShareNudgeAt: { lt: cutoff } }] },
    data: { lastShareNudgeAt: new Date() },
  });
  if (!count) return false;
  await prisma.vendorNotification.create({
    data: {
      vendorId,
      type: "GROWTH_TIP",
      title: "Comparte tu producto nuevo",
      body: `"${String(product.name).slice(0, 80)}" ya está en tu tienda. Compártelo en tu estado y en tus grupos de WhatsApp: cada persona que lo abre lo puede pedir.`,
      refCode: productPath(vendor.slug, product.slug),
    },
  });
  return true;
}

// Primera venta entregada de la tienda (la llama recordOrderEvent con DELIVERED). Solo cuenta si es la única entregada.
export async function celebrateFirstDelivery(orderId) {
  const order = await prisma.order.findUnique({ where: { id: orderId }, select: { vendorId: true, vendor: { select: { slug: true } } } });
  if (!order?.vendorId) return false;
  const delivered = await prisma.orderEvent.count({ where: { type: "DELIVERED", order: { vendorId: order.vendorId } } });
  if (delivered !== 1) return false;
  const already = await prisma.vendorNotification.findFirst({ where: { vendorId: order.vendorId, type: "GROWTH_TIP", title: "¡Tu primera venta entregada!" }, select: { id: true } });
  if (already) return false;
  await prisma.vendorNotification.create({
    data: {
      vendorId: order.vendorId,
      type: "GROWTH_TIP",
      title: "¡Tu primera venta entregada!",
      body: "Felicidades. Pídele a tu cliente que te deje una reseña y comparte tu tienda en tus estados de WhatsApp: un cliente contento trae a otros.",
      refCode: `/tienda/${order.vendor.slug}`,
    },
  });
  return true;
}

// Volvió a haber un producto agotado. `customerIds`: quienes lo pidieron con cuenta (los invitados no dejan cómo avisarles).
export async function notifyRestock({ product, vendor, customerIds }) {
  const ids = [...new Set((customerIds ?? []).filter(Boolean))];
  if (!ids.length) return 0;
  const url = productPath(vendor.slug, product.slug);
  // En vivo, push y WhatsApp "Clientes: lo que les interesa" a quien confirmó su número.
  await notifyUsers(ids, {
    category: "favorites",
    title: `Ya hay de nuevo: ${String(product.name).slice(0, 60)}`,
    body: `${vendor.companyName} repuso el producto que pediste. Pídelo antes de que se vuelva a agotar.`,
    url,
    tag: `restock-${product.id}`,
  }).catch((err) => console.error("[growthNotices] reposición:", err?.message ?? err));
  const users = await prisma.user.findMany({ where: { id: { in: ids }, deletedAt: null, isSuspended: false }, select: { id: true, email: true, fullName: true } });
  for (const user of users) {
    await sendRestockEmail({ customer: user, vendor, product, url }).catch((err) => console.error("[growthNotices] correo de reposición:", err?.message ?? err));
  }
  return users.length;
}
