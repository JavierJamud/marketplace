import { prisma } from "./prisma.js";
import { money } from "./orderSummary.js";

// Cuenta de mesa. Cada plato tiene su moneda (Product.currency) y no hay tipo de cambio: los totales van separados por moneda.
// Las líneas nuevas guardan la suya; a las de antes se les pone la de su producto (o la de la tienda si se escribieron a mano).

export async function withItemCurrencies(orders, storeCurrency = "CUP") {
  const list = (orders ?? []).filter(Boolean);
  const missing = [...new Set(list.flatMap((o) => (o.items ?? []).filter((i) => !i.currency && i.productId).map((i) => i.productId)))];
  const products = missing.length ? await prisma.product.findMany({ where: { id: { in: missing } }, select: { id: true, currency: true } }) : [];
  const byId = new Map(products.map((p) => [p.id, p.currency]));
  return (orders ?? []).map((o) =>
    o && { ...o, items: (o.items ?? []).map((i) => (i.currency ? i : { ...i, currency: byId.get(i.productId) ?? storeCurrency ?? "CUP" })) }
  );
}

// "1.200 CUP + 25 USD". Con las líneas ya con su moneda (withItemCurrencies).
export function totalsLine(items) {
  const totals = new Map();
  for (const i of items ?? []) totals.set(i.currency ?? "CUP", (totals.get(i.currency ?? "CUP") ?? 0) + Number(i.price) * i.quantity);
  return totals.size ? [...totals].map(([currency, amount]) => money(amount, currency)).join(" + ") : money(0, "CUP");
}
