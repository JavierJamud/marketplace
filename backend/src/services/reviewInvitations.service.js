// Agradecimiento por la compra y enlace para dejar una reseña, sin iniciar sesión. 24 horas después de que un pedido se entrega, el
// sistema le manda al cliente un correo en nombre de la tienda con un enlace único (solo se guarda su huella) a una página donde
// escribe su reseña: ya está comprobado que compró. La tienda también puede mandar la invitación a mano o copiar el enlace.
import crypto from "node:crypto";
import { prisma } from "../lib/prisma.js";
import { env } from "../config/env.js";
import { AppError } from "../utils/AppError.js";
import { sendReviewInvitationEmail, storeEmailsAllowed } from "../lib/email.js";
import { recalcVendorRating } from "../lib/ratings.js";
import { REVIEW_INVITE_HOURS } from "../lib/orderStatus.js";

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
export const INVITATION_DAYS = 30;
// Solo se invitan compras recientes: un pedido de hace meses ya no es el momento.
const AUTO_WINDOW_DAYS = 14;

const hashOf = (token) => crypto.createHash("sha256").update(token).digest("hex");
const newToken = () => crypto.randomBytes(24).toString("base64url");
export const inviteLink = (token) => `${env.frontendUrl.split(",")[0].trim().replace(/\/+$/, "")}/resena/${token}`;

const orderInclude = {
  vendor: { select: { id: true, companyName: true, logoUrl: true, status: true, isBlocked: true, deletedAt: true, slug: true } },
  items: { select: { productId: true, name: true, product: { select: { images: true } } } },
  reviewInvitation: true,
};

// Crea (o renueva) la invitación de un pedido y, si hay correo y el plan de la tienda lo permite, lo envía. Siempre devuelve el enlace
// para que la tienda lo comparta a mano. `emailed`: salió el correo. `reason`: por qué no (NO_EMAIL, PLAN, FAILED).
export async function sendInvitationForOrder(orderId, { mode = "AUTO", vendorId = null } = {}) {
  const order = await prisma.order.findUnique({ where: { id: orderId }, include: orderInclude });
  if (!order || (vendorId && order.vendorId !== vendorId)) throw new AppError("Pedido no encontrado.", 404);
  if (order.status !== "DELIVERED") throw new AppError("Solo se invita a reseñar un pedido ya entregado.", 409);
  const vendor = order.vendor;
  if (!vendor || vendor.deletedAt || vendor.isBlocked || vendor.status !== "ACTIVE") throw new AppError("La tienda no está activa.", 409);

  const token = newToken();
  const data = { tokenHash: hashOf(token), email: order.customerEmail ?? null, mode, expiresAt: new Date(Date.now() + INVITATION_DAYS * DAY_MS), sentAt: null, openedAt: null };
  const invitation = order.reviewInvitation
    ? await prisma.reviewInvitation.update({ where: { id: order.reviewInvitation.id }, data })
    : await prisma.reviewInvitation.create({ data: { ...data, orderId: order.id, vendorId: vendor.id } });
  const link = inviteLink(token);

  let reason = null;
  if (!order.customerEmail) reason = "NO_EMAIL";
  else if (!(await storeEmailsAllowed(vendor.id))) reason = "PLAN";
  else {
    const result = await sendReviewInvitationEmail({
      to: order.customerEmail, vendorId: vendor.id, orderId: order.id, vendorName: vendor.companyName, vendorLogoUrl: vendor.logoUrl,
      customerName: order.customerName, products: [...new Set(order.items.map((i) => i.name))], url: link,
    }).catch((err) => ({ ok: false, error: err?.message }));
    if (result?.ok) await prisma.reviewInvitation.update({ where: { id: invitation.id }, data: { sentAt: new Date() } });
    else reason = "FAILED";
  }
  return { link, emailed: !reason, reason, invitationId: invitation.id };
}

// Cada hora: pedidos entregados hace más de 24 horas (y menos de 14 días) que todavía no tienen invitación.
export async function sweepReviewInvitations(now = new Date()) {
  const from = new Date(now.getTime() - AUTO_WINDOW_DAYS * DAY_MS);
  const to = new Date(now.getTime() - REVIEW_INVITE_HOURS * HOUR_MS);
  const orders = await prisma.order.findMany({
    where: {
      status: "DELIVERED", tableNumber: null, reviewInvitation: null, customerEmail: { not: null },
      vendor: { status: "ACTIVE", isBlocked: false, deletedAt: null },
      events: { some: { type: "DELIVERED", createdAt: { gte: from, lte: to } } },
    },
    select: { id: true },
    orderBy: { createdAt: "asc" },
    take: 40,
  });
  let sent = 0;
  for (const o of orders) {
    try {
      const r = await sendInvitationForOrder(o.id, { mode: "AUTO" });
      if (r.emailed) sent += 1;
    } catch (err) {
      console.error("[reseñas] invitación del pedido", o.id, err?.message ?? err);
    }
  }
  return sent;
}

// Para la tienda: sus compras entregadas de los últimos 60 días y si ya se invitó a reseñar cada una.
export async function listForVendor(vendorId) {
  const since = new Date(Date.now() - 60 * DAY_MS);
  const orders = await prisma.order.findMany({
    where: { vendorId, status: "DELIVERED", tableNumber: null, createdAt: { gte: since } },
    orderBy: { createdAt: "desc" },
    take: 120,
    select: {
      id: true, code: true, customerName: true, customerEmail: true, createdAt: true,
      items: { select: { name: true } },
      events: { where: { type: "DELIVERED" }, orderBy: { createdAt: "desc" }, take: 1, select: { createdAt: true } },
      reviewInvitation: { select: { sentAt: true, mode: true, _count: { select: { reviews: true } } } },
    },
  });
  return orders.map((o) => {
    const inv = o.reviewInvitation;
    const state = inv?._count.reviews > 0 ? "REVIEWED" : inv?.sentAt ? "SENT" : "NOT_SENT";
    return {
      orderId: o.id, code: o.code, customerName: o.customerName, hasEmail: !!o.customerEmail,
      deliveredAt: o.events[0]?.createdAt ?? o.createdAt,
      items: [...new Set(o.items.map((i) => i.name))].slice(0, 3),
      state, sentAt: inv?.sentAt ?? null, mode: inv?.mode ?? null,
    };
  });
}

// --- Lo que ve el cliente (sin sesión) --------------------------------------------------------------------------------------
async function loadByToken(token) {
  const invitation = await prisma.reviewInvitation.findUnique({
    where: { tokenHash: hashOf(String(token ?? "")) },
    include: {
      order: { select: { id: true, code: true, customerId: true, customerName: true, items: { select: { productId: true, name: true, product: { select: { images: true } } } } } },
      vendor: { select: { id: true, companyName: true, slug: true, logoUrl: true, color: true, status: true, isBlocked: true, deletedAt: true } },
      reviews: { select: { invitationProductId: true } },
    },
  });
  if (!invitation) throw new AppError("Este enlace no existe o ya no sirve.", 404);
  if (invitation.expiresAt.getTime() <= Date.now()) throw new AppError("Este enlace venció. Si quieres dejar tu reseña, pídele a la tienda uno nuevo.", 410);
  return invitation;
}

export async function invitationInfo(token) {
  const inv = await loadByToken(token);
  if (!inv.openedAt) await prisma.reviewInvitation.update({ where: { id: inv.id }, data: { openedAt: new Date() } }).catch(() => {});
  const done = new Set(inv.reviews.map((r) => r.invitationProductId ?? "STORE"));
  const seen = new Set();
  const products = inv.order.items
    .filter((i) => i.productId && !seen.has(i.productId) && seen.add(i.productId))
    .map((i) => ({ id: i.productId, name: i.name, image: i.product?.images?.[0] ?? null, reviewed: done.has(i.productId) }));
  return {
    store: { name: inv.vendor.companyName, slug: inv.vendor.slug, logoUrl: inv.vendor.logoUrl, color: inv.vendor.color },
    customerName: inv.order.customerName,
    orderCode: inv.order.code,
    products,
    storeReviewed: done.has("STORE"),
  };
}

// La reseña es de la TIENDA (no del producto): nombra lo que compró el cliente ("Compró: Panel solar") pero no cuelga del producto, así
// que si un día el producto deja de venderse la reseña se mantiene. Una por producto comprado (y una general) por invitación. Sale con
// el nombre del cliente y la marca de compra verificada.
export async function submitReview(token, { productId = null, rating = null, title = null, comment }) {
  const inv = await loadByToken(token);
  if (inv.vendor.deletedAt || inv.vendor.isBlocked || inv.vendor.status !== "ACTIVE") throw new AppError("Esta tienda ya no está disponible.", 409);
  const text = String(comment ?? "").trim();
  if (!text) throw new AppError("Escribe tu comentario.", 400);
  if (text.length > 1000) throw new AppError("El comentario admite hasta 1000 caracteres.", 400);
  const stars = rating == null ? null : Math.round(Number(rating));
  if (stars !== null && !(stars >= 1 && stars <= 5)) throw new AppError("Las estrellas van de 1 a 5.", 400);
  let product = null;
  if (productId) {
    product = inv.order.items.find((i) => i.productId === productId);
    if (!product) throw new AppError("Ese producto no está en tu compra.", 400);
  }
  if (inv.reviews.some((r) => (r.invitationProductId ?? null) === (productId ?? null))) throw new AppError("Ya dejaste tu reseña de esto. ¡Gracias!", 409);

  const review = await prisma.review
    .create({
      data: {
        vendorId: inv.vendorId, productId: null, productName: null, purchasedItem: product?.name ?? null, invitationProductId: productId ?? null,
        userId: inv.order.customerId ?? null, authorName: inv.order.customerName?.trim() || "Cliente",
        rating: stars, title: String(title ?? "").trim().slice(0, 40) || null, comment: text,
        isVerifiedPurchase: true, invitationId: inv.id,
      },
    })
    .catch((err) => {
      if (err?.code === "P2002") throw new AppError("Ya dejaste tu reseña de esto. ¡Gracias!", 409);
      throw err;
    });
  if (stars) await recalcVendorRating(inv.vendorId);
  return { ok: true, reviewId: review.id };
}
