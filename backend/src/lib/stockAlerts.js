// Poco stock en tiendas con puntos de venta: cada punto se mira por separado. Sin puntos, es el stock del producto.
import { LOW_STOCK_THRESHOLD } from "../constants/inventory.js";

const LIVE_POINT = { isActive: true, pausedByPlan: false };

// Productos con poco o nada en alguno de los sitios donde se venden.
export const lowSomewhereWhere = (threshold = LOW_STOCK_THRESHOLD) => ({
  OR: [
    { soldAtMain: true, unlimitedStock: false, stock: { lte: threshold } },
    { pointOffers: { some: { unlimitedStock: false, stock: { lte: threshold }, point: LIVE_POINT } } },
  ],
});

// Lo mismo, sin los agotados en todas partes (esos se cuentan como "agotado").
export const lowButSellingWhere = (threshold = LOW_STOCK_THRESHOLD) => ({
  AND: [
    lowSomewhereWhere(threshold),
    someStockWhere(),
  ],
});

// Agotado en todos los sitios donde se vende (el principal de un producto que no se vende allí queda en cero).
export const outEverywhereWhere = () => ({
  unlimitedStock: false,
  stock: { lte: 0 },
  pointOffers: { none: { OR: [{ unlimitedStock: true }, { stock: { gt: 0 } }] } },
});

// Queda algo en algún sitio.
export const someStockWhere = () => ({ OR: [{ unlimitedStock: true }, { stock: { gt: 0 } }, { pointOffers: { some: { OR: [{ unlimitedStock: true }, { stock: { gt: 0 } }] } } }] });

// "out": agotado en todas partes. "low": queda poco o nada en alguna. "unlimited": siempre disponible. "ok": el resto.
export function stockStateOf(places, threshold = LOW_STOCK_THRESHOLD) {
  if (places.length && places.every((p) => !p.unlimited && p.stock <= 0)) return "out";
  if (places.some((p) => !p.unlimited && p.stock <= threshold)) return "low";
  return places.some((p) => p.unlimited) ? "unlimited" : "ok";
}

// Para leer en una consulta lo que necesita placesOf.
export const PLACES_SELECT = {
  soldAtMain: true,
  stock: true,
  unlimitedStock: true,
  pointOffers: { select: { stock: true, unlimitedStock: true, point: { select: { name: true, isActive: true, pausedByPlan: true } } } },
};

// Los sitios donde se vende un producto, con sus existencias. `mainName` null = tienda sin puntos.
export function placesOf(product, mainName = null) {
  const places = product.soldAtMain === false ? [] : [{ name: mainName, stock: product.stock, unlimited: product.unlimitedStock }];
  for (const o of product.pointOffers ?? []) {
    if (o.point.isActive && !o.point.pausedByPlan) places.push({ name: o.point.name, stock: o.stock, unlimited: o.unlimitedStock });
  }
  return places;
}
