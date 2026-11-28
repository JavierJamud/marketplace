// Caja de cobro en tiendas con puntos de venta: en qué punto está la caja y con qué precio y existencias vende cada producto.
// En la base, una venta o un movimiento del punto principal (o de una tienda sin puntos) lleva pointId vacío.
import { prisma } from "./prisma.js";
import { AppError } from "../utils/AppError.js";

// Puntos que la caja puede usar (activos y dentro del plan; el principal siempre). Menos de dos = no hay nada que elegir.
export async function registerPoints(vendorId) {
  const rows = await prisma.salePoint.findMany({
    where: { vendorId, OR: [{ isMain: true }, { isActive: true, pausedByPlan: false }] },
    select: { id: true, name: true, isMain: true },
    orderBy: [{ isMain: "desc" }, { sortOrder: "asc" }, { createdAt: "asc" }],
  });
  return rows.length > 1 ? rows : [];
}

// `wanted` es el id que manda la caja (vacío = principal). Con `strict`, un punto que ya no sirve es un error: cobrar en
// silencio contra otro punto descuadraría las existencias.
export async function registerPoint(vendorId, wanted, { strict = true } = {}) {
  const points = await registerPoints(vendorId);
  const main = points.find((p) => p.isMain) ?? null;
  if (!wanted || wanted === main?.id) return { points, current: main, pointId: null };
  const extra = points.find((p) => p.id === wanted);
  if (extra) return { points, current: extra, pointId: extra.id };
  if (strict) throw new AppError("Ese punto de venta ya no está disponible. Elige en qué punto está esta caja.", 409);
  return { points, current: main, pointId: null };
}

// El producto tal como se vende en ese punto: precio, moneda y existencias de allí.
export async function productAtRegister(db, product, pointId) {
  if (!pointId) {
    if (product.soldAtMain === false) throw new AppError(`"${product.name}" no se vende en el punto principal. Márcalo en Productos, en "Dónde se vende".`, 409);
    return product;
  }
  const offer = await db.productPoint.findUnique({ where: { productId_pointId: { productId: product.id, pointId } } });
  if (!offer) {
    const point = await db.salePoint.findUnique({ where: { id: pointId }, select: { name: true } });
    throw new AppError(`"${product.name}" no se vende en ${point?.name ?? "este punto"}. Márcalo en Productos, en "Dónde se vende".`, 409);
  }
  return { ...product, stock: offer.stock, unlimitedStock: offer.unlimitedStock, price: offer.price ?? product.price, currency: offer.currency ?? product.currency };
}
