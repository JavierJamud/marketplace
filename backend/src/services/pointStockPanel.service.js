// Existencias de todos los puntos de venta en una sola pantalla: ver, cambiar varias a la vez y pasar mercancía de un punto a
// otro. Las del punto principal viven en Product y las de los demás en ProductPoint.
import { z } from "zod";
import { prisma } from "../lib/prisma.js";
import { AppError } from "../utils/AppError.js";
import { notifyRestock } from "../lib/growthNotices.js";

const MAX_PRODUCTS = 1000;
const qty = z.number().int().min(0).max(1_000_000);
const id = z.string().min(1).max(40);

export const stockChangesSchema = z.object({
  changes: z
    // `expected`: lo que se veía al abrir la pantalla. Si entretanto cambió (una venta, otra persona), no se pisa.
    .array(z.object({ productId: id, pointId: id, size: z.string().min(1).max(40).nullable().optional(), expected: qty, stock: qty }))
    .min(1, "No hay cambios que guardar.")
    .max(500, "Guarda hasta 500 cambios a la vez."),
});

export const transferSchema = z.object({
  productId: id,
  fromPointId: id,
  toPointId: id,
  size: z.string().min(1).max(40).nullable().optional(),
  quantity: z.number().int().min(1, "Escribe cuántas unidades pasan.").max(1_000_000),
});

const total = (sizeStock) => Object.values(sizeStock).reduce((sum, n) => sum + Number(n || 0), 0);

async function pointsOf(vendorId) {
  const points = await prisma.salePoint.findMany({
    where: { vendorId },
    select: { id: true, name: true, isMain: true, isActive: true, pausedByPlan: true },
    orderBy: [{ isMain: "desc" }, { sortOrder: "asc" }, { createdAt: "asc" }],
  });
  return points.length > 1 ? points : [];
}

export async function stockPanel(vendor, staffPoint = null) {
  const points = await pointsOf(vendor.id);
  if (!points.length) return { points: [], products: [], editable: [] };
  const products = await prisma.product.findMany({
    where: { vendorId: vendor.id },
    select: {
      id: true, name: true, images: true, sizes: true, isActive: true, soldAtMain: true, stock: true, unlimitedStock: true, sizeStock: true,
      pointOffers: { select: { pointId: true, stock: true, unlimitedStock: true, sizeStock: true } },
    },
    orderBy: { name: "asc" },
    take: MAX_PRODUCTS,
  });
  const main = points.find((p) => p.isMain);
  const place = (pointId, row) => ({ pointId, stock: row.stock, unlimited: row.unlimitedStock, sizeStock: row.sizeStock ?? null });
  return {
    points,
    editable: staffPoint ? [staffPoint.id] : points.map((p) => p.id),
    products: products.map((p) => ({
      id: p.id,
      name: p.name,
      image: p.images?.[0] ?? null,
      sizes: p.sizes,
      isActive: p.isActive,
      places: [...(p.soldAtMain ? [place(main.id, p)] : []), ...p.pointOffers.map((o) => place(o.pointId, o))],
    })),
  };
}

// Bloquea el producto y sus filas de puntos hasta terminar la transacción (mismo candado que usan los pedidos y la caja).
async function lockProduct(tx, vendorId, productId) {
  await tx.$queryRaw`SELECT id FROM "Product" WHERE id = ${productId} FOR UPDATE`;
  await tx.$queryRaw`SELECT id FROM "ProductPoint" WHERE "productId" = ${productId} FOR UPDATE`;
  const product = await tx.product.findFirst({ where: { id: productId, vendorId }, include: { pointOffers: true } });
  if (!product) throw new AppError("Uno de los productos ya no existe. Actualiza la página.", 404);
  return product;
}

const rowAt = (product, point) => (point.isMain ? (product.soldAtMain ? product : null) : product.pointOffers.find((o) => o.pointId === point.id) ?? null);

const unitsAt = (row, size) => (size ? Number(row.sizeStock?.[size] ?? 0) : row.stock);

function assertSize(product, size) {
  if (product.sizes.length && !product.sizes.includes(size)) throw new AppError(`"${product.name}" lleva existencias por talla: indica una talla válida.`, 400);
  if (!product.sizes.length && size) throw new AppError(`"${product.name}" no tiene tallas.`, 400);
}

// Escribe las unidades nuevas en la fila (en memoria y en la base).
async function writeUnits(tx, product, point, row, size, value) {
  const data = size ? { sizeStock: { ...(row.sizeStock ?? {}), [size]: value } } : { stock: value };
  if (size) data.stock = total(data.sizeStock);
  Object.assign(row, data);
  if (point.isMain) await tx.product.update({ where: { id: product.id }, data: { ...data, editedAt: new Date() } });
  else await tx.productPoint.update({ where: { productId_pointId: { productId: product.id, pointId: point.id } }, data });
}

const hasStock = (product) =>
  (product.soldAtMain && (product.unlimitedStock || product.stock > 0)) || product.pointOffers.some((o) => o.unlimitedStock || o.stock > 0);

export async function saveStock(vendor, body, assertMayEdit) {
  const { changes } = stockChangesSchema.parse(body);
  const points = new Map((await pointsOf(vendor.id)).map((p) => [p.id, p]));
  for (const c of changes) {
    if (!points.has(c.pointId)) throw new AppError("Uno de los puntos de venta ya no existe. Actualiza la página.", 400);
    await assertMayEdit(c.pointId);
  }
  const byProduct = new Map();
  for (const c of changes) {
    if (!byProduct.has(c.productId)) byProduct.set(c.productId, []);
    byProduct.get(c.productId).push(c);
  }
  const conflicts = [];
  const restocked = [];
  let saved = 0;
  // Todo o nada: un dato mal escrito no deja la mitad de los cambios guardados. Los que chocan con una venta se saltan.
  await prisma.$transaction(
    async (tx) => {
      for (const [productId, list] of byProduct) {
        const product = await lockProduct(tx, vendor.id, productId);
        const wasOut = !hasStock(product);
        for (const c of list) {
          const point = points.get(c.pointId);
          const size = c.size ?? null;
          assertSize(product, size);
          const row = rowAt(product, point);
          if (!row) throw new AppError(`"${product.name}" no se vende en ${point.name}.`, 400);
          if (row.unlimitedStock) throw new AppError(`En ${point.name}, "${product.name}" está como "disponible siempre": no lleva existencias.`, 400);
          const current = unitsAt(row, size);
          if (current !== c.expected) {
            conflicts.push({ productId, pointId: point.id, size, current, name: product.name, pointName: point.name });
            continue;
          }
          if (current === c.stock) continue;
          await writeUnits(tx, product, point, row, size, c.stock);
          saved++;
        }
        if (wasOut && hasStock(product)) restocked.push(product);
      }
    },
    { timeout: 30_000 },
  );
  // Quienes pidieron "Avísame" con cuenta se enteran de que volvió, igual que al editar el producto.
  for (const product of restocked) {
    const requests = await prisma.productRequest.findMany({ where: { productId: product.id, customerId: { not: null } }, select: { customerId: true } });
    await prisma.productRequest.deleteMany({ where: { productId: product.id } });
    if (product.isActive && requests.length) {
      void notifyRestock({ product, vendor, customerIds: requests.map((r) => r.customerId) }).catch((err) => console.error("[growth] reposición:", err?.message ?? err));
    }
  }
  return { saved, conflicts };
}

export async function transferStock(vendor, body, assertMayEdit) {
  const data = transferSchema.parse(body);
  const points = new Map((await pointsOf(vendor.id)).map((p) => [p.id, p]));
  const from = points.get(data.fromPointId);
  const to = points.get(data.toPointId);
  if (!from || !to) throw new AppError("Uno de los puntos de venta ya no existe. Actualiza la página.", 400);
  if (from.id === to.id) throw new AppError("Elige dos puntos distintos.", 400);
  await assertMayEdit(from.id);
  const size = data.size ?? null;
  const name = await prisma.$transaction(async (tx) => {
    const product = await lockProduct(tx, vendor.id, data.productId);
    assertSize(product, size);
    const source = rowAt(product, from);
    if (!source) throw new AppError(`"${product.name}" no se vende en ${from.name}.`, 400);
    if (source.unlimitedStock) throw new AppError(`En ${from.name} está como "disponible siempre": no hay unidades contadas que mover.`, 400);
    const available = unitsAt(source, size);
    if (available < data.quantity) throw new AppError(`En ${from.name} solo quedan ${available}.`, 409);
    let target = rowAt(product, to);
    if (target?.unlimitedStock) throw new AppError(`En ${to.name} está como "disponible siempre": no hace falta pasarle unidades.`, 400);
    if (!target) {
      // El destino empieza a venderlo, con el precio general.
      const empty = { stock: 0, unlimitedStock: false, ...(product.sizes.length ? { sizeStock: Object.fromEntries(product.sizes.map((s) => [s, 0])) } : {}) };
      if (to.isMain) {
        await tx.product.update({ where: { id: product.id }, data: { soldAtMain: true, ...empty } });
        Object.assign(product, { soldAtMain: true, ...empty });
        target = product;
      } else {
        target = await tx.productPoint.create({ data: { productId: product.id, pointId: to.id, ...empty } });
      }
    }
    await writeUnits(tx, product, from, source, size, available - data.quantity);
    await writeUnits(tx, product, to, target, size, unitsAt(target, size) + data.quantity);
    return product.name;
  });
  return { moved: data.quantity, productName: name, from: from.name, to: to.name, size };
}
