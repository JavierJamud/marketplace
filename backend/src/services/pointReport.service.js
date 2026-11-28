// Cuánto vende cada punto de venta en los últimos días y qué le queda. Solo datos reales de pedidos, caja y mesas.
import { prisma } from "../lib/prisma.js";
import { orderCurrency } from "../lib/orderSummary.js";
import { placesOf, PLACES_SELECT } from "../lib/stockAlerts.js";
import { LOW_STOCK_THRESHOLD } from "../constants/inventory.js";

export const REPORT_DAYS = [7, 30, 90];
const round2 = (n) => Math.round(n * 100) / 100;

export async function pointReport(vendor, days = 30, staffPoint = null) {
  const period = REPORT_DAYS.includes(Number(days)) ? Number(days) : 30;
  const points = await prisma.salePoint.findMany({
    where: { vendorId: vendor.id },
    select: { id: true, name: true, isMain: true },
    orderBy: [{ isMain: "desc" }, { sortOrder: "asc" }, { createdAt: "asc" }],
  });
  if (points.length < 2) return { days: period, points: [] };
  const main = points.find((p) => p.isMain);
  const since = new Date(Date.now() - period * 24 * 60 * 60 * 1000);
  const [orders, tables, products] = await Promise.all([
    prisma.order.findMany({
      where: { vendorId: vendor.id, createdAt: { gte: since }, status: { not: "CANCELLED" } },
      select: { pointId: true, pointName: true, status: true, total: true, items: { select: { name: true, quantity: true, currency: true } } },
    }),
    prisma.tableOrder.findMany({ where: { table: { vendorId: vendor.id }, createdAt: { gte: since }, cancelledAt: null, kitchenStatus: { not: "RECEIVED" } }, select: { total: true, items: true } }),
    prisma.product.findMany({ where: { vendorId: vendor.id, isActive: true }, select: PLACES_SELECT }),
  ]);

  const blank = (p) => ({ pointId: p.id, name: p.name, orders: 0, pending: 0, units: 0, money: new Map(), sold: new Map(), stockUnits: 0, low: 0 });
  const rows = new Map(points.map((p) => [p.id, blank(p)]));
  // Ventas de un punto que ya se borró: se muestran aparte para que la suma cuadre sin atribuirlas a otro.
  const gone = blank({ id: "borrados", name: "Puntos que ya no existen" });
  const rowFor = (o) => rows.get(o.pointId) ?? (o.pointName && o.pointName !== main.name ? gone : rows.get(main.id));
  const addSale = (row, currency, amount, items) => {
    row.orders++;
    row.money.set(currency, (row.money.get(currency) ?? 0) + Number(amount ?? 0));
    for (const i of items) {
      row.units += Number(i.quantity) || 0;
      row.sold.set(i.name, (row.sold.get(i.name) ?? 0) + (Number(i.quantity) || 0));
    }
  };
  for (const o of orders) {
    if (o.status === "NEW") rowFor(o).pending++;
    else addSale(rowFor(o), orderCurrency(o), o.total, o.items);
  }
  for (const t of tables) addSale(rows.get(main.id), vendor.currency ?? "CUP", t.total, Array.isArray(t.items) ? t.items : []);
  for (const product of products) {
    // placesOf da nombres: el principal va con su nombre y los demás con el suyo.
    for (const place of placesOf(product, main.name)) {
      const row = [...rows.values()].find((r) => r.name === place.name);
      if (!row || place.unlimited) continue;
      row.stockUnits += place.stock;
      if (place.stock <= LOW_STOCK_THRESHOLD) row.low++;
    }
  }
  const list = [...rows.values(), ...(gone.orders || gone.pending ? [gone] : [])].filter((r) => !staffPoint || r.pointId === staffPoint.id);
  return {
    days: period,
    points: list.map(({ money, sold, ...r }) => ({
      ...r,
      sales: [...money].map(([currency, amount]) => ({ currency, amount: round2(amount) })),
      top: [...sold].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([name, units]) => ({ name, units })),
    })),
  };
}
