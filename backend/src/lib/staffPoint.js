// Personal asignado a un punto de venta: ve y toca solo la caja, los pedidos y las existencias de su punto. El dueño, el
// admin y el personal sin punto no tienen límite. La restricción se aplica aquí, en el servidor; el panel solo la refleja.
import { prisma } from "./prisma.js";
import { AppError } from "../utils/AppError.js";

// null = sin límite. `usable` false = su punto está apagado o fuera del plan.
export async function staffPointOf(userId) {
  const staff = await prisma.vendorStaff.findUnique({
    where: { userId },
    select: { vendorId: true, point: { select: { id: true, name: true, isMain: true, isActive: true, pausedByPlan: true } } },
  });
  const point = staff?.point;
  if (!point) return null;
  return { id: point.id, vendorId: staff.vendorId, name: point.name, isMain: point.isMain, usable: point.isMain || (point.isActive && !point.pausedByPlan) };
}

export const staffPointOfRequest = (req) => (req.user?.role === "VENDOR_STAFF" ? staffPointOf(req.user.id) : null);

// Los pedidos sin punto (de antes, o de mesa) son del principal.
export const orderWhereAtPoint = (point) => (point.isMain ? { OR: [{ pointId: null }, { pointId: point.id }] } : { pointId: point.id });
export const orderIsAtPoint = (order, point) => (point.isMain ? !order.pointId || order.pointId === point.id : order.pointId === point.id);

// Personal que solo ve los pedidos que llevan SU código de agente. Devuelve su id de VendorStaff, o null si no tiene esa
// restricción (dueño, admin y el resto del equipo). Nada de lo demás de la tienda se le muestra: ni lista, ni facturas, ni búsqueda.
export async function ownOrdersAgentId(user) {
  if (user?.role !== "VENDOR_STAFF") return null;
  const staff = await prisma.vendorStaff.findUnique({ where: { userId: user.id }, select: { id: true, ordersOnlyOwn: true, staffType: true } });
  // Todo agente de ventas ve solo los pedidos con su código, también los viejos.
  return staff && (staff.ordersOnlyOwn || staff.staffType === "SALES_AGENT") ? staff.id : null;
}

// Rutas /orders/:id: un pedido de otro punto, o de otro agente, se responde como si no existiera.
export async function scopeStaffOrder(req, _res, next) {
  const ownAgentId = await ownOrdersAgentId(req.user);
  if (ownAgentId) {
    const own = await prisma.order.findUnique({ where: { id: req.params.id }, select: { agentId: true } });
    if (own?.agentId !== ownAgentId) throw new AppError("Pedido no encontrado.", 404);
  }
  const point = await staffPointOfRequest(req);
  if (!point) return next();
  const order = await prisma.order.findUnique({ where: { id: req.params.id }, select: { pointId: true, vendorId: true } });
  if (order && order.vendorId === point.vendorId && !orderIsAtPoint(order, point)) throw new AppError("Pedido no encontrado.", 404);
  next();
}

// Rutas de la caja: se fuerza su punto (aunque la petición diga otro) y no se tocan ventas de otro.
export async function scopeStaffRegister(req, _res, next) {
  const point = await staffPointOfRequest(req);
  if (!point) return next();
  if (!point.usable) throw new AppError(`Tu punto de venta, ${point.name}, está en pausa. Avisa al dueño de la tienda.`, 409);
  req.staffPoint = point;
  const saleId = req.params.id && req.params.id !== "new" ? req.params.id : req.body?.saleId;
  if (saleId) {
    const sale = await prisma.posSale.findUnique({ where: { id: String(saleId) }, select: { pointId: true, vendorId: true } });
    if (sale && sale.vendorId === point.vendorId && sale.pointId !== (point.isMain ? null : point.id)) throw new AppError("Venta no encontrada.", 404);
  }
  req.query.punto = point.id;
  if (req.method !== "GET") req.body = { ...(req.body ?? {}), punto: point.id };
  next();
}

// Las existencias que puede cambiar: las de su punto.
export async function assertStaffMayEditPoint(req, pointId) {
  const point = await staffPointOfRequest(req);
  if (point && point.id !== pointId) throw new AppError(`Solo puedes cambiar las existencias de ${point.name}.`, 403);
}
