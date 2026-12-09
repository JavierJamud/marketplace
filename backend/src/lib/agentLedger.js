import crypto from "node:crypto";
import { prisma } from "./prisma.js";
import { env } from "../config/env.js";
import { logActivity } from "./activityLog.js";
import { notifyAdmins } from "./notify.js";
import { round2 } from "./agentWallet.js";

// Libro de lo que un agente de ventas gana con cada tienda (AgentLedgerEntry). No hay un saldo único: cada membresía (agente + tienda)
// lleva el suyo, en las monedas que esa tienda paga, y el agente le pide el pago a ESA tienda. El saldo no se guarda, se suma.
//   COMMISSION  gana por un pedido entregado (+)     REVERSAL    el pedido se anuló (-)
//   PAYOUT      la tienda le pagó lo que pidió (-)   ADJUSTMENT  corrección o bono de la tienda, con nota (+ o -)
// Mismos controles que la billetera del equipo: el monto lo calcula el servidor, cada movimiento va firmado, la base no deja
// modificarlos ni borrarlos y, antes de mover dinero, se comprueba que nada haya sido alterado.

const SIGN_KEY = crypto.createHash("sha256").update(`agent-ledger|${env.integrationsEncryptionKey}`).digest();

function signaturePayload(e) {
  const base = [e.id, e.membershipId, e.vendorId, e.kind, e.currency, Number(e.amount).toFixed(2), e.orderId ?? "", e.orderCode ?? "", e.payoutRequestId ?? "", new Date(e.createdAt).toISOString()];
  if (e.availableAt) base.push(new Date(e.availableAt).toISOString());
  return base.join("|");
}
const sign = (e) => crypto.createHmac("sha256", SIGN_KEY).update(signaturePayload(e)).digest("hex");

export function signedLedgerEntry(data) {
  const entry = { ...data, id: crypto.randomUUID(), createdAt: new Date(), amount: round2(data.amount) };
  return { ...entry, signature: sign(entry) };
}

export async function addLedgerEntries(rows, db = prisma) {
  if (!rows.length) return 0;
  const out = await db.agentLedgerEntry.createMany({ data: rows.map(signedLedgerEntry), skipDuplicates: true });
  return out.count;
}

export async function tamperedLedger(membershipId, db = prisma) {
  const entries = await db.agentLedgerEntry.findMany({ where: { membershipId } });
  return entries.filter((e) => !e.signature || e.signature !== sign(e));
}

// Avisa a la tienda y a la administración, una vez por hora por membresía como máximo.
async function raiseTamperAlert(membershipId, bad) {
  const m = await prisma.agentMembership.findUnique({ where: { id: membershipId }, select: { vendorId: true, agent: { select: { userId: true, user: { select: { fullName: true } } } } } });
  if (!m) return;
  const recent = await prisma.vendorNotification.findFirst({ where: { vendorId: m.vendorId, type: "WALLET_TAMPERED", refCode: membershipId, createdAt: { gt: new Date(Date.now() - 60 * 60 * 1000) } }, select: { id: true } });
  if (recent) return;
  const text = `El saldo del agente ${m.agent.user.fullName} tiene ${bad} movimiento(s) alterado(s) fuera del sistema. Sus pagos quedan bloqueados hasta que la administración lo revise.`;
  await prisma.vendorNotification.create({ data: { vendorId: m.vendorId, type: "WALLET_TAMPERED", title: "Alteración en el saldo de un agente", body: text, refCode: membershipId } }).catch(() => {});
  void notifyAdmins({ category: "approvals", title: "Alteración en el saldo de un agente de ventas", body: text, url: "/admin/tiendas", tag: `agent-ledger-${membershipId}` }).catch(() => {});
  logActivity({ actorId: m.agent.userId, actorRole: "SALES_AGENT", vendorId: m.vendorId, action: "agent_ledger_tampered", description: text, meta: { membershipId, bad } });
}

export async function assertLedgerIntact(membershipId, { db = prisma, AppErrorClass } = {}) {
  const bad = await tamperedLedger(membershipId, db);
  if (!bad.length) return;
  await raiseTamperAlert(membershipId, bad.length);
  const message = "Se detectó una alteración en este saldo. Por seguridad no se puede pedir ni registrar pagos hasta que la administración lo revise.";
  throw AppErrorClass ? new AppErrorClass(message, 409, { reason: "WALLET_TAMPERED" }) : new Error(message);
}

// Revisión periódica de todos los saldos con movimientos.
export async function scanLedgerIntegrity() {
  const rows = await prisma.agentLedgerEntry.findMany({ distinct: ["membershipId"], select: { membershipId: true } });
  let flagged = 0;
  for (const { membershipId } of rows) {
    const bad = await tamperedLedger(membershipId);
    if (bad.length) {
      flagged += 1;
      await raiseTamperAlert(membershipId, bad.length);
    }
  }
  return flagged;
}

// Comisiones todavía dentro del plazo de reclamo, por moneda: se ven pero no se pueden pedir.
async function holdingByCurrency(membershipId, db) {
  const held = await db.agentLedgerEntry.findMany({ where: { membershipId, kind: "COMMISSION", availableAt: { gt: new Date() } }, select: { currency: true, amount: true, orderId: true, availableAt: true } });
  if (!held.length) return new Map();
  const orderIds = held.map((h) => h.orderId).filter(Boolean);
  const reversals = orderIds.length ? await db.agentLedgerEntry.findMany({ where: { membershipId, kind: "REVERSAL", orderId: { in: orderIds } }, select: { currency: true, amount: true } }) : [];
  const out = new Map();
  for (const h of held) {
    const cur = out.get(h.currency) ?? { amount: 0, releaseAt: null };
    cur.amount += Number(h.amount);
    if (!cur.releaseAt || h.availableAt < cur.releaseAt) cur.releaseAt = h.availableAt;
    out.set(h.currency, cur);
  }
  for (const r of reversals) {
    const cur = out.get(r.currency);
    if (cur) cur.amount += Number(r.amount);
  }
  return out;
}

// Saldos por moneda de UNA membresía: total (suma del libro), reservado (pedidos de pago pendientes), en proceso (dentro de su
// plazo de reclamo) y disponible para pedir. `earned`: lo ganado en total (comisiones y bonos menos devoluciones), sin restar pagos.
export async function ledgerBalances(membershipId, db = prisma) {
  const [sums, pending, holding, earnedRows] = await Promise.all([
    db.agentLedgerEntry.groupBy({ by: ["currency"], where: { membershipId }, _sum: { amount: true } }),
    db.agentPayoutRequest.groupBy({ by: ["currency"], where: { membershipId, status: "PENDING" }, _sum: { amount: true } }),
    holdingByCurrency(membershipId, db),
    db.agentLedgerEntry.groupBy({ by: ["currency"], where: { membershipId, kind: { not: "PAYOUT" } }, _sum: { amount: true } }),
  ]);
  const currencies = [...new Set([...sums.map((s) => s.currency), ...pending.map((p) => p.currency)])].sort();
  return currencies.map((currency) => {
    const total = round2(sums.find((s) => s.currency === currency)?._sum.amount ?? 0);
    const reserved = round2(pending.find((p) => p.currency === currency)?._sum.amount ?? 0);
    const hold = holding.get(currency);
    const processing = round2(Math.max(0, hold?.amount ?? 0));
    const earned = round2(earnedRows.find((s) => s.currency === currency)?._sum.amount ?? 0);
    return { currency, total, reserved, processing, earned, releaseAt: processing > 0 ? hold.releaseAt : null, available: round2(Math.max(0, total - reserved - processing)) };
  });
}

// Bloquea la fila de la membresía mientras se mueve su dinero: dos solicitudes a la vez no pueden gastar el mismo saldo.
export const lockMembership = (tx, membershipId) => tx.$queryRaw`SELECT "id" FROM "AgentMembership" WHERE "id" = ${membershipId} FOR UPDATE`;

// --- Comisiones de los pedidos hechos con el código del agente -------------------------------------------------------------

const DAY_MS = 24 * 60 * 60 * 1000;
const digits = (v) => String(v ?? "").replace(/\D/g, "");

// Acredita lo que gana el agente por un pedido ENTREGADO, con la regla del acuerdo que quedó congelada al hacer el pedido:
// porcentaje del importe cobrado de cada moneda, o un monto fijo por venta (una sola vez por pedido, sin pasar del importe de la
// venta si es la misma moneda). Entra como "en proceso" hasta que pasa el plazo de reclamo de la tienda. Es seguro repetirla.
export async function creditSalesAgentOrder(orderId) {
  const { chargedFactors, holdDaysFor } = await import("./agentWallet.js");
  const order = await prisma.order.findUnique({
    where: { id: orderId },
    include: { items: true, discountCode: { select: { currency: true } }, vendor: { select: { warrantyDefaultDays: true, commissionHoldDays: true, currency: true } }, salesAgentMembership: { include: { agent: { select: { id: true, user: { select: { email: true, phone: true } } } } } } },
  });
  const m = order?.salesAgentMembership;
  const rule = order?.agentCommissionRule;
  if (!order || !m || order.status !== "DELIVERED" || !rule?.type || !(Number(rule.value) > 0)) return 0;

  const deliveredAt = (await prisma.orderEvent.findFirst({ where: { orderId, type: "DELIVERED" }, orderBy: { createdAt: "desc" }, select: { createdAt: true } }))?.createdAt ?? new Date();
  const availableAt = new Date(deliveredAt.getTime() + holdDaysFor(order.vendor) * DAY_MS);
  const base = { membershipId: m.id, agentId: m.agentId, vendorId: order.vendorId, orderId: order.id, orderCode: order.code };

  // Un agente no gana comisión comprándose a sí mismo (su correo o su teléfono como cliente).
  const phone = digits(m.agent.user.phone);
  const self = (phone.length >= 7 && digits(order.customerPhone) === phone) || (!!m.agent.user.email && String(order.customerEmail ?? "").trim().toLowerCase() === m.agent.user.email.trim().toLowerCase());
  if (self) return addLedgerEntries([{ ...base, kind: "COMMISSION", currency: order.items[0]?.currency ?? rule.currency ?? "USD", amount: 0, note: "No se acreditó: el pedido está a nombre del propio agente" }]);

  const factors = chargedFactors(order);
  const lineTotals = new Map();
  for (const item of order.items) lineTotals.set(item.currency, round2((lineTotals.get(item.currency) ?? 0) + Number(item.price) * Number(item.quantity) * (factors[item.currency] ?? 1)));

  const rows = [];
  if (rule.type === "PERCENT") {
    for (const [currency, total] of lineTotals) {
      const amount = round2((total * Number(rule.value)) / 100);
      if (amount > 0) rows.push({ ...base, kind: "COMMISSION", currency, amount, availableAt, note: Number(rule.value) ? `${Number(rule.value)} % de lo cobrado` : null });
    }
  } else if (rule.type === "FIXED" && rule.currency) {
    const sameCurrency = lineTotals.get(rule.currency);
    const capped = sameCurrency !== undefined && Number(rule.value) > sameCurrency;
    const amount = round2(capped ? sameCurrency : Number(rule.value));
    if (amount > 0) rows.push({ ...base, kind: "COMMISSION", currency: rule.currency, amount, availableAt, note: capped ? "Limitada al importe de la venta" : "Monto fijo por venta" });
  }
  return addLedgerEntries(rows);
}

// Si un pedido ya acreditado se anula, se devuelve lo acreditado con un movimiento en contra (el original no se borra).
export async function reverseSalesAgentOrder(orderId) {
  const order = await prisma.order.findUnique({ where: { id: orderId }, select: { status: true, salesAgentMembershipId: true } });
  if (order?.status !== "CANCELLED" || !order.salesAgentMembershipId) return 0;
  const credited = await prisma.agentLedgerEntry.findMany({ where: { orderId, membershipId: order.salesAgentMembershipId, kind: "COMMISSION", amount: { gt: 0 } } });
  if (!credited.length) return 0;
  return addLedgerEntries(credited.map((e) => ({ membershipId: e.membershipId, agentId: e.agentId, vendorId: e.vendorId, kind: "REVERSAL", currency: e.currency, amount: -Number(e.amount), orderId: e.orderId, orderCode: e.orderCode, note: "El pedido se anuló" })));
}

// Según cómo quedó el pedido: entregado acredita, anulado devuelve. No falla nunca (la venta no depende de la comisión).
export async function syncSalesAgentOrder(orderId) {
  try {
    const order = await prisma.order.findUnique({ where: { id: orderId }, select: { status: true, salesAgentMembershipId: true } });
    if (!order?.salesAgentMembershipId) return;
    if (order.status === "DELIVERED") await creditSalesAgentOrder(orderId);
    else if (order.status === "CANCELLED") await reverseSalesAgentOrder(orderId);
  } catch (err) {
    console.error("[agentes] no se pudo sincronizar el pedido", orderId, err?.message ?? err);
  }
}

// Red de seguridad: pedidos entregados sin acreditar y anulados sin devolver (por ejemplo, entregados desde la caja).
export async function sweepSalesAgentOrders() {
  const delivered = await prisma.order.findMany({ where: { salesAgentMembershipId: { not: null }, status: "DELIVERED" }, select: { id: true }, orderBy: { createdAt: "desc" }, take: 300 });
  const have = new Set((await prisma.agentLedgerEntry.findMany({ where: { orderId: { in: delivered.map((o) => o.id) }, kind: "COMMISSION" }, select: { orderId: true } })).map((e) => e.orderId));
  const missing = delivered.filter((o) => !have.has(o.id));
  const cancelled = await prisma.order.findMany({ where: { salesAgentMembershipId: { not: null }, status: "CANCELLED" }, select: { id: true }, orderBy: { createdAt: "desc" }, take: 300 });
  const credited = new Set((await prisma.agentLedgerEntry.findMany({ where: { orderId: { in: cancelled.map((o) => o.id) }, kind: "COMMISSION", amount: { gt: 0 } }, select: { orderId: true } })).map((e) => e.orderId));
  const reversed = new Set((await prisma.agentLedgerEntry.findMany({ where: { orderId: { in: cancelled.map((o) => o.id) }, kind: "REVERSAL" }, select: { orderId: true } })).map((e) => e.orderId));
  const toReverse = cancelled.filter((o) => credited.has(o.id) && !reversed.has(o.id));
  for (const o of [...missing, ...toReverse]) await syncSalesAgentOrder(o.id);
  return missing.length + toReverse.length;
}

// Aviso al agente de un pedido hecho con su código: solo el código del pedido y la tienda, nunca el total ni el cliente.
export async function notifySalesAgentOfOrder(orderId, salesAgent) {
  const order = await prisma.order.findUnique({ where: { id: orderId }, select: { code: true, vendor: { select: { companyName: true } } } });
  if (!order) return;
  const { notifyUsers } = await import("./notify.js");
  await notifyUsers([salesAgent.userId], {
    category: "orders", app: "VENDOR", title: `Pedido con tu código · ${order.vendor.companyName}`,
    body: `Un cliente compró en ${order.vendor.companyName} con tu código (${order.code}). Cuando el pedido se entregue verás tu comisión.`,
    url: "/agente/ganancias", tag: `agent-order-${order.code}`, whatsapp: false,
  });
}

// --- Qué pedidos ya se pagaron ----------------------------------------------------------------------------------------------
// El pago de la tienda es un monto por moneda, no por pedido. Para que cada pedido muestre su estado solo, lo pagado se reparte en
// orden: primero se cubren las comisiones más antiguas. Se calcula al leer (el libro no se toca) y el pago deja anotado en su nota
// qué pedidos cubrió. Estados: PAID (pagado), PARTIAL (pagado en parte), PENDING (por pagar), PROCESSING (en plazo de reclamo),
// CANCELLED (pedido anulado) y BLOCKED (compra propia, sin comisión).
export async function commissionOrders(membershipId, { withLines = false, db = prisma } = {}) {
  const entries = await db.agentLedgerEntry.findMany({ where: { membershipId, kind: { in: ["COMMISSION", "REVERSAL", "PAYOUT"] } }, orderBy: { createdAt: "asc" } });
  const paid = new Map();
  const byOrder = new Map();
  for (const e of entries) {
    if (e.kind === "PAYOUT") {
      paid.set(e.currency, round2((paid.get(e.currency) ?? 0) - Number(e.amount)));
      continue;
    }
    const key = `${e.orderId}|${e.currency}`;
    const row = byOrder.get(key) ?? { orderId: e.orderId, orderCode: e.orderCode, currency: e.currency, createdAt: e.createdAt, availableAt: null, amount: 0, reversed: false, blocked: false, note: null };
    row.amount = round2(row.amount + Number(e.amount));
    if (e.kind === "REVERSAL") row.reversed = true;
    if (e.kind === "COMMISSION") {
      row.availableAt = e.availableAt;
      if (Number(e.amount) === 0) row.blocked = true;
    }
    byOrder.set(key, row);
  }
  const rows = [...byOrder.values()];
  const left = new Map(paid);
  const now = new Date();
  for (const r of rows) {
    r.paidAmount = 0;
    if (r.blocked) r.status = "BLOCKED";
    else if (r.reversed && r.amount <= 0) r.status = "CANCELLED";
    else if (r.availableAt && r.availableAt > now) r.status = "PROCESSING";
    else {
      const have = left.get(r.currency) ?? 0;
      const take = Math.min(have, r.amount);
      r.paidAmount = round2(Math.max(0, take));
      left.set(r.currency, round2(have - r.paidAmount));
      r.status = r.paidAmount >= r.amount - 0.005 ? "PAID" : r.paidAmount > 0 ? "PARTIAL" : "PENDING";
    }
  }
  if (withLines) await attachLines(rows, db);
  return rows.sort((a, b) => b.createdAt - a.createdAt);
}

// Lo que gana el agente por cada producto del pedido (solo su comisión: ni el precio ni el cliente). Con monto fijo no hay desglose.
async function attachLines(rows, db) {
  const { chargedFactors } = await import("./agentWallet.js");
  const ids = [...new Set(rows.map((r) => r.orderId).filter(Boolean))];
  if (!ids.length) return;
  const orders = await db.order.findMany({ where: { id: { in: ids } }, select: { id: true, agentCommissionRule: true, discountAmount: true, loyaltyDiscount: true, discountCode: { select: { currency: true } }, vendor: { select: { currency: true } }, items: { select: { name: true, quantity: true, price: true, currency: true } } } });
  const byId = new Map(orders.map((o) => [o.id, o]));
  for (const r of rows) {
    const o = byId.get(r.orderId);
    r.lines = [];
    if (!o || r.status === "BLOCKED") continue;
    const rule = o.agentCommissionRule;
    if (rule?.type === "PERCENT") {
      const factors = chargedFactors(o);
      for (const i of o.items.filter((x) => x.currency === r.currency)) {
        const amount = round2(Number(i.price) * Number(i.quantity) * (factors[i.currency] ?? 1) * (Number(rule.value) / 100));
        r.lines.push({ name: i.name, quantity: i.quantity, amount });
      }
    } else {
      r.lines = o.items.map((i) => ({ name: i.name, quantity: i.quantity, amount: null }));
    }
  }
}

// Pedidos que cubre un pago nuevo de `amount` en `currency`: los que pasan a quedar pagados con él.
export async function ordersCoveredByPayout(membershipId, currency, amount, db = prisma) {
  const before = await commissionOrders(membershipId, { db });
  const alreadyPaid = new Set(before.filter((r) => r.currency === currency && (r.status === "PAID" || r.status === "PARTIAL")).map((r) => `${r.orderId}:${r.status}`));
  const pending = before.filter((r) => r.currency === currency && (r.status === "PENDING" || r.status === "PARTIAL")).sort((a, b) => a.createdAt - b.createdAt);
  let left = round2(amount);
  const codes = [];
  for (const r of pending) {
    if (left <= 0) break;
    const need = round2(r.amount - r.paidAmount);
    if (need <= 0) continue;
    codes.push(r.orderCode);
    left = round2(left - need);
  }
  void alreadyPaid;
  return codes;
}
