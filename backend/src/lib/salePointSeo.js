// Cómo se presenta a Google y en las vistas previas un producto de una tienda con puntos de venta: el precio del punto que se
// muestra, si hay en alguno, en cuáles se vende y, si los precios cambian en la misma moneda, el rango.
import { presentProducts } from "./salePointPublic.js";

// `product` necesita id, vendorId, soldAtMain, price, oldPrice, currency, stock, unlimitedStock y sizeStock.
export async function seoProduct(product) {
  const [shown] = await presentProducts([product]);
  if (!shown.salePoints) return { ...shown, places: [], inStock: null, priceRange: null };
  const open = shown.salePoints;
  const prices = open.filter((o) => o.currency === shown.currency).map((o) => Number(o.price));
  const low = Math.min(...prices);
  const high = Math.max(...prices);
  return {
    ...shown,
    places: open.map((o) => o.name),
    inStock: open.some((o) => o.inStock),
    priceRange: high > low ? { low, high, count: prices.length } : null,
  };
}
