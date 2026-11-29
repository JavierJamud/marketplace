// Existencias por talla del punto principal (las columnas de Product). Las usan los pedidos y las facturas; todo dentro de una
// transacción. Las de los demás puntos de venta están en pointStock.js.

// Bloque 52: decremento/incremento atómico de stock POR TALLA. `sizeStock`
// es JSON, y Prisma no da un `updateMany({ where: { stock: { gte } } })`
// para un valor DENTRO de un JSON — en vez de armar SQL crudo con
// jsonb_set/to_jsonb a mano (frágil, fácil de romper con un paréntesis de
// más), se usa `SELECT ... FOR UPDATE` dentro de la misma transacción: eso
// bloquea la fila hasta que la transacción termina, así que dos
// confirmaciones concurrentes sobre el mismo producto quedan serializadas
// (la segunda espera a que la primera termine y lee el valor YA actualizado)
// — misma garantía atómica que el updateMany+WHERE que protege el stock
// general, solo que con lock explícito en vez de un WHERE condicional.
export async function decrementSizeStock(tx, productId, size, quantity) {
  const rows = await tx.$queryRaw`SELECT "sizeStock" FROM "Product" WHERE id = ${productId} FOR UPDATE`;
  const current = Number(rows[0]?.sizeStock?.[size] ?? 0);
  if (current < quantity) return false;
  const nextSizeStock = { ...rows[0].sizeStock, [size]: current - quantity };
  const nextTotal = Object.values(nextSizeStock).reduce((sum, n) => sum + Number(n), 0);
  await tx.product.update({ where: { id: productId }, data: { sizeStock: nextSizeStock, stock: nextTotal } });
  return true;
}

export async function incrementSizeStock(tx, productId, size, quantity) {
  const rows = await tx.$queryRaw`SELECT "sizeStock" FROM "Product" WHERE id = ${productId} FOR UPDATE`;
  const current = Number(rows[0]?.sizeStock?.[size] ?? 0);
  const nextSizeStock = { ...(rows[0]?.sizeStock ?? {}), [size]: current + quantity };
  const nextTotal = Object.values(nextSizeStock).reduce((sum, n) => sum + Number(n), 0);
  await tx.product.update({ where: { id: productId }, data: { sizeStock: nextSizeStock, stock: nextTotal } });
}
