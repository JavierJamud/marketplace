import crypto from "node:crypto";
import { Prisma } from "@prisma/client";
import { prisma } from "./prisma.js";
import { env } from "../config/env.js";
import { logActivity } from "./activityLog.js";
import { notifyAdmins } from "./notify.js";

// Billetera de los agentes. Es un libro de movimientos (StaffWalletEntry): el saldo no se guarda, se suma por moneda.
//   COMMISSION  gana por una línea de pedido entregado (+)
//   REVERSAL    el pedido se anuló después de acreditar (-)
//   PAYOUT      la tienda le pagó lo que pidió (-)
//   ADJUSTMENT  corrección de la tienda, siempre con nota (+ o -)
//   BLOCKED     comisión que NO se acreditó (monto 0) y por qué: queda a la vista y no se vuelve a revisar
// Controles para no pagar lo que no corresponde:
//  - El monto solo lo calcula el servidor, con la regla congelada en el pedido, y solo cuando la tienda lo marca Entregado
//    (para llegar ahí el pedido ya descontó inventario).
//  - Cada movimiento lleva una firma; la base impide modificar o borrar movimientos; antes de pagar o pedir se verifica todo.
//  - Una compra a nombre del propio agente no genera comisión, y una comisión fija nunca pasa del importe de la venta.

export const round2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
export const COMMISSION_MODES = ["PERCENT", "FIXED"];
const digits = (v) => String(v ?? "").replace(/\D/g, "");

// --- Firma de los movimientos ------------------------------------------------------------------------------------------

const SIGN_KEY = crypto.createHash("sha256").update(`wallet-ledger|${env.integrationsEncryptionKey}`).digest();

function signaturePayload(e) {
  const base = [e.id, e.vendorStaffId, e.vendorId, e.kind, e.currency, Number(e.amount).toFixed(2), e.orderId ?? "", e.orderCode ?? "", e.payoutRequestId ?? "", new Date(e.createdAt).toISOString()];
  // La fecha de liberación entra en la firma solo si existe: los movimientos anteriores siguen firmando igual.
  if (e.availableAt) base.push(new Date(e.availableAt).toISOString());
  return base.join("|");
}
const sign = (e) => crypto.createHmac("sha256", SIGN_KEY).update(signaturePayload(e)).digest("hex");

// Un movimiento listo para guardar: con su id, su fecha y su firma.
export function signedEntry(data) {
  const entry = { ...data, id: crypto.randomUUID(), createdAt: new Date(), amount: round2(data.amount) };
  return { ...entry, signature: sign(entry) };
}

export async function addEntries(rows, db = prisma) {
  if (!rows.length) return 0;
  const out = await db.staffWalletEntry.createMany({ data: rows.map(signedEntry), skipDuplicates: true });
  return out.count;
}

// Movimientos de una billetera cuya firma no coincide (cambiados fuera del sistema) o que no tienen firma.
export async function tamperedEntries(vendorStaffId, db = prisma) {
  const entries = await db.staffWalletEntry.findMany({ where: { vendorStaffId } });
  return entries.filter((e) => !e.signature || e.signature !== sign(e));
}

// Avisa a la tienda y a la administración de la plataforma, una vez por hora por usuario como máximo.
async function raiseTamperAlert(vendorStaffId, bad) {
  const staff = await prisma.vendorStaff.findUnique({ where: { id: vendorStaffId }, select: { vendorId: true, userId: true, user: { select: { fullName: true } } } });
  if (!staff) return;
  const recent = await prisma.vendorNotification.findFirst({ where: { vendorId: staff.vendorId, type: "WALLET_TAMPERED", refCode: vendorStaffId, createdAt: { gt: new Date(Date.now() - 60 * 60 * 1000) } }, select: { id: true } });
  if (recent) return;
  const text = `La billetera de ${staff.user.fullName} tiene ${bad} movimiento(s) alterado(s) fuera del sistema. Sus pagos quedan bloqueados hasta que la administración lo revise.`;
  await prisma.vendorNotification.create({ data: { vendorId: staff.vendorId, type: "WALLET_TAMPERED", title: "Alteración en una billetera", body: text, refCode: vendorStaffId } }).catch(() => {});
  void notifyAdmins({ category: "approvals", title: "Alteración en una billetera de comisiones", body: text, url: "/admin/tiendas", tag: `wallet-${vendorStaffId}` }).catch(() => {});
  logActivity({ actorId: staff.userId, actorRole: "VENDOR_STAFF", vendorId: staff.vendorId, action: "wallet_tampered", description: text, meta: { vendorStaffId, bad } });
}

// Antes de mover dinero: la billetera tiene que estar íntegra. Si no, no se paga nada y se avisa.
export async function assertWalletIntact(vendorStaffId, { db = prisma, AppErrorClass } = {}) {
  const bad = await tamperedEntries(vendorStaffId, db);
  if (!bad.length) return;
  await raiseTamperAlert(vendorStaffId, bad.length);
  const message = "Se detectó una alteración en esta billetera. Por seguridad no se puede pedir ni registrar pagos hasta que la administración lo revise.";
  throw AppErrorClass ? new AppErrorClass(message, 409, { reason: "WALLET_TAMPERED" }) : new Error(message);
}

// Revisión periódica de todas las billeteras con movimientos.
export async function scanWalletIntegrity() {
  const staffIds = await prisma.staffWalletEntry.findMany({ distinct: ["vendorStaffId"], select: { vendorStaffId: true } });
  let flagged = 0;
  for (const { vendorStaffId } of staffIds) {
    const bad = await tamperedEntries(vendorStaffId);
    if (bad.length) {
      flagged += 1;
      await raiseTamperAlert(vendorStaffId, bad.length);
    }
  }
  return flagged;
}

// --- Cálculo de comisiones ---------------------------------------------------------------------------------------------

// La regla de un producto en la forma que se congela en el pedido, o null si no paga comisión.
export function ruleFromProduct(product) {
  const value = Number(product?.commissionValue ?? 0);
  if (!product?.commissionMode || !COMMISSION_MODES.includes(product.commissionMode) || !(value > 0)) return null;
  return product.commissionMode === "PERCENT"
    ? { mode: "PERCENT", value, currency: product.currency }
    : { mode: "FIXED", value, currency: product.commissionCurrency ?? product.currency };
}

// La regla que se congela en la línea de un pedido con agente: su porcentaje si la tienda se lo definió (0 = no gana); si todavía no
// tiene (usuarios anteriores), la comisión que tenga el producto.
export function ruleForAgent(percent, product) {
  if (percent === null || percent === undefined) return ruleFromProduct(product);
  return Number(percent) > 0 ? { mode: "PERCENT", value: Number(percent), currency: product.currency, source: "AGENT" } : null;
}

// Lo que gana el agente por una línea de pedido: { currency, amount, capped } o null.
// PERCENT: ese % del importe de la línea (precio unitario × cantidad). FIXED: el monto por cada unidad; si está en la misma
// moneda de la venta, nunca puede pasar del importe de la línea.
// `item.factor` (0 a 1): la parte de la línea que de verdad se cobró, después de descuentos y puntos (ver chargedFactors).
export function commissionFor(rule, item) {
  const value = Number(rule?.value ?? 0);
  if (!rule || !(value > 0)) return null;
  const lineTotal = round2(Number(item.price) * Number(item.quantity) * (item.factor ?? 1));
  let amount = rule.mode === "PERCENT" ? (lineTotal * value) / 100 : rule.mode === "FIXED" ? value * Number(item.quantity) : 0;
  const currency = rule.mode === "PERCENT" ? item.currency : rule.currency;
  let capped = false;
  if (currency === item.currency && amount > lineTotal) {
    amount = lineTotal;
    capped = true;
  }
  const rounded = round2(amount);
  return rounded > 0 ? { currency, amount: rounded, capped } : null;
}

// ¿El pedido es del propio agente? (su teléfono o su correo como cliente). Un agente no gana comisión comprándose a sí mismo.
function isSelfPurchase(order, staff) {
  const phone = digits(staff?.phone);
  if (phone.length >= 7 && digits(order.customerPhone) === phone) return true;
  const mail = String(staff?.user?.email ?? "").trim().toLowerCase();
  return !!mail && String(order.customerEmail ?? "").trim().toLowerCase() === mail;
}

// --- Plazo antes de poder pedir una comisión ---------------------------------------------------------------------------------
// La comisión se ve al instante pero queda "en proceso" hasta que pasa el plazo de reclamo de la tienda contado desde la entrega
// del pedido: el plazo que la tienda eligió para sus comisiones (Usuarios), si no los días de garantía que tiene registrados
// (Configuración > Garantías); si tampoco, 7. Son días corridos
// (con sábados y domingos). Así, si el cliente devuelve el pedido o reclama, no hay que quitarle dinero ya pagado al usuario.
export const DEFAULT_HOLD_DAYS = 7;
export const MAX_HOLD_DAYS = 90;
const DAY_MS = 24 * 60 * 60 * 1000;
export const holdDaysFor = (vendor) => {
  const own = Number(vendor?.commissionHoldDays);
  if (Number.isInteger(own) && own > 0) return Math.min(own, MAX_HOLD_DAYS);
  const days = Number(vendor?.warrantyDefaultDays);
  return Number.isInteger(days) && days > 0 ? Math.min(days, MAX_HOLD_DAYS) : DEFAULT_HOLD_DAYS;
};

// --- Día de pedir el pago ----------------------------------------------------------------------------------------------------
// Los fondos se piden un solo día a la semana: el sábado (hora de Cuba). El resto de la semana se ve el saldo, pero no se pide.
const HAVANA = "America/Havana";
const weekdayOf = (date) => new Intl.DateTimeFormat("en-US", { timeZone: HAVANA, weekday: "short" }).format(date);
const longDate = (date) => new Intl.DateTimeFormat("es-CU", { timeZone: HAVANA, weekday: "long", day: "numeric", month: "long" }).format(date);
export const isPayoutDay = (now = new Date()) => weekdayOf(now) === "Sat";

// { open, nextLabel }: si hoy se puede pedir y, si no, cuándo es el próximo sábado ("sábado 12 de diciembre").
export function payoutWindow(now = new Date()) {
  if (isPayoutDay(now)) return { open: true, nextLabel: longDate(now) };
  for (let d = 1; d <= 7; d++) {
    const day = new Date(now.getTime() + d * DAY_MS);
    if (isPayoutDay(day)) return { open: false, nextLabel: longDate(day) };
  }
  return { open: false, nextLabel: "el próximo sábado" };
}

// Lo realmente cobrado de cada línea: el importe sin el descuento del código ni los puntos usados, repartido en proporción por moneda.
// No cuenta el envío (no es venta de producto). Devuelve { moneda: factor }, con el factor entre 0 y 1.
export function chargedFactors(order) {
  const subtotal = new Map();
  for (const i of order.items) subtotal.set(i.currency, (subtotal.get(i.currency) ?? 0) + Number(i.price) * Number(i.quantity));
  const only = subtotal.size === 1 ? [...subtotal.keys()][0] : null;
  const discount = new Map();
  const take = (currency, amount) => discount.set(currency, (discount.get(currency) ?? 0) + amount);
  if (Number(order.discountAmount) > 0) take(order.discountCode?.currency ?? only ?? order.vendor?.currency, Number(order.discountAmount));
  if (Number(order.loyaltyDiscount) > 0) take(only ?? order.vendor?.currency, Number(order.loyaltyDiscount));
  const out = {};
  for (const [currency, sub] of subtotal) out[currency] = sub > 0 ? Math.min(1, Math.max(0, (sub - (discount.get(currency) ?? 0)) / sub)) : 1;
  return out;
}

// Acredita las comisiones de un pedido entregado. Es seguro repetirla: cada línea solo se procesa una vez.
export async function creditOrderCommissions(orderId) {
  const order = await prisma.order.findUnique({ where: { id: orderId }, include: { items: true, discountCode: { select: { currency: true } }, vendor: { select: { warrantyDefaultDays: true, commissionHoldDays: true, currency: true } }, agent: { select: { phone: true, userId: true, user: { select: { email: true } } } } } });
  if (!order?.agentId || order.status !== "DELIVERED") return 0;
  const self = isSelfPurchase(order, order.agent);
  // Desde la entrega (la hora registrada del pedido, o ahora si no hay) más el plazo de reclamo de la tienda.
  const deliveredAt = (await prisma.orderEvent.findFirst({ where: { orderId, type: "DELIVERED" }, orderBy: { createdAt: "desc" }, select: { createdAt: true } }))?.createdAt ?? new Date();
  const availableAt = new Date(deliveredAt.getTime() + holdDaysFor(order.vendor) * DAY_MS);
  const rows = [];
  const factors = chargedFactors(order);
  for (const item of order.items) {
    const factor = factors[item.currency] ?? 1;
    const c = commissionFor(item.commissionRule, { ...item, factor });
    if (!c) continue;
    const base = { vendorStaffId: order.agentId, vendorId: order.vendorId, orderId: order.id, orderItemId: item.id, orderCode: order.code, productName: item.name, quantity: item.quantity, customerName: order.customerName };
    if (self) rows.push({ ...base, kind: "BLOCKED", currency: c.currency, amount: 0, note: "No se acreditó: el pedido está a nombre del propio agente" });
    else rows.push({ ...base, kind: "COMMISSION", currency: c.currency, amount: c.amount, availableAt, note: c.capped ? "Limitada al importe de la venta" : factor < 1 ? "Sobre lo cobrado, ya con el descuento del pedido" : null });
  }
  if (!rows.length) return 0;
  const count = await addEntries(rows);
  if (count && self) {
    logActivity({ actorId: order.agent.userId, actorRole: "VENDOR_STAFF", vendorId: order.vendorId, action: "wallet_commission_blocked", description: `No se acreditó la comisión del pedido ${order.code}: está a nombre del propio agente`, meta: { orderId: order.id, agentId: order.agentId } });
  }
  return count;
}

// Si un pedido ya acreditado se anula, se devuelve lo acreditado con un movimiento en contra (el original no se borra).
export async function reverseOrderCommissions(orderId) {
  const order = await prisma.order.findUnique({ where: { id: orderId }, select: { status: true } });
  if (order?.status !== "CANCELLED") return 0;
  const credited = await prisma.staffWalletEntry.findMany({ where: { orderId, kind: "COMMISSION" } });
  if (!credited.length) return 0;
  return addEntries(
    credited.map((e) => ({
      vendorStaffId: e.vendorStaffId, vendorId: e.vendorId, kind: "REVERSAL", currency: e.currency, amount: new Prisma.Decimal(e.amount).neg(),
      orderId: e.orderId, orderItemId: e.orderItemId, orderCode: e.orderCode, productName: e.productName, quantity: e.quantity, customerName: e.customerName,
      note: "El pedido se anuló",
    }))
  );
}

// Según cómo quedó el pedido: entregado acredita, anulado devuelve. No falla nunca (la venta no depende de la comisión).
export async function syncOrderCommissions(orderId) {
  try {
    const order = await prisma.order.findUnique({ where: { id: orderId }, select: { status: true, agentId: true, salesAgentMembershipId: true } });
    // Pedido con el código de un agente de ventas con cuenta propia: su acreditación vive en lib/agentLedger.js (import tardío: ese
    // archivo usa éste).
    if (order?.salesAgentMembershipId) await (await import("./agentLedger.js")).syncSalesAgentOrder(orderId);
    if (!order?.agentId) return;
    if (order.status === "DELIVERED") await creditOrderCommissions(orderId);
    else if (order.status === "CANCELLED") await reverseOrderCommissions(orderId);
  } catch (err) {
    console.error("[comisiones] no se pudo sincronizar el pedido", orderId, err?.message ?? err);
  }
}

// Red de seguridad: pedidos entregados (por la caja, por ejemplo) a los que les falta acreditar, y anulados con comisión sin
// devolver. Corre cada pocos minutos; no repite nada de lo ya hecho.
export async function sweepCommissions() {
  const missing = await prisma.order.findMany({
    where: { agentId: { not: null }, status: "DELIVERED", items: { some: { commissionRule: { not: Prisma.DbNull }, walletEntries: { none: {} } } } },
    select: { id: true },
    take: 200,
  });
  for (const o of missing) await syncOrderCommissions(o.id);
  const toReverse = await prisma.order.findMany({
    where: { agentId: { not: null }, status: "CANCELLED", items: { some: { walletEntries: { some: { kind: "COMMISSION" } }, NOT: { walletEntries: { some: { kind: "REVERSAL" } } } } } },
    select: { id: true },
    take: 200,
  });
  for (const o of toReverse) await syncOrderCommissions(o.id);
  const own = await (await import("./agentLedger.js")).sweepSalesAgentOrders();
  return missing.length + toReverse.length + own;
}

// --- Saldos ------------------------------------------------------------------------------------------------------------

// Comisiones todavía en plazo (su fecha de liberación no llegó), por moneda: lo ganado menos lo que se devolvió por anulación del
// mismo producto. Es lo que se ve pero no se puede pedir. `releaseAt`: cuándo se libera la primera.
async function holdingByCurrency(vendorStaffId, db) {
  const held = await db.staffWalletEntry.findMany({ where: { vendorStaffId, kind: "COMMISSION", availableAt: { gt: new Date() } }, select: { currency: true, amount: true, orderItemId: true, availableAt: true } });
  if (!held.length) return new Map();
  const itemIds = held.map((h) => h.orderItemId).filter(Boolean);
  const reversals = itemIds.length ? await db.staffWalletEntry.findMany({ where: { vendorStaffId, kind: "REVERSAL", orderItemId: { in: itemIds } }, select: { currency: true, amount: true } }) : [];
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

// Saldos por moneda: total (suma del libro), reservado (pedidos de pago pendientes), en proceso (comisiones dentro de su plazo de
// reclamo: se ven pero no se pueden pedir) y disponible para pedir.
export async function walletBalances(vendorStaffId, db = prisma) {
  const [sums, pending, holding] = await Promise.all([
    db.staffWalletEntry.groupBy({ by: ["currency"], where: { vendorStaffId }, _sum: { amount: true } }),
    db.staffPayoutRequest.groupBy({ by: ["currency"], where: { vendorStaffId, status: "PENDING" }, _sum: { amount: true } }),
    holdingByCurrency(vendorStaffId, db),
  ]);
  const currencies = [...new Set([...sums.map((s) => s.currency), ...pending.map((p) => p.currency)])].sort();
  return currencies.map((currency) => {
    const total = round2(sums.find((s) => s.currency === currency)?._sum.amount ?? 0);
    const reserved = round2(pending.find((p) => p.currency === currency)?._sum.amount ?? 0);
    const hold = holding.get(currency);
    const processing = round2(Math.max(0, hold?.amount ?? 0));
    return { currency, total, reserved, processing, releaseAt: processing > 0 ? hold.releaseAt : null, available: round2(Math.max(0, total - reserved - processing)) };
  });
}

// Bloquea la fila del usuario mientras se mueve su dinero: dos solicitudes a la vez no pueden gastar el mismo saldo.
export const lockStaff = (tx, vendorStaffId) => tx.$queryRaw`SELECT "id" FROM "VendorStaff" WHERE "id" = ${vendorStaffId} FOR UPDATE`;

export function moneyText(amount, currency) {
  return `${Number(amount).toLocaleString("es-CU", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${currency}`;
}
