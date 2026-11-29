// Bloque 52: antes cada página tenía su propia copia idéntica de fmtCUP
// (20 definiciones locales) — con moneda por producto (CUP/USD/EUR) ahora
// hay que parametrizar el símbolo, así que se centraliza acá. Los usos que
// son sumas agregadas en varias monedas a la vez (ingresos del dashboard,
// totales de pedidos ya cerrados, etc.) siguen usando su propio fmtCUP local
// a propósito — no hay tipo de cambio en el sistema, mezclar montos de
// distinta moneda en una sola suma sería un número falso, no una conversión
// real. Este helper es para cuando el monto SÍ tiene una moneda propia clara
// (el precio de UN producto, un ítem de carrito/pedido).
import { resolveUnitPrice } from "./pricing.js";
import { currencyLabel } from "./catalog.js";

export function formatPrice(amount, currency = "CUP") {
  // El nombre corto que le dio el admin a la moneda (lib/catalog.js).
  const symbol = currencyLabel(currency);
  return `${Number(amount).toLocaleString("es-CU")} ${symbol}`;
}

// Total de una cuenta de mesa: sus líneas ya traen precio y moneda, y no hay tipo de cambio, así que cada moneda va aparte
// ("1.200 CUP + 25 USD").
export function formatAccountTotal(items, fallbackCurrency = "CUP") {
  const totals = new Map();
  for (const i of items ?? []) {
    const currency = i.currency ?? fallbackCurrency;
    totals.set(currency, (totals.get(currency) ?? 0) + Number(i.price) * i.quantity);
  }
  if (!totals.size) return formatPrice(0, fallbackCurrency);
  return [...totals].map(([currency, amount]) => formatPrice(amount, currency)).join(" + ");
}

// Agrupa una lista de { price, priceTiers, quantity, currency } por moneda y
// devuelve algo como "1,200 CUP + 25 USD" — usado en Cart.jsx/Checkout.jsx
// para no fabricar un total único cuando el carrito mezcla productos en más
// de una moneda (no hay forma honesta de sumarlos sin un tipo de cambio
// real). Bloque 55: cada línea resuelve su propio precio unitario según su
// cantidad (precios por mayoreo), no el precio de 1 sola unidad.
export function formatMixedTotal(items) {
  const byCurrency = {};
  for (const item of items) {
    const currency = item.currency ?? "CUP";
    const unitPrice = resolveUnitPrice(item.price, item.priceTiers, item.quantity);
    byCurrency[currency] = (byCurrency[currency] ?? 0) + unitPrice * item.quantity;
  }
  return Object.entries(byCurrency)
    .map(([currency, sum]) => formatPrice(sum, currency))
    .join(" + ");
}
