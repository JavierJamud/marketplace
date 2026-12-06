import { prisma } from "../lib/prisma.js";
import { logActivity } from "../lib/activityLog.js";
import { PLAN_BILLING_REF } from "../lib/notify.js";
import { addCalendarMonths } from "./activation.service.js";

// Política de reembolso de los meses prepagados (la misma que ve el público en /reembolsos):
//  1. Pago sin empezar (pago aprobado a la espera de que la tienda complete sus datos, o programado para después de lo que ya
//     tiene): se devuelve completo.
//  2. Arrepentimiento: dentro de las primeras 48 horas desde que empezó el plan y sin pedidos recibidos, se devuelve completo.
//  3. Después: el mes en curso y los meses ya empezados no se devuelven, y se cobran al precio mensual SIN descuento por meses.
//     Se devuelve el resto: pagado menos (meses empezados x precio mensual de lista). Nunca menos de cero.
//  4. Sin reembolso si la tienda fue suspendida o eliminada por incumplir los términos, ni de un plan ya vencido.
// El monto lo propone este cálculo y el equipo lo puede ajustar (hacia abajo) al registrarlo. La devolución en sí se hace por la
// misma vía del pago: Stripe (el equipo la hace en Stripe) o transferencia a la cuenta que la tienda indicó al pagar.
export const REFUND_WINDOW_HOURS = 48;
const HOUR_MS = 60 * 60 * 1000;
const round2 = (n) => Math.round(n * 100) / 100;

export async function quoteRefund(payment, now = new Date()) {
  const base = { paymentId: payment.id, currency: payment.currency, paid: payment.amount != null ? Number(payment.amount) : null, months: payment.months };
  const no = (reason) => ({ ...base, refundable: false, amount: 0, rule: "none", reason });
  if (!payment.confirmedAt) return no("El pago todavía no está aprobado.");
  if (payment.refundedAt) return no("Este pago ya se reembolsó.");
  const paid = Number(payment.amount ?? 0);
  if (!paid) return no("El pago no tiene monto registrado (activación a mano): no hay nada que devolver.");
  const vendor = await prisma.vendor.findUnique({ where: { id: payment.vendorId }, select: { isBlocked: true, deletedAt: true, status: true, suspensionReason: true, planExpiredAt: true } });
  if (vendor?.deletedAt) return no("La tienda fue eliminada.");
  if (vendor?.isBlocked) return no("La tienda está bloqueada por incumplir los términos: no hay reembolso.");

  // 1. Sin empezar.
  if (!payment.periodStart || payment.periodStart > now) {
    return { ...base, refundable: true, amount: paid, rule: payment.periodStart ? "scheduled" : "not_started", reason: payment.periodStart ? "Es un pago programado: todavía no empezó, se devuelve completo." : "El plan todavía no empezó (la tienda no completó sus datos): se devuelve completo." };
  }
  const end = payment.periodEnd ? new Date(payment.periodEnd) : addCalendarMonths(payment.periodStart, payment.months);
  if (end <= now) return no("Este plan ya terminó: lo pagado ya se usó.");

  // 2. Arrepentimiento.
  const hours = (now.getTime() - new Date(payment.periodStart).getTime()) / HOUR_MS;
  const orders = await prisma.order.count({ where: { vendorId: payment.vendorId, createdAt: { gte: payment.periodStart } } });
  if (hours <= REFUND_WINDOW_HOURS && orders === 0) {
    return { ...base, refundable: true, amount: paid, rule: "window", reason: `Dentro de las primeras ${REFUND_WINDOW_HOURS} horas y sin pedidos recibidos: se devuelve completo.` };
  }

  // 3. Meses prepagados que no empezaron.
  const pct = payment.discountPercent ?? 0;
  const monthly = round2(paid / (payment.months * (1 - pct / 100)));
  let used = 0;
  while (used < payment.months && addCalendarMonths(payment.periodStart, used) <= now) used++;
  const unused = payment.months - used;
  if (unused <= 0) return no("Ya empezó el último mes pagado: no queda nada por devolver.");
  const amount = Math.max(0, Math.min(paid, round2(paid - used * monthly)));
  if (amount <= 0) return no("Con los meses ya usados a precio de lista no queda saldo por devolver.");
  return {
    ...base,
    refundable: true,
    amount,
    rule: "unused_months",
    usedMonths: used,
    unusedMonths: unused,
    monthlyListPrice: monthly,
    reason: `${used} ${used === 1 ? "mes ya empezó" : "meses ya empezaron"} (a ${monthly.toLocaleString("es-CU")} ${payment.currency} cada uno, sin descuento) y quedan ${unused} sin empezar.`,
  };
}

// Registra la devolución y termina el plan en la fecha que corresponde. No mueve dinero: eso se hace por la vía del pago.
export async function applyRefund(payment, { amount, note, actorId }) {
  const quote = await quoteRefund(payment);
  if (!quote.refundable) return { ok: false, error: quote.reason };
  const paid = Number(payment.amount);
  if (!(amount > 0) || amount > paid) return { ok: false, error: `El monto debe estar entre 0 y ${paid} ${payment.currency}.` };
  const now = new Date();
  await prisma.subscriptionPayment.update({ where: { id: payment.id }, data: { refundedAt: now, refundAmount: amount, refundNote: note ?? null, refundedById: actorId } });

  // El plan termina donde corresponde: al instante si se devolvió todo lo empezado, o al final del último mes ya usado.
  let newDue = now;
  if (quote.rule === "scheduled") newDue = new Date(payment.periodStart);
  else if (quote.rule === "unused_months") newDue = addCalendarMonths(payment.periodStart, quote.usedMonths);
  const vendor = await prisma.vendor.findUnique({ where: { id: payment.vendorId }, select: { id: true, activationStatus: true, nextPaymentDueDate: true } });
  if (quote.rule === "not_started") {
    // Aprobado pero nunca empezó: vuelve a esperar un pago.
    await prisma.vendor.update({ where: { id: vendor.id }, data: { activationStatus: "AWAITING_PAYMENT", activationRequestedAt: now, unpaidNoticeStage: 0 } });
  } else {
    const due = vendor.nextPaymentDueDate && new Date(vendor.nextPaymentDueDate) < newDue ? vendor.nextPaymentDueDate : newDue;
    await prisma.vendor.update({ where: { id: vendor.id }, data: { nextPaymentDueDate: due, expiryNoticeDue: due, expiryNoticeStage: 0 } });
  }
  logActivity({
    actorId,
    actorRole: "ADMIN",
    vendorId: payment.vendorId,
    action: "subscription_refund",
    description: `Registró un reembolso de ${amount.toLocaleString("es-CU")} ${payment.currency} (${quote.reason})`,
  });
  const title = "Registramos tu reembolso";
  const body = `Te devolvemos ${amount.toLocaleString("es-CU")} ${payment.currency} por tu pago. ${quote.rule === "unused_months" ? "Tu plan sigue hasta el final del último mes ya empezado." : "Tu plan termina ahora."} La devolución llega por la misma vía con la que pagaste.`;
  await prisma.vendorNotification.create({ data: { vendorId: payment.vendorId, type: "ADMIN_NOTICE", refCode: PLAN_BILLING_REF, title, body } }).catch(() => {});
  return { ok: true, quote, newDue };
}
