// Cuentas de una factura: productos, descuentos y cargos extra, por moneda (no hay tipo de cambio en el sistema).
// Orden: subtotal de productos, menos descuentos, y sobre eso los cargos. Un porcentaje se aplica en cada moneda; un monto
// fijo, solo en la suya.
// Copia exacta en backend/src/lib/invoiceMath.js y frontend/src/lib/invoiceMath.js: si cambias una, cambia la otra.

export const round2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
export const lineAmount = (item) => round2((Number(item.quantity) || 0) * (Number(item.price) || 0));

export function computeInvoice(items, adjustments = []) {
  const subtotals = new Map();
  for (const item of items) subtotals.set(item.currency, round2((subtotals.get(item.currency) ?? 0) + lineAmount(item)));

  const errors = [];
  const list = adjustments.filter((a) => Number(a.value) > 0);
  for (const a of list) {
    if (a.mode !== "FIXED" || subtotals.has(a.currency)) continue;
    // Un cargo fijo puede ir en otra moneda (por ejemplo, el envío); un descuento fijo necesita productos en la suya.
    if (a.kind === "CHARGE") subtotals.set(a.currency, 0);
    else errors.push(`El descuento "${a.label}" está en ${a.currency} y no hay productos en esa moneda.`);
  }

  const amountOf = (a, base, currency) => (a.mode === "PERCENT" ? round2((base * Number(a.value)) / 100) : a.currency === currency ? round2(a.value) : 0);

  const totals = [...subtotals].map(([currency, subtotal]) => {
    const lines = [];
    const apply = (kind, base) => {
      let sum = 0;
      for (const a of list.filter((x) => x.kind === kind)) {
        const amount = amountOf(a, base, currency);
        if (!amount) continue;
        lines.push({ kind, label: a.label, amount, percent: a.mode === "PERCENT" ? Number(a.value) : null });
        sum = round2(sum + amount);
      }
      return sum;
    };
    const discount = apply("DISCOUNT", subtotal);
    if (discount > subtotal) errors.push(`Los descuentos en ${currency} pasan del subtotal.`);
    const base = Math.max(0, round2(subtotal - discount));
    const charges = apply("CHARGE", base);
    return { currency, subtotal, discount, charges, total: round2(base + charges), lines };
  });

  return { totals, errors };
}
