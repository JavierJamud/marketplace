import { z } from "zod";
import { prisma } from "../lib/prisma.js";
import { AppError } from "../utils/AppError.js";
import { logActivity } from "../lib/activityLog.js";
import { payoutWindow, moneyText, round2 } from "../lib/agentWallet.js";
import { addLedgerEntries, assertLedgerIntact, ledgerBalances, lockMembership, commissionOrders, ordersCoveredByPayout } from "../lib/agentLedger.js";
import { sendAgentPayoutRequestEmail, sendAgentPayoutResolvedEmail } from "../lib/email.js";
import { termsText } from "./agentMemberships.controller.js";

// Saldo de cada agente CON CADA TIENDA y sus pedidos de pago. No hay un saldo único: lo que el agente gana con una tienda lo cobra a
// esa tienda (en su moneda, con su método), los sábados, completo o en parte. La tienda paga o rechaza; el agente solo pide.

const MAX_OPEN_PER_CURRENCY = 1;

async function myAgent(userId) {
  const agent = await prisma.salesAgent.findUnique({ where: { userId }, include: { user: { select: { fullName: true, email: true, phone: true } } } });
  if (!agent) throw new AppError("No tienes un perfil de agente de ventas.", 404);
  return agent;
}

async function myMembership(agent, id) {
  const m = await prisma.agentMembership.findFirst({ where: { id, agentId: agent.id }, include: { vendor: { select: { id: true, companyName: true, whatsapp: true } } } });
  if (!m) throw new AppError("No encontrada.", 404);
  return m;
}

const presentRequest = (r) => ({ id: r.id, currency: r.currency, amount: Number(r.amount), status: r.status, note: r.note, createdAt: r.createdAt, resolvedAt: r.resolvedAt });

function presentEntry(e) {
  return {
    id: e.id, kind: e.kind, currency: e.currency, amount: Number(e.amount), createdAt: e.createdAt, orderCode: e.orderCode, note: e.note,
    availableAt: e.kind === "COMMISSION" ? e.availableAt : null,
    processing: e.kind === "COMMISSION" && !!e.availableAt && e.availableAt > new Date(),
  };
}

// Un pedido por fila con su estado de pago (se actualiza solo cuando la tienda paga) y lo que ganó por cada producto.
const presentOrders = (rows) => rows.slice(0, 100).map((r) => ({
  orderCode: r.orderCode, createdAt: r.createdAt, currency: r.currency, amount: r.amount, paidAmount: r.paidAmount, status: r.status,
  availableAt: r.status === "PROCESSING" ? r.availableAt : null, lines: r.lines ?? [],
}));

// --- El agente ---------------------------------------------------------------------------------------------------------

// Una tarjeta por tienda: lo que lleva ganado, lo que puede pedir hoy y lo que está en proceso, en las monedas de esa tienda.
export async function getMyEarnings(req, res) {
  const agent = await myAgent(req.user.id);
  const rows = await prisma.agentMembership.findMany({
    where: { agentId: agent.id, status: { in: ["APPROVED", "PAUSED"] } },
    orderBy: { updatedAt: "desc" },
    include: { vendor: { select: { id: true, slug: true, companyName: true, logoUrl: true, color: true, whatsapp: true } } },
  });
  const stores = [];
  for (const m of rows) {
    const [balances, requests, orders, inProgress] = await Promise.all([
      ledgerBalances(m.id),
      prisma.agentPayoutRequest.findMany({ where: { membershipId: m.id }, orderBy: { createdAt: "desc" }, take: 10 }),
      prisma.order.count({ where: { salesAgentMembershipId: m.id, status: { not: "CANCELLED" } } }),
      // Pedidos con su código que todavía no se entregan: se avisa que vienen, sin decir cuánto ni de quién.
      prisma.order.count({ where: { salesAgentMembershipId: m.id, status: { notIn: ["DELIVERED", "CANCELLED"] } } }),
    ]);
    stores.push({
      id: m.id, status: m.status, orders, inProgress,
      store: { id: m.vendor.id, slug: m.vendor.slug, name: m.vendor.companyName, logoUrl: m.vendor.logoUrl, color: m.vendor.color },
      terms: { type: m.commissionType, value: m.commissionValue != null ? Number(m.commissionValue) : null, currency: m.commissionCurrency, payoutMethod: m.payoutMethod, payoutNote: m.payoutNote, text: termsText(m) },
      contactWhatsapp: m.vendor.whatsapp,
      balances, requests: requests.map(presentRequest),
    });
  }
  res.json({ payoutDay: payoutWindow(), stores });
}

// Los movimientos de UNA tienda: código del pedido y lo que ganó. Nunca el total del pedido ni datos del cliente.
export async function getMembershipEntries(req, res) {
  const agent = await myAgent(req.user.id);
  const m = await myMembership(agent, req.params.id);
  const entries = await prisma.agentLedgerEntry.findMany({ where: { membershipId: m.id }, orderBy: { createdAt: "desc" }, take: 100 });
  res.json({ entries: entries.map(presentEntry), orders: presentOrders(await commissionOrders(m.id, { withLines: true })) });
}

const payoutSchema = z.object({
  currency: z.string().trim().toUpperCase().regex(/^[A-Z]{3,5}$/),
  // Sin monto = todo lo disponible en esa moneda; con monto, un pago parcial.
  amount: z.number().positive("Escribe un monto mayor que cero.").max(100_000_000).optional(),
});

export async function requestPayout(req, res) {
  const agent = await myAgent(req.user.id);
  const m = await myMembership(agent, req.params.id);
  if (!["APPROVED", "PAUSED"].includes(m.status)) throw new AppError("No trabajas con esta tienda.", 409);
  const { currency, amount } = payoutSchema.parse(req.body);
  const window = payoutWindow();
  if (!window.open) throw new AppError(`Los pagos se piden los sábados. Podrás pedir el tuyo el ${window.nextLabel}.`, 409, { reason: "PAYOUT_CLOSED", nextLabel: window.nextLabel });

  const created = await prisma.$transaction(async (tx) => {
    await lockMembership(tx, m.id);
    await assertLedgerIntact(m.id, { db: tx, AppErrorClass: AppError });
    const bal = (await ledgerBalances(m.id, tx)).find((b) => b.currency === currency);
    const available = bal?.available ?? 0;
    if (available <= 0) throw new AppError(`No tienes saldo disponible en ${currency} con esta tienda.`, 409);
    const open = await tx.agentPayoutRequest.count({ where: { membershipId: m.id, currency, status: "PENDING" } });
    if (open >= MAX_OPEN_PER_CURRENCY) throw new AppError("Ya tienes un pedido de pago en esa moneda esperando respuesta.", 429);
    const wanted = amount === undefined ? available : round2(amount);
    if (wanted > available + 0.001) throw new AppError(`Solo tienes ${moneyText(available, currency)} disponibles con esta tienda.`, 409, { available });
    return tx.agentPayoutRequest.create({ data: { membershipId: m.id, agentId: agent.id, vendorId: m.vendorId, currency, amount: wanted } });
  });

  const label = moneyText(Number(created.amount), created.currency);
  await prisma.vendorNotification
    .create({ data: { vendorId: m.vendorId, type: "AGENT_PAYOUT_REQUEST", title: "Un agente pide su pago", body: `${agent.user.fullName} pide que le pagues ${label} de sus comisiones.${m.payoutMethod ? ` Método acordado: ${m.payoutMethod}.` : ""}`, refCode: created.id } })
    .catch(() => {});
  void sendAgentPayoutRequestEmail({ vendorId: m.vendorId, agentName: agent.user.fullName, amountLabel: label, method: m.payoutMethod }).catch(() => {});
  logActivity({ actorId: req.user.id, actorRole: "SALES_AGENT", vendorId: m.vendorId, action: "agent_payout_requested", description: `${agent.user.fullName} pidió el pago de ${label}`, meta: { requestId: created.id, membershipId: m.id } });
  res.status(201).json({ request: presentRequest(created) });
}

export async function cancelPayout(req, res) {
  const agent = await myAgent(req.user.id);
  const one = await prisma.agentPayoutRequest.findFirst({ where: { id: req.params.requestId, agentId: agent.id } });
  if (!one) throw new AppError("Solicitud no encontrada.", 404);
  const claimed = await prisma.agentPayoutRequest.updateMany({ where: { id: one.id, status: "PENDING" }, data: { status: "CANCELLED", resolvedAt: new Date() } });
  if (!claimed.count) throw new AppError("Esa solicitud ya fue respondida.", 409);
  await prisma.vendorNotification.updateMany({ where: { vendorId: one.vendorId, type: "AGENT_PAYOUT_REQUEST", refCode: one.id, resolvedAt: null }, data: { resolvedAt: new Date() } }).catch(() => {});
  res.json({ ok: true });
}

// --- La tienda ---------------------------------------------------------------------------------------------------------

async function myVendor(userId) {
  const vendor = await prisma.vendor.findUnique({ where: { userId }, select: { id: true, companyName: true } });
  if (!vendor) throw new AppError("No tienes una tienda registrada.", 404);
  return vendor;
}

export async function listVendorPayouts(req, res) {
  const vendor = await myVendor(req.user.id);
  const rows = await prisma.agentPayoutRequest.findMany({
    where: { vendorId: vendor.id },
    orderBy: { createdAt: "desc" },
    take: 80,
    include: { membership: { select: { payoutMethod: true, payoutNote: true, agent: { select: { id: true, code: true, user: { select: { fullName: true, phone: true, email: true } } } } } } },
  });
  res.json({
    pending: rows.filter((r) => r.status === "PENDING").length,
    requests: rows.map((r) => ({
      ...presentRequest(r),
      payoutMethod: r.membership.payoutMethod, payoutNote: r.membership.payoutNote,
      agent: { id: r.membership.agent.id, code: r.membership.agent.code, fullName: r.membership.agent.user.fullName, phone: r.membership.agent.user.phone, email: r.membership.agent.user.email },
    })),
  });
}

const resolveSchema = z.object({ action: z.enum(["pay", "reject"]), note: z.string().trim().max(300).optional() });

// Paga o rechaza. Pagar: un movimiento PAYOUT (negativo), firmado, a nombre de quien lo registró. Antes se comprueba otra vez que el
// saldo esté íntegro y alcance.
export async function resolveVendorPayout(req, res) {
  const vendor = await myVendor(req.user.id);
  const { action, note } = resolveSchema.parse(req.body);
  const one = await prisma.agentPayoutRequest.findFirst({ where: { id: req.params.requestId, vendorId: vendor.id }, include: { membership: { select: { agent: { select: { user: { select: { fullName: true, email: true } } } } } } } });
  if (!one) throw new AppError("Solicitud no encontrada.", 404);
  if (action === "reject" && !note) throw new AppError("Escribe el motivo para que el agente lo sepa.", 400);

  await prisma.$transaction(async (tx) => {
    await lockMembership(tx, one.membershipId);
    if (action === "pay") await assertLedgerIntact(one.membershipId, { db: tx, AppErrorClass: AppError });
    const claimed = await tx.agentPayoutRequest.updateMany({ where: { id: one.id, status: "PENDING" }, data: { status: action === "pay" ? "PAID" : "REJECTED", note: note || null, resolvedById: req.user.id, resolvedAt: new Date() } });
    if (!claimed.count) throw new AppError("Esa solicitud ya fue respondida.", 409);
    let covers = "";
    if (action === "pay") {
      const codes = await ordersCoveredByPayout(one.membershipId, one.currency, Number(one.amount), tx);
      covers = codes.length ? ` · Pedidos: ${codes.slice(0, 6).join(", ")}${codes.length > 6 ? ` y ${codes.length - 6} más` : ""}` : "";
      const bal = (await ledgerBalances(one.membershipId, tx)).find((b) => b.currency === one.currency);
      // `total` ya descuenta los pagos hechos; el monto reservado de ESTA solicitud ya no cuenta como pendiente (se marcó PAID arriba).
      if (Number(one.amount) > (bal?.total ?? 0) + 0.001) throw new AppError(`El saldo en ${one.currency} ya no alcanza para este pago. Recházala para que pida otra vez.`, 409);
      await addLedgerEntries([{ membershipId: one.membershipId, agentId: one.agentId, vendorId: vendor.id, kind: "PAYOUT", currency: one.currency, amount: -Number(one.amount), payoutRequestId: one.id, note: `${note || "Pago de comisiones"}${covers}`.slice(0, 480), createdById: req.user.id }], tx);
    }
  });

  const label = moneyText(Number(one.amount), one.currency);
  const agentUser = one.membership.agent.user;
  await prisma.vendorNotification.updateMany({ where: { vendorId: vendor.id, type: "AGENT_PAYOUT_REQUEST", refCode: one.id, resolvedAt: null }, data: { resolvedAt: new Date() } }).catch(() => {});
  logActivity({ actorId: req.user.id, actorRole: "VENDOR", vendorId: vendor.id, action: action === "pay" ? "agent_payout_paid" : "agent_payout_rejected", description: `${action === "pay" ? "Marcó como pagado" : "Rechazó"} el pago de ${label} al agente ${agentUser.fullName}${note ? `: ${note}` : ""}`, meta: { requestId: one.id } });
  void sendAgentPayoutResolvedEmail(agentUser, { vendorName: vendor.companyName, paid: action === "pay", amountLabel: label, note }).catch(() => {});
  res.json({ ok: true });
}

// La tienda ve, por agente, qué pedidos ya pagó y cuáles debe (mismo cálculo que ve el agente).
export async function listAgentCommissions(req, res) {
  const vendor = await myVendor(req.user.id);
  const m = await prisma.agentMembership.findFirst({ where: { id: req.params.id, vendorId: vendor.id, status: { in: ["APPROVED", "PAUSED"] } }, select: { id: true } });
  if (!m) throw new AppError("Agente no encontrado.", 404);
  res.json({ orders: presentOrders(await commissionOrders(m.id, { withLines: true })) });
}

const adjustSchema = z.object({
  currency: z.string().trim().toUpperCase().regex(/^[A-Z]{3,5}$/),
  amount: z.number().refine((n) => n !== 0, "El monto no puede ser cero.").refine((n) => Math.abs(n) <= 100_000_000, "Monto demasiado grande."),
  note: z.string().trim().min(3, "Explica el motivo.").max(200),
});

// Bono o corrección de la tienda (+ o -), siempre con nota. Disponible al instante, sin plazo de reclamo.
export async function adjustMembership(req, res) {
  const vendor = await myVendor(req.user.id);
  const input = adjustSchema.parse(req.body);
  const m = await prisma.agentMembership.findFirst({ where: { id: req.params.id, vendorId: vendor.id, status: { in: ["APPROVED", "PAUSED"] } }, include: { agent: { select: { user: { select: { fullName: true } } } } } });
  if (!m) throw new AppError("Agente no encontrado.", 404);
  await prisma.$transaction(async (tx) => {
    await lockMembership(tx, m.id);
    await assertLedgerIntact(m.id, { db: tx, AppErrorClass: AppError });
    if (input.amount < 0) {
      const bal = (await ledgerBalances(m.id, tx)).find((b) => b.currency === input.currency);
      if (Math.abs(input.amount) > (bal?.total ?? 0) + 0.001) throw new AppError("No puedes quitar más de lo que tiene acumulado en esa moneda.", 409);
    }
    await addLedgerEntries([{ membershipId: m.id, agentId: m.agentId, vendorId: vendor.id, kind: "ADJUSTMENT", currency: input.currency, amount: input.amount, note: input.note, createdById: req.user.id }], tx);
  });
  logActivity({ actorId: req.user.id, actorRole: "VENDOR", vendorId: vendor.id, action: "agent_ledger_adjusted", description: `${input.amount > 0 ? "Sumó" : "Quitó"} ${moneyText(Math.abs(input.amount), input.currency)} al agente ${m.agent.user.fullName}: ${input.note}`, meta: { membershipId: m.id } });
  res.json({ balances: await ledgerBalances(m.id) });
}
