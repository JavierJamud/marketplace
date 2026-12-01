import { z } from "zod";
import { prisma } from "../lib/prisma.js";
import { AppError } from "../utils/AppError.js";
import { syncCartPresence } from "../lib/cartDemand.js";
import { offersForProducts } from "../lib/cartOffers.js";
import { isBotRequest } from "../lib/vendorDailyStats.js";

// Bloque 54: carrito persistente por cuenta — una sola fila por usuario
// (upsert), pisada en cada cambio (ver PUT). Solo tiene sentido para
// clientes logueados; el carrito de un invitado sigue siendo 100%
// localStorage (CartContext.jsx), nunca toca este endpoint.

const presenceSchema = z.object({ browserId: z.string().trim().min(8).max(100), productIds: z.array(z.string().max(40)).max(100) });

// POST /cart/presence (público) — qué productos tiene ahora el carrito de este navegador o cuenta, para decirle a cada tienda
// cuáles de los suyos están en carritos. Una sesión que no sea de cliente (tienda, equipo, admin) no cuenta.
export async function saveCartPresence(req, res) {
  const parsed = presenceSchema.safeParse(req.body);
  if (parsed.success && !isBotRequest(req) && (!req.user || req.user.role === "CUSTOMER")) {
    await syncCartPresence({ ...parsed.data, userId: req.user?.id ?? null });
  }
  res.status(204).end();
}

// GET /cart/offers?ids=a,b (público) — ofertas vigentes de los productos que están en el carrito.
export async function getCartOffers(req, res) {
  const ids = String(req.query.ids ?? "").split(",").map((s) => s.trim()).filter((s) => s && s.length <= 40).slice(0, 100);
  res.json({ offers: await offersForProducts(ids) });
}

// GET — al iniciar sesión (en cualquier dispositivo), CartContext.jsx pide
// esto para restaurar lo que había en la cuenta. null = nunca se guardó nada
// (cliente nuevo o que nunca tuvo carrito logueado).
export async function getMyCart(req, res) {
  const snapshot = await prisma.cartSnapshot.findUnique({ where: { userId: req.user.id } });
  if (!snapshot) return res.json({ cart: null });
  res.json({ cart: { vendorMeta: snapshot.vendorMeta, items: snapshot.items, discount: snapshot.discount } });
}

const saveCartSchema = z.object({
  vendorMeta: z.record(z.any()),
  // Tope de líneas y de tamaño: el carrito se guarda tal cual en la base en cada cambio, y sin tope una sola cuenta podía
  // guardar un JSON enorme. 100 líneas es el mismo tope que crear un pedido.
  items: z.array(z.record(z.string().max(60), z.any())).max(100, "El carrito admite hasta 100 productos distintos."),
  discount: z.record(z.any()).nullable().optional(),
});

// PUT — CartContext.jsx llama esto (debounced) en cada cambio mientras hay
// sesión activa: agregar/quitar/cambiar cantidad, aplicar código, etc.
export async function saveMyCart(req, res) {
  const data = saveCartSchema.parse(req.body);
  if (JSON.stringify(data).length > 100_000) throw new AppError("El carrito es demasiado grande para guardarlo.", 400);
  await prisma.cartSnapshot.upsert({
    where: { userId: req.user.id },
    update: { vendorMeta: data.vendorMeta, items: data.items, discount: data.discount ?? null },
    create: { userId: req.user.id, vendorMeta: data.vendorMeta, items: data.items, discount: data.discount ?? null },
  });
  res.status(204).send();
}

// DELETE — el carrito local queda vacío (se confirmó un pedido, o el
// cliente vació todo a mano) — sin esto, la próxima vez que inicie sesión
// en otro dispositivo revivirían productos que ya compró o que ya no quiere.
export async function deleteMyCart(req, res) {
  await prisma.cartSnapshot.deleteMany({ where: { userId: req.user.id } });
  res.status(204).send();
}
