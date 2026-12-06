import { prisma } from "../lib/prisma.js";
import { AppError } from "../utils/AppError.js";
import { logActivity } from "../lib/activityLog.js";

// "Ver completo": entrega el número de cuenta o tarjeta de origen de un pago en CUP y lo deja anotado (quién, de qué pago, cuándo).
// El soporte también puede pedirlo; en el registro sale con su nivel (lib/activityLog.js).
async function reveal(req, res, { vendorId, number, source, refId }) {
  if (!number) throw new AppError("Este pago no tiene número de cuenta o tarjeta guardado.", 404);
  await logActivity({
    actorId: req.user.id,
    actorRole: "ADMIN",
    vendorId,
    action: "PAYER_ACCOUNT_VIEWED",
    description: "Vio el número completo de cuenta o tarjeta de un pago",
    meta: { source, refId, level: req.user.adminLevel ?? "ADMIN" },
  });
  res.set("Cache-Control", "no-store");
  res.json({ payerAccountNumber: number });
}

export async function revealPaymentAccount(req, res) {
  const p = await prisma.subscriptionPayment.findUnique({ where: { id: req.params.id }, select: { id: true, vendorId: true, payerAccountNumber: true } });
  if (!p) throw new AppError("Pago no encontrado.", 404);
  return reveal(req, res, { vendorId: p.vendorId, number: p.payerAccountNumber, source: "SubscriptionPayment", refId: p.id });
}

// Por tienda: la solicitud de verificación vigente de esa tienda (la misma que lista Admin > Verificaciones).
export async function revealVerificationAccount(req, res) {
  const v = await prisma.verificationRequest.findUnique({ where: { vendorId: req.params.vendorId }, select: { id: true, vendorId: true, payerAccountNumber: true } });
  if (!v) throw new AppError("Solicitud no encontrada.", 404);
  return reveal(req, res, { vendorId: v.vendorId, number: v.payerAccountNumber, source: "VerificationRequest", refId: v.id });
}
