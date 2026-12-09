import { z } from "zod";
import { Prisma } from "@prisma/client";
import { prisma } from "../lib/prisma.js";
import { AppError } from "../utils/AppError.js";
import { resolveMyVendor } from "../utils/resolveVendor.js";
import { logActivity } from "../lib/activityLog.js";
import { findAgentByCode, findSalesAgentByCode } from "../lib/agentCode.js";
import { activeCodes } from "../lib/catalog.js";
import { assertOrderIdentity, createOrderSchema, placeOrder } from "./orders.controller.js";
import { ruleForAgent, syncOrderCommissions } from "../lib/agentWallet.js";
import { notifyAgentOfOrder } from "../lib/agentOrderNotices.js";
import { loadPicked, pickedMap, reservePicked } from "../lib/productUnits.js";
import { scanResult } from "./productUnits.controller.js";

// Fase 2 de agentes: pedidos que no llegan por el carrito (llamada, WhatsApp, venta en persona).
// - La tienda registra un pedido manual y se crea de una vez.
// - Un agente con permiso propone un pedido; la tienda lo aprueba (entonces se crea) o lo rechaza.
// - El cliente puede decir al comprar qué agente lo atendió (código); el agente ve ese pedido, sin poder cambiarlo.

const emptyToUndefined = (schema) => z.preprocess((v) => (v === "" || v === null ? undefined : v), schema.optional());

// Los mismos datos que el carrito, con el correo opcional (una llamada puede no tenerlo) y sin descuentos ni puntos.
export const manualOrderSchema = createOrderSchema
  .omit({ discountCode: true, loyaltyPoints: true, clientInfo: true, vendorId: true })
  .extend({
    customerEmail: emptyToUndefined(z.string().email("El correo no es válido.").max(254)),
    agentId: z.string().max(40).optional(),
    // Series escaneadas por producto ({ productId: [serie, ...] }): quedan reservadas en el pedido.
    serialPicks: z.record(z.string().max(40), z.array(z.string().max(120)).max(500)).optional(),
  });

const summaryOf = (data) => `${data.items.length} producto${data.items.length === 1 ? "" : "s"} · ${data.items.reduce((n, i) => n + i.quantity, 0)} unidad(es)`;

// --- Público: ¿esta tienda tiene agentes? y ¿este código existe? ----------------------------------------------------

export async function agentCodeStatus(req, res) {
  const vendorId = z.string().min(1).max(40).parse(req.query.vendorId);
  const [count, own] = await Promise.all([
    prisma.vendorStaff.count({ where: { vendorId, isActive: true, profileConfirmedAt: { not: null }, user: { isSuspended: false } } }),
    prisma.agentMembership.count({ where: { vendorId, status: "APPROVED" } }),
  ]);
  res.json({ enabled: count + own > 0 });
}

const checkSchema = z.object({ vendorId: z.string().min(1).max(40), code: z.string().max(30) });
// Solo dice el primer nombre del agente: el cliente confirma que escribió el código de quien lo atendió.
export async function checkAgentCode(req, res) {
  const { vendorId, code } = checkSchema.parse(req.body);
  const agent = (await findAgentByCode(vendorId, code)) ?? (await findSalesAgentByCode(vendorId, code));
  res.json(agent ? { valid: true, agentName: agent.name.trim().split(/\s+/)[0] } : { valid: false });
}

// Lo que el formulario de pedido manual necesita de la tienda: sus productos a la venta y las formas de pago que ofrece.
export async function manualCatalog(vendorId) {
  const [vendor, products, active] = await Promise.all([
    prisma.vendor.findUnique({ where: { id: vendorId }, select: { checkoutPaymentOptions: true } }),
    prisma.product.findMany({
      where: { vendorId, isActive: true, hiddenFromStore: false, overQuota: false },
      select: { id: true, name: true, price: true, currency: true, sizes: true, stock: true, unlimitedStock: true, serialTracking: true },
      orderBy: { name: "asc" },
      take: 500,
    }),
    activeCodes("CHECKOUT_PAYMENT"),
  ]);
  const offered = vendor?.checkoutPaymentOptions?.length ? vendor.checkoutPaymentOptions : active;
  return { products, paymentOptions: offered.filter((c) => active.includes(c)) };
}

// Un usuario de la tienda con permiso de pedidos directos (sin comisión): el pedido sale a su nombre, con su punto de venta.
async function directStaffOf(req) {
  if (req.user.role !== "VENDOR_STAFF") return null;
  return prisma.vendorStaff.findUnique({ where: { userId: req.user.id }, include: { user: { select: { fullName: true } } } });
}

export async function getManualCatalog(req, res) {
  const vendor = await resolveMyVendor(req.user.id);
  if (await directStaffOf(req)) return res.json({ ...(await manualCatalog(vendor.id)), agents: [] });
  const team = await prisma.vendorStaff.findMany({ where: { vendorId: vendor.id, isActive: true, profileConfirmedAt: { not: null } }, select: { id: true, agentCode: true, user: { select: { fullName: true } } }, orderBy: { createdAt: "asc" } });
  res.json({ ...(await manualCatalog(vendor.id)), agents: team.map((t) => ({ id: t.id, name: t.user.fullName, agentCode: t.agentCode })) });
}

export async function getAgentCatalog(req, res) {
  const staff = await myAgent(req);
  if (!staff.canCreateOrders) throw new AppError("La tienda no te dio permiso para crear pedidos.", 403);
  res.json(await manualCatalog(staff.vendorId));
}

// --- La tienda registra un pedido manual -------------------------------------------------------------------------------

export async function createManualOrder(req, res) {
  const vendor = await resolveMyVendor(req.user.id);
  const { agentId, serialPicks, ...data } = manualOrderSchema.parse(req.body);
  assertOrderIdentity(data, { self: "del cliente" });
  const me = await directStaffOf(req);
  if (me?.pointId && !data.pointId) data.pointId = me.pointId;
  const picked = pickedMap(serialPicks);
  await loadPicked(prisma, vendor.id, data.items, picked);
  let agentOverride = null;
  if (me) agentOverride = { id: me.id, code: me.agentCode, userId: me.userId, name: me.user.fullName };
  else if (agentId) {
    const staff = await prisma.vendorStaff.findFirst({ where: { id: agentId, vendorId: vendor.id }, select: { id: true, agentCode: true, userId: true, user: { select: { fullName: true } } } });
    if (!staff) throw new AppError("Ese usuario no es de tu equipo.", 400);
    agentOverride = { id: staff.id, code: staff.agentCode, userId: staff.userId, name: staff.user.fullName };
  }
  const order = await placeOrder({ ...data, vendorId: vendor.id }, { source: "MANUAL", createdByUserId: req.user.id, agentOverride });
  const serialWarning = await reserveAfterPlace(vendor.id, order, picked);
  logActivity({
    actorId: req.user.id, actorRole: me ? "VENDOR_STAFF" : "VENDOR", vendorId: vendor.id, action: "manual_order_created",
    description: `Registró el pedido manual ${order.code} de ${order.customerName}${agentOverride ? ` (atendió ${agentOverride.name})` : ""}`,
    meta: { orderId: order.id, code: order.code, agentId: agentOverride?.id ?? null },
  });
  res.status(201).json({ order, ...(serialWarning ? { serialWarning } : {}) });
}

// Reserva las series escaneadas en las líneas del pedido ya creado. Si alguna se ocupó en ese instante, el pedido queda y las
// unidades se asignan solas (las más antiguas) al confirmarlo; se avisa para que la tienda lo sepa.
async function reserveAfterPlace(vendorId, order, picked) {
  if (!picked.size) return null;
  try {
    await reservePicked(prisma, { vendorId, orderItems: order.items, picked });
    return null;
  } catch (err) {
    console.error("[series] no se pudieron reservar", order.code, err?.message ?? err);
    return "El pedido se creó, pero una serie escaneada ya no estaba libre. Al confirmarlo se asignarán otras disponibles.";
  }
}

// --- Asignar una venta a un usuario --------------------------------------------------------------------------------------------
// La tienda ata un pedido ya hecho a un usuario del equipo (por ejemplo una venta que el cliente hizo sin escribir su código). El
// usuario gana su porcentaje cuando el pedido se entrega. Solo mientras no se haya acreditado ninguna comisión de ese pedido.

// Pedidos recientes que todavía no tienen usuario, para elegir cuál asignar.
export async function listAssignableOrders(req, res) {
  const vendor = await resolveMyVendor(req.user.id);
  const orders = await prisma.order.findMany({
    where: { vendorId: vendor.id, agentId: null, status: { not: "CANCELLED" }, tableNumber: null, createdAt: { gt: new Date(Date.now() - 90 * 24 * 60 * 60 * 1000) } },
    orderBy: { createdAt: "desc" },
    take: 60,
    select: { id: true, code: true, status: true, createdAt: true, customerName: true, total: true, items: { select: { name: true, quantity: true, currency: true } } },
  });
  res.json({
    orders: orders.map((o) => ({
      id: o.id, code: o.code, status: o.status, createdAt: o.createdAt, customerName: o.customerName, total: Number(o.total),
      currency: o.items.find((i) => i.currency)?.currency ?? vendor.currency,
      items: o.items.slice(0, 3).map((i) => `${i.quantity} × ${i.name}`).join(", ") + (o.items.length > 3 ? ` y ${o.items.length - 3} más` : ""),
    })),
  });
}

const assignSchema = z.object({ agentId: z.string().min(1).max(40).nullable() });

export async function assignOrderToAgent(req, res) {
  const vendor = await resolveMyVendor(req.user.id);
  const { agentId } = assignSchema.parse(req.body);
  const order = await prisma.order.findFirst({ where: { id: req.params.id, vendorId: vendor.id }, include: { items: { include: { product: true } } } });
  if (!order) throw new AppError("Pedido no encontrado.", 404);
  if (order.status === "CANCELLED") throw new AppError("Ese pedido está anulado: no se puede asignar.", 409);
  // Con una comisión ya acreditada (o devuelta) el pedido queda como está: cambiarlo movería dinero de la billetera.
  if (await prisma.staffWalletEntry.count({ where: { orderId: order.id } })) {
    throw new AppError("De este pedido ya se acreditó una comisión: no se puede cambiar su usuario. Si hay un error, haz un ajuste en su billetera.", 409);
  }
  let staff = null;
  if (agentId) {
    staff = await prisma.vendorStaff.findFirst({ where: { id: agentId, vendorId: vendor.id, isActive: true }, include: { user: { select: { fullName: true } } } });
    if (!staff) throw new AppError("Ese usuario no está activo en tu equipo.", 400);
    if (!staff.agentCode) throw new AppError("Ese usuario todavía no tiene código de agente.", 400);
  }
  await prisma.$transaction([
    prisma.order.update({ where: { id: order.id }, data: { agentId: staff?.id ?? null, agentCode: staff?.agentCode ?? null, agentName: staff?.user.fullName ?? null } }),
    ...order.items.map((i) => prisma.orderItem.update({ where: { id: i.id }, data: { commissionRule: (staff ? ruleForAgent(staff.commissionPercent, i.product ?? {}) : null) ?? Prisma.DbNull } })),
  ]);
  logActivity({
    actorId: req.user.id, actorRole: "VENDOR", vendorId: vendor.id, action: "order_assigned_to_agent",
    description: staff ? `Asignó el pedido ${order.code} a ${staff.user.fullName}` : `Quitó el usuario del pedido ${order.code}`,
    meta: { orderId: order.id, agentId: staff?.id ?? null },
  });
  // Ya entregado: la comisión se acredita ahora. Si no, se le avisa al usuario como a cualquier pedido con su código.
  if (staff && order.status === "DELIVERED") await syncOrderCommissions(order.id);
  else if (staff) void notifyAgentOfOrder(order.id);
  res.json({ ok: true, agentName: staff?.user.fullName ?? null });
}

// --- Propuestas de pedido de un agente ---------------------------------------------------------------------------------

async function myAgent(req) {
  const staff = await prisma.vendorStaff.findUnique({
    where: { userId: req.user.id },
    include: { user: { select: { fullName: true } }, vendor: { select: { id: true, companyName: true } } },
  });
  if (!staff || !staff.isActive) throw new AppError("No se encontró tu perfil de usuario.", 404);
  if (!staff.profileConfirmedAt) throw new AppError("Antes de empezar, tómate una foto y confirma tus datos.", 403, { staffState: "PROFILE_PENDING" });
  return staff;
}

const itemsLabel = (items) => items.map((i) => `${i.quantity} × ${i.name}`).join(", ");

// Lo que ve el agente: su código, sus pedidos (solo lectura) y sus propuestas. Del cliente solo el nombre, no el teléfono ni la dirección.
export async function getMyAgentPanel(req, res) {
  const staff = await myAgent(req);
  const [orders, drafts] = await Promise.all([
    prisma.order.findMany({
      where: { agentId: staff.id },
      orderBy: { createdAt: "desc" },
      take: 100,
      select: { id: true, code: true, status: true, source: true, createdAt: true, customerName: true, total: true, items: { select: { name: true, quantity: true, price: true, currency: true } } },
    }),
    prisma.agentOrderDraft.findMany({ where: { vendorStaffId: staff.id }, orderBy: { createdAt: "desc" }, take: 50 }),
  ]);
  const sold = orders.filter((o) => o.status === "DELIVERED").length;
  res.json({
    agentCode: staff.agentCode,
    canCreateOrders: staff.canCreateOrders,
    vendorName: staff.vendor.companyName,
    counts: { total: orders.length, open: orders.filter((o) => ["NEW", "PREPARING", "READY"].includes(o.status)).length, delivered: sold, cancelled: orders.filter((o) => o.status === "CANCELLED").length },
    orders: orders.map((o) => ({ id: o.id, code: o.code, status: o.status, source: o.source, createdAt: o.createdAt, customerName: o.customerName, total: o.total, currencies: [...new Set(o.items.map((i) => i.currency))], items: itemsLabel(o.items) })),
    drafts: drafts.map((d) => ({ id: d.id, status: d.status, customerName: d.customerName, summary: d.summary, rejectReason: d.rejectReason, orderCode: d.orderCode, createdAt: d.createdAt, resolvedAt: d.resolvedAt })),
  });
}

export async function createAgentDraft(req, res) {
  const staff = await myAgent(req);
  if (!staff.canCreateOrders) throw new AppError("La tienda no te dio permiso para crear pedidos.", 403);
  const { agentId: _ignored, serialPicks, ...data } = manualOrderSchema.parse(req.body);
  assertOrderIdentity(data, { self: "del cliente" });
  const picked = pickedMap(serialPicks);
  await loadPicked(prisma, staff.vendorId, data.items, picked);
  // El agente solo puede ofrecer productos de su tienda (el resto de las reglas se comprueban al aprobar).
  const productIds = [...new Set(data.items.map((i) => i.productId))];
  const found = await prisma.product.count({ where: { id: { in: productIds }, vendorId: staff.vendorId, isActive: true } });
  if (found !== productIds.length) throw new AppError("Uno o más productos no están disponibles en tu tienda.", 400);
  const pending = await prisma.agentOrderDraft.count({ where: { vendorStaffId: staff.id, status: "PENDING" } });
  if (pending >= 20) throw new AppError("Tienes muchos pedidos esperando aprobación. Espera a que la tienda responda.", 429);
  const draft = await prisma.agentOrderDraft.create({
    data: { vendorId: staff.vendorId, vendorStaffId: staff.id, payload: { ...data, ...(picked.size ? { serialPicks: Object.fromEntries(picked) } : {}) }, customerName: data.customerName, summary: summaryOf(data) },
  });
  await prisma.vendorNotification
    .create({ data: { vendorId: staff.vendorId, type: "AGENT_ORDER_PENDING", title: "Un agente propone un pedido", body: `${staff.user.fullName}: pedido de ${data.customerName} (${summaryOf(data)}). Apruébalo para crearlo.`.slice(0, 500), refCode: draft.id } })
    .catch(() => {});
  logActivity({ actorId: req.user.id, actorRole: "VENDOR_STAFF", vendorId: staff.vendorId, action: "agent_order_proposed", description: `${staff.user.fullName} propuso un pedido de ${data.customerName} (${summaryOf(data)})`, meta: { draftId: draft.id } });
  res.status(201).json({ draft: { id: draft.id, status: draft.status, customerName: draft.customerName, summary: draft.summary, createdAt: draft.createdAt } });
}

// El agente escanea: ve qué es el código (unidad o producto) y si está disponible, sin ver la lista de series de la tienda.
export async function agentScan(req, res) {
  const staff = await myAgent(req);
  if (!staff.canCreateOrders) throw new AppError("La tienda no te dio permiso para crear pedidos.", 403);
  const code = z.string().trim().min(1).max(100).parse(req.query.code);
  res.json(await scanResult(staff.vendorId, code));
}

export async function cancelAgentDraft(req, res) {
  const staff = await myAgent(req);
  const draft = await prisma.agentOrderDraft.findFirst({ where: { id: req.params.draftId, vendorStaffId: staff.id } });
  if (!draft) throw new AppError("Pedido no encontrado.", 404);
  const claimed = await prisma.agentOrderDraft.updateMany({ where: { id: draft.id, status: "PENDING" }, data: { status: "CANCELLED", resolvedAt: new Date() } });
  if (!claimed.count) throw new AppError("Ese pedido ya fue respondido por la tienda.", 409);
  logActivity({ actorId: req.user.id, actorRole: "VENDOR_STAFF", vendorId: staff.vendorId, action: "agent_order_cancelled", description: `${staff.user.fullName} retiró su propuesta de pedido de ${draft.customerName}`, meta: { draftId: draft.id } });
  res.json({ ok: true });
}

// --- La tienda responde ------------------------------------------------------------------------------------------------

export async function listAgentDrafts(req, res) {
  const vendor = await resolveMyVendor(req.user.id);
  const rows = await prisma.agentOrderDraft.findMany({
    where: { vendorId: vendor.id },
    orderBy: { createdAt: "desc" },
    take: 60,
    include: { vendorStaff: { select: { agentCode: true, user: { select: { fullName: true } } } } },
  });
  const productNames = new Map();
  const ids = [...new Set(rows.flatMap((r) => (r.payload?.items ?? []).map((i) => i.productId)))];
  if (ids.length) for (const p of await prisma.product.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } })) productNames.set(p.id, p.name);
  const present = (r) => ({
    id: r.id, status: r.status, createdAt: r.createdAt, resolvedAt: r.resolvedAt, rejectReason: r.rejectReason, orderCode: r.orderCode,
    agentName: r.vendorStaff.user.fullName, agentCode: r.vendorStaff.agentCode,
    customerName: r.customerName, customerPhone: r.payload?.customerPhone ?? null, address: r.payload?.shippingAddress ?? null,
    items: (r.payload?.items ?? []).map((i) => ({ name: productNames.get(i.productId) ?? "Producto", quantity: i.quantity, size: i.size ?? null })),
  });
  res.json({ drafts: rows.map(present), pending: rows.filter((r) => r.status === "PENDING").length });
}

export async function approveAgentDraft(req, res) {
  const vendor = await resolveMyVendor(req.user.id);
  const draft = await prisma.agentOrderDraft.findFirst({ where: { id: req.params.draftId, vendorId: vendor.id }, include: { vendorStaff: { include: { user: { select: { fullName: true } } } } } });
  if (!draft) throw new AppError("Pedido no encontrado.", 404);
  if (draft.status !== "PENDING") throw new AppError("Ese pedido ya fue respondido.", 409);
  const staff = draft.vendorStaff;
  const agentOverride = { id: staff.id, code: staff.agentCode, userId: staff.userId, name: staff.user.fullName };
  // Se reclama antes de crear para que dos clics no hagan dos pedidos; si crear falla, se vuelve a dejar pendiente.
  const claimed = await prisma.agentOrderDraft.updateMany({ where: { id: draft.id, status: "PENDING" }, data: { status: "APPROVED", resolvedById: req.user.id, resolvedAt: new Date() } });
  if (!claimed.count) throw new AppError("Ese pedido ya fue respondido.", 409);
  let order;
  try {
    const { serialPicks, ...payload } = draft.payload;
    order = await placeOrder({ ...payload, vendorId: vendor.id }, { source: "AGENT", createdByUserId: staff.userId, agentOverride });
    await reserveAfterPlace(vendor.id, order, pickedMap(serialPicks));
  } catch (err) {
    await prisma.agentOrderDraft.update({ where: { id: draft.id }, data: { status: "PENDING", resolvedById: null, resolvedAt: null } });
    throw err;
  }
  await prisma.agentOrderDraft.update({ where: { id: draft.id }, data: { orderCode: order.code } });
  await prisma.vendorNotification.updateMany({ where: { vendorId: vendor.id, type: "AGENT_ORDER_PENDING", refCode: draft.id, resolvedAt: null }, data: { resolvedAt: new Date() } }).catch(() => {});
  logActivity({ actorId: req.user.id, actorRole: "VENDOR", vendorId: vendor.id, action: "agent_order_approved", description: `Aprobó el pedido ${order.code} de ${draft.customerName} propuesto por ${staff.user.fullName}`, meta: { draftId: draft.id, orderId: order.id } });
  res.json({ order: { id: order.id, code: order.code } });
}

const rejectSchema = z.object({ reason: z.string().trim().min(3, "Escribe el motivo.").max(300) });
export async function rejectAgentDraft(req, res) {
  const vendor = await resolveMyVendor(req.user.id);
  const { reason } = rejectSchema.parse(req.body);
  const draft = await prisma.agentOrderDraft.findFirst({ where: { id: req.params.draftId, vendorId: vendor.id }, include: { vendorStaff: { include: { user: { select: { fullName: true } } } } } });
  if (!draft) throw new AppError("Pedido no encontrado.", 404);
  const claimed = await prisma.agentOrderDraft.updateMany({ where: { id: draft.id, status: "PENDING" }, data: { status: "REJECTED", rejectReason: reason, resolvedById: req.user.id, resolvedAt: new Date() } });
  if (!claimed.count) throw new AppError("Ese pedido ya fue respondido.", 409);
  await prisma.vendorNotification.updateMany({ where: { vendorId: vendor.id, type: "AGENT_ORDER_PENDING", refCode: draft.id, resolvedAt: null }, data: { resolvedAt: new Date() } }).catch(() => {});
  logActivity({ actorId: req.user.id, actorRole: "VENDOR", vendorId: vendor.id, action: "agent_order_rejected", description: `Rechazó el pedido de ${draft.customerName} propuesto por ${draft.vendorStaff.user.fullName}: ${reason}`, meta: { draftId: draft.id } });
  res.json({ ok: true });
}
