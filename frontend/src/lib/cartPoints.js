// Puntos de venta en el carrito (Bloque 162): un pedido sale de un solo punto. Los productos de tiendas con puntos traen
// `salePoints` (dónde se venden, con su precio y existencias); aquí se decide cuál usar y con qué datos entra al carrito.

export const stockAt = (option, size) =>
  option.unlimitedStock ? Infinity : size ? Number(option.sizeStock?.[size] ?? 0) : Number(option.stock) || 0;

// Lo que el carrito guarda del punto elegido (para el pago y los avisos).
export const pointMeta = (o) => ({
  pointId: o.pointId, name: o.name, address: o.address ?? null, whatsapp: o.whatsapp ?? null,
  provinceId: o.provinceId ?? null, provinceName: o.provinceName ?? null, municipalityName: o.municipalityName ?? null,
  pickup: o.pickup, delivery: o.delivery, covers: o.covers ?? [],
});

// Los datos de cada punto que viajan con la línea, para poder pasar el carrito de un punto a otro.
export const slimOptions = (options) =>
  (options ?? []).map((o) => ({
    ...pointMeta(o),
    price: Number(o.price), currency: o.currency, ownPrice: !!o.ownPrice,
    stock: o.stock, unlimitedStock: o.unlimitedStock, sizeStock: o.sizeStock ?? null, servesZone: o.servesZone,
  }));

// Una línea (o un producto por agregar) con el precio, la moneda y el techo de existencias de ese punto.
export function atPoint(line, option) {
  const size = line.size ?? null;
  const stock = stockAt(option, size);
  return {
    ...line,
    price: Number(option.price),
    currency: option.currency,
    priceTiers: option.ownPrice ? [] : line.basePriceTiers ?? line.priceTiers ?? [],
    basePriceTiers: line.basePriceTiers ?? line.priceTiers ?? [],
    stock: stock === Infinity ? null : stock,
  };
}

// Qué punto usar al agregar: el pedido por la ficha; si el carrito ya sale de uno y lo tiene, ese; si solo uno sirve al
// cliente, ese. Si no está claro, null y se le pregunta.
export function pickPoint(product, current) {
  const options = product.salePoints ?? [];
  const size = product.size ?? null;
  if (product.chosenPointId) return options.find((o) => o.pointId === product.chosenPointId) ?? null;
  if (current) return options.find((o) => o.pointId === current.pointId && stockAt(o, size) > 0) ?? null;
  const usable = options.filter((o) => stockAt(o, size) > 0 && o.servesZone !== false);
  if (usable.length === 1) return usable[0];
  return options.length === 1 ? options[0] : null;
}

// ¿Pueden pasar todas las líneas del carrito a este punto?
export const canMoveAll = (lines, pointId) =>
  lines.every((line) => {
    const option = line.salePoints?.find((o) => o.pointId === pointId);
    return !!option && stockAt(option, line.size ?? null) >= 1;
  });
