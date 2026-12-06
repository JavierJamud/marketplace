import { z } from "zod";
import { prisma } from "../lib/prisma.js";
import { AppError } from "../utils/AppError.js";
import { applyRefund, quoteRefund } from "../services/refund.service.js";
import { withMaskedAccount } from "../lib/payerMask.js";

// Pagos de suscripción ya aprobados y sus reembolsos (Admin > Suscripciones > Pagos y reembolsos). El pago lleva guardados los datos
// que dio la tienda al pagar (nombre, cuenta o tarjeta de origen, teléfono, comprobante) y, si fue con tarjeta, las referencias de
// Stripe, donde queda el resto: así el equipo puede devolver el dinero por la misma vía.
const PAYMENT_SELECT = {
  id: true, vendorId: true, paymentMethod: true, months: true, amount: true, currency: true, planType: true, discountPercent: true,
  payerName: true, payerAccountNumber: true, payerPhone: true, payerCardLast4: true, proofUrl: true,
  stripePaymentIntentId: true, stripeCheckoutSessionId: true, stripeInvoiceId: true,
  claimedAt: true, confirmedAt: true, periodStart: true, periodEnd: true, note: true,
  refundedAt: true, refundAmount: true, refundNote: true,
  vendor: { select: { id: true, companyName: true, logoUrl: true, color: true } },
  plan: { select: { displayName: true } },
};

export async function listConfirmedPayments(req, res) {
  const q = String(req.query.q ?? "").trim();
  const payments = await prisma.subscriptionPayment.findMany({
    where: { confirmedAt: { not: null }, ...(q ? { vendor: { companyName: { contains: q, mode: "insensitive" } } } : {}) },
    select: PAYMENT_SELECT,
    orderBy: { confirmedAt: "desc" },
    take: 60,
  });
  res.json({ payments: payments.map(({ plan, ...p }) => ({ ...withMaskedAccount(p), planName: plan?.displayName ?? null })) });
}

async function loadPayment(id) {
  const payment = await prisma.subscriptionPayment.findUnique({ where: { id } });
  if (!payment) throw new AppError("Pago no encontrado.", 404);
  return payment;
}

export async function getRefundQuote(req, res) {
  res.json({ quote: await quoteRefund(await loadPayment(req.params.id)) });
}

const refundSchema = z.object({ amount: z.number().positive("El monto debe ser mayor que cero."), note: z.string().trim().min(3, "Escribe la referencia de la devolución (al menos 3 caracteres).").max(300) });

export async function refundPayment(req, res) {
  const { amount, note } = refundSchema.parse(req.body ?? {});
  const payment = await loadPayment(req.params.id);
  const result = await applyRefund(payment, { amount, note, actorId: req.user.id });
  if (!result.ok) throw new AppError(result.error, 409);
  res.json({ ok: true, quote: result.quote, planEndsAt: result.newDue });
}
