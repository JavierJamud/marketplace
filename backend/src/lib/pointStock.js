// Existencias de los puntos de venta que no son el principal (ProductPoint). Las del principal siguen en Product y las manejan
// los mismos caminos de siempre (pedidos, caja, mesas, personal). Todo se usa dentro de una transacción.

// Punto del que sale un pedido cuando NO es el principal; null = descontar de Product como siempre (pedido sin punto, del
// principal o de un punto que ya se borró).
export async function extraPointOf(db, pointId) {
  if (!pointId) return null;
  const point = await db.salePoint.findUnique({ where: { id: pointId }, select: { id: true, name: true, isMain: true } });
  return point && !point.isMain ? point : null;
}

async function lockedRow(tx, pointId, productId) {
  const rows = await tx.$queryRaw`SELECT "stock", "sizeStock", "unlimitedStock" FROM "ProductPoint" WHERE "productId" = ${productId} AND "pointId" = ${pointId} FOR UPDATE`;
  return rows[0] ?? null;
}

async function writeSize(tx, pointId, productId, row, size, next) {
  const sizeStock = { ...(row?.sizeStock ?? {}), [size]: next };
  const stock = Object.values(sizeStock).reduce((sum, n) => sum + Number(n), 0);
  await tx.productPoint.update({ where: { productId_pointId: { productId, pointId } }, data: { sizeStock, stock } });
}

// Descuenta del punto. Devuelve { ok, available }: ok false si no alcanza o el producto no se vende en ese punto.
export async function takePointStock(tx, { pointId, productId, size, quantity }) {
  const row = await lockedRow(tx, pointId, productId);
  if (!row) return { ok: false, available: 0 };
  if (row.unlimitedStock) return { ok: true, available: null };
  const available = size ? Number(row.sizeStock?.[size] ?? 0) : row.stock;
  if (available < quantity) return { ok: false, available };
  if (size) await writeSize(tx, pointId, productId, row, size, available - quantity);
  else await tx.productPoint.update({ where: { productId_pointId: { productId, pointId } }, data: { stock: { decrement: quantity } } });
  return { ok: true, available: available - quantity };
}

// Devuelve existencias al punto (pedido confirmado que se anula). Si la tienda ya había quitado el producto de ese punto, la
// fila se vuelve a crear: la mercancía volvió a ese lugar.
export async function returnPointStock(tx, { pointId, productId, size, quantity }) {
  const product = await tx.product.findUnique({ where: { id: productId }, select: { id: true } });
  if (!product) return;
  const row = await lockedRow(tx, pointId, productId);
  if (row?.unlimitedStock) return;
  if (!row) {
    await tx.productPoint.create({ data: { productId, pointId, stock: quantity, ...(size ? { sizeStock: { [size]: quantity } } : {}) } });
    return;
  }
  if (size) await writeSize(tx, pointId, productId, row, size, Number(row.sizeStock?.[size] ?? 0) + quantity);
  else await tx.productPoint.update({ where: { productId_pointId: { productId, pointId } }, data: { stock: { increment: quantity } } });
}
