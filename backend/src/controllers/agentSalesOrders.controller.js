import { z } from "zod";
import { prisma } from "../lib/prisma.js";
import { AppError } from "../utils/AppError.js";
import { logActivity } from "../lib/activityLog.js";
import { assertOrderIdentity, placeOrder, confirmOrderSale, updateOrderStatus } from "./orders.controller.js";
import { manualOrderSchema, manualCatalog } from "./agentOrders.controller.js";

// Pedidos del agente de ventas con cuenta propia, solo si la tienda se lo permitió (AgentMembership.canCreateOrders / canManageOrders;
// el dueño los cambia cuando quiera). Crear: el pedido entra a la tienda ya atado a su código. Recibir: ve los pedidos que llegan con su
// código (sin total ni datos del cliente) y, con permiso, los aprueba (descuenta existencias igual que la tienda) o los rechaza.

async function load(req, { need } = {}) {
  const agent = await prisma.salesAgent.findUnique({ where: { userId: req.user.id }, include: { user: { select: { fullName: true } } } });
  if (!agent) throw new AppError("No tienes un perfil de agente de ventas.", 404);
  const m = await prisma.agentMembership.findFirst({
    where: { id: req.params.id, agentId: agent.id, status: "APPROVED" },
    include: { vendor: { select: { id: true, userId: true, companyName: true, isBlocked: true, status: true } } },
  });
  if (!m) throw new AppError("No trabajas con esa tienda.", 404);
  if (m.vendor.isBlocked || m.vendor.status !== "ACTIVE") throw new AppError("Esa tienda no está disponible ahora.", 409);
  if (need === "create" && !m.canCreateOrders) throw new AppError("Esta tienda no te permite crear pedidos.", 403, { reason: "NOT_ALLOWED" });
  if (need === "manage" && !m.canManageOrders) throw new AppError("Esta tienda no te permite aprobar pedidos.", 403, { reason: "NOT_ALLOWED" });
  return { agent, m };
}

const salesAgentOf = (agent, m) => ({
  membershipId: m.id, agentId: agent.id, code: agent.code, userId: agent.userId, name: agent.user.fullName,
  rule: { type: m.commissionType, value: Number(m.commissionValue), currency: m.commissionCurrency ?? null },
});

// Productos y formas de pago para armar el pedido. Con existencias reales y sin series (el agente no escanea).
export async function orderCatalog(req, res) {
  const { m } = await load(req, { need: "create" });
  const cat = await manualCatalog(m.vendor.id);
  res.json({ ...cat, products: cat.products.map((p) => ({ ...p, serialTracking: false })), agents: [] });
}

export async function createOrder(req, res) {
  const { agent, m } = await load(req, { need: "create" });
  if (!m.commissionType || m.commissionValue == null) throw new AppError("Tu acuerdo con la tienda no tiene comisión definida.", 409);
  const { agentId: _a, serialPicks: _s, ...data } = manualOrderSchema.parse(req.body);
  assertOrderIdentity(data, { self: "del cliente" });
  const order = await placeOrder({ ...data, vendorId: m.vendor.id }, { source: "MANUAL", createdByUserId: req.user.id, salesAgentOverride: salesAgentOf(agent, m) });
  // El pedido lo crea otra persona: la tienda recibe el aviso de pedido nuevo como cualquier otro.
  await prisma.vendorNotification.create({ data: { vendorId: m.vendor.id, type: "NEW_ORDER", title: "Pedido nuevo de un agente", body: `${agent.user.fullName} creó el pedido ${order.code} con su código.`, refCode: order.code } }).catch(() => {});
  logActivity({ actorId: req.user.id, actorRole: "SALES_AGENT", vendorId: m.vendor.id, action: "agent_order_created", description: `${agent.user.fullName} creó el pedido ${order.code}`, meta: { orderId: order.id, membershipId: m.id } });
  res.status(201).json({ order: { code: order.code, status: order.status } });
}

// Pedidos hechos con su código en esta tienda: código, estado y productos. Nunca el total ni los datos del cliente.
export async function listOrders(req, res) {
  const { m } = await load(req);
  const rows = await prisma.order.findMany({
    where: { salesAgentMembershipId: m.id }, orderBy: { createdAt: "desc" }, take: 60,
    select: { id: true, code: true, status: true, createdAt: true, items: { select: { name: true, quantity: true } } },
  });
  res.json({ canCreate: m.canCreateOrders, canManage: m.canManageOrders, orders: rows.map((o) => ({ id: o.id, code: o.code, status: o.status, createdAt: o.createdAt, items: o.items })) });
}

// Con los datos de la tienda, igual que si el dueño lo hiciera desde su panel (mismas reglas de existencias y avisos al cliente).
async function asStore(m, fn, params, body = {}) {
  const fakeReq = { user: { id: m.vendor.userId, role: "VENDOR" }, params, body, query: {}, headers: {}, ip: null };
  const out = {};
  const fakeRes = { status() { return this; }, json(b) { out.body = b; return this; } };
  await fn(fakeReq, fakeRes);
  return out.body;
}

async function ownOrder(m, orderId) {
  const order = await prisma.order.findFirst({ where: { id: orderId, salesAgentMembershipId: m.id }, select: { id: true, code: true, status: true } });
  if (!order) throw new AppError("Pedido no encontrado.", 404);
  if (order.status !== "NEW") throw new AppError("Ese pedido ya no está pendiente.", 409);
  return order;
}

export async function approveOrder(req, res) {
  const { agent, m } = await load(req, { need: "manage" });
  const order = await ownOrder(m, req.params.orderId);
  await asStore(m, confirmOrderSale, { id: order.id });
  logActivity({ actorId: req.user.id, actorRole: "SALES_AGENT", vendorId: m.vendor.id, action: "agent_order_approved", description: `${agent.user.fullName} aprobó el pedido ${order.code}`, meta: { orderId: order.id } });
  res.json({ ok: true });
}

const rejectSchema = z.object({ reason: z.string().trim().min(3, "Escribe el motivo.").max(200) });
export async function rejectOrder(req, res) {
  const { agent, m } = await load(req, { need: "manage" });
  const { reason } = rejectSchema.parse(req.body);
  const order = await ownOrder(m, req.params.orderId);
  await asStore(m, updateOrderStatus, { id: order.id }, { status: "CANCELLED", reason });
  logActivity({ actorId: req.user.id, actorRole: "SALES_AGENT", vendorId: m.vendor.id, action: "agent_order_rejected", description: `${agent.user.fullName} rechazó el pedido ${order.code}: ${reason}`, meta: { orderId: order.id } });
  res.json({ ok: true });
}

// La tienda cambia en cualquier momento lo que puede hacer este agente.
const permSchema = z.object({ canCreateOrders: z.boolean(), canManageOrders: z.boolean() });
export async function setPermissions(req, res) {
  const vendor = await prisma.vendor.findUnique({ where: { userId: req.user.id }, select: { id: true } });
  if (!vendor) throw new AppError("No tienes una tienda registrada.", 404);
  const data = permSchema.parse(req.body);
  const m = await prisma.agentMembership.findFirst({ where: { id: req.params.id, vendorId: vendor.id, status: { in: ["APPROVED", "PAUSED"] } }, include: { agent: { select: { user: { select: { fullName: true } } } } } });
  if (!m) throw new AppError("Agente no encontrado.", 404);
  await prisma.agentMembership.update({ where: { id: m.id }, data });
  logActivity({ actorId: req.user.id, actorRole: "VENDOR", vendorId: vendor.id, action: "agent_permissions_changed", description: `Cambió lo que puede hacer el agente ${m.agent.user.fullName}: crear pedidos ${data.canCreateOrders ? "sí" : "no"}, aprobar pedidos ${data.canManageOrders ? "sí" : "no"}`, meta: { membershipId: m.id } });
  res.json(data);
}
