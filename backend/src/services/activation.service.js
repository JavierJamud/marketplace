import { prisma } from "../lib/prisma.js";
import { getPlanConfig, recordPlanChange, recalcVendorProductQuota } from "../lib/planConfig.js";
import { notifyAdmins, notifyVendor, PLAN_BILLING_REF } from "../lib/notify.js";
import { notifyAdminActionNeeded } from "../lib/adminNotify.js";
import { logActivity } from "../lib/activityLog.js";
import { liftBillingSuspension } from "./planBilling.service.js";
import { transitionVendorVerification } from "./vendorVerification.service.js";
import { getTrialChecklist } from "./trialEligibility.service.js";
import { notifyVerificationEvent } from "./verificationNotify.service.js";

// Activación de tiendas nuevas por su primer pago (decisión del dueño, 2026-12-05: no hay plan gratis).
//
// Una tienda nueva nace AWAITING_PAYMENT: oculta al público y sin pedidos (usa la misma suspensión que ya cierra una tienda
// por falta de pago: status SUSPENDED + billingSuspendedAt), pero su dueño entra al panel para prepararla y para pagar.
// Cuando envía el pago ("Ya pagué" con transferencia, o el pago con tarjeta que Stripe confirma) pasa a IN_REVIEW y se avisa
// al equipo. Cuando el equipo aprueba, la tienda pasa a ACTIVE y la vigencia corre desde ese momento, hasta una fecha fija.
// Todo se apoya en SubscriptionPayment (el mismo pago de renovación de siempre), así no hay dos caminos de cobro.

const HOUR_MS = 60 * 60 * 1000;
export const REMINDER_FIRST_HOURS = 2;

export async function getActivationSettings() {
  const s = await prisma.siteSettings.findFirst({ select: { requirePaymentToActivate: true, activationReviewHours: true } });
  return { required: !!s?.requirePaymentToActivate, reviewHours: s?.activationReviewHours ?? 24 };
}

// Meses de calendario: pagar 3 meses el 31 de enero vence el 30 de abril, no un número de días fijo. Es lo que se muestra
// como "vigente hasta".
export function addCalendarMonths(from, months) {
  const d = new Date(from);
  const day = d.getDate();
  d.setDate(1);
  d.setMonth(d.getMonth() + months);
  const last = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
  d.setDate(Math.min(day, last));
  return d;
}

export const isPendingActivation = (vendor) => !!vendor?.activationStatus && vendor.activationStatus !== "ACTIVE";

// Datos con los que nace una tienda cuando el pago previo está exigido.
export function awaitingVendorData(now = new Date()) {
  return {
    activationStatus: "AWAITING_PAYMENT",
    activationRequestedAt: now,
    status: "SUSPENDED",
    suspendedAt: now,
    suspensionReason: "Esperando el pago del plan",
    billingSuspendedAt: now,
  };
}

const fmtDate = (d) => new Date(d).toLocaleDateString("es-CU", { day: "numeric", month: "long", year: "numeric" });

// El vendedor envió su pago (comprobante o tarjeta cobrada): pasa a revisión y se avisa al equipo. Si no es una tienda sin
// activar (es una renovación), no hace nada.
export async function onPaymentSent(vendorId, payment) {
  const vendor = await prisma.vendor.findUnique({ where: { id: vendorId }, select: { id: true, companyName: true, activationStatus: true } });
  if (!vendor || vendor.activationStatus === "ACTIVE") return false;
  await prisma.vendor.update({ where: { id: vendorId }, data: { activationStatus: "IN_REVIEW" } });
  await prisma.subscriptionPayment.update({ where: { id: payment.id }, data: { reviewReminderStage: 0, rejectedAt: null, rejectReason: null } });
  const plan = await getPlanConfig(payment.planType);
  void notifyAdmins({
    category: "vendors",
    title: "Pago nuevo por revisar",
    body: `${vendor.companyName} envió el pago de ${plan?.displayName ?? "su plan"} (${payment.months} ${payment.months === 1 ? "mes" : "meses"}). Su tienda no se activa hasta que lo apruebes.`,
    url: "/admin/activaciones",
    tag: `activation-${vendorId}`,
  }).catch(() => {});
  return true;
}

// Datos obligatorios que aún faltan en el perfil de la tienda (los mismos de "Requisitos para la verificación"). Regla del
// dueño (2026-12-06): una tienda nunca sale al público ni recibe insignia con el perfil incompleto, porque esos datos son los que
// hacen que el cliente confíe en ella. Los productos no cuentan: son otra regla (la tienda se ve solo con uno a la vista).
export async function profileMissing(vendorId) {
  return (await getTrialChecklist(vendorId)).filter((i) => !i.done);
}

// El equipo aprobó el pago. Si el perfil está completo la tienda sale ya (goLive) y la vigencia corre desde este momento; si
// falta algo, el pago queda aprobado, la tienda sigue oculta (AWAITING_PROFILE) y la vigencia empieza cuando complete los datos,
// para que no pierda días pagados mientras los completa.
export async function activateFromPayment(payment, actorId) {
  const vendor = payment.vendor;
  const now = new Date();
  await prisma.subscriptionPayment.update({ where: { id: payment.id }, data: { confirmedAt: now, confirmedById: actorId } });
  const missing = await profileMissing(vendor.id);
  if (missing.length) {
    await prisma.vendor.update({ where: { id: vendor.id }, data: { activationStatus: "AWAITING_PROFILE", unpaidNoticeStage: 0 } });
    logActivity({
      actorId,
      actorRole: "ADMIN",
      vendorId: vendor.id,
      action: "store_payment_approved_profile_pending",
      description: `Aprobó el primer pago; la tienda sigue oculta hasta completar: ${missing.map((m) => m.label).join(", ")}`,
    });
    const body = `Aprobamos tu pago. Para que tu tienda salga al público completa estos datos: ${missing.map((m) => m.label).join(", ")}. Tu plan empieza a contar cuando los completes, así no pierdes ningún día.`;
    await prisma.vendorNotification.create({ data: { vendorId: vendor.id, type: "ADMIN_NOTICE", title: "Pago aprobado: completa tu tienda", body } }).catch(() => {});
    void notifyVendor(vendor.id, { category: "account", whatsappKind: "VENDOR:subscription", title: "Pago aprobado: completa tu tienda", body, url: "/vendedor/completar", tag: `activation-profile-${vendor.id}` }).catch(() => {});
    return { periodEnd: null, planPending: null, awaitingProfile: missing.map((m) => m.label) };
  }
  const result = await goLive(payment.id, actorId);
  return { ...result, awaitingProfile: null };
}

// La tienda sale al público: la vigencia corre desde ahora hasta una fecha fija, se aplica el plan (con insignia si lo da) y se
// quita la suspensión que la mantenía oculta.
async function goLive(paymentId, actorId) {
  const payment = await prisma.subscriptionPayment.findUnique({ where: { id: paymentId }, include: { vendor: { include: { user: { select: { email: true } } } } } });
  const vendor = payment.vendor;
  const now = new Date();
  const periodEnd = addCalendarMonths(now, payment.months);
  const plan = await getPlanConfig(payment.planType);

  await prisma.subscriptionPayment.update({ where: { id: payment.id }, data: { periodStart: now, periodEnd } });
  // El estado va aparte del plan: el perfil ya está completo, pero la insignia pide además la revisión de los documentos.
  await prisma.vendor.update({
    where: { id: vendor.id },
    data: { activationStatus: "ACTIVE", activatedAt: now, planExpiredAt: null, planDowngradeAt: null, planDowngradeReason: null, inactivityDeleteAt: null, inactivityNoticeStage: 0 },
  });
  // Sin plan gratis el vencimiento lo gobierna subscriptionExpiry.service.js (avisos a 15, 7, 3 y 1 día y suspensión el mismo día).
  const cycle = { nextPaymentDueDate: periodEnd, trialEndsAt: null, billingNoticeStage: null, billingNoticeDue: null, expiryNoticeDue: periodEnd, expiryNoticeStage: 0, planChoiceDueAt: null, planChoiceNoticeStage: 0 };

  let planPending = null;
  if (plan?.grantsBadge) {
    const result = await transitionVendorVerification(vendor.id, "VERIFIED", {
      reason: "Primer pago aprobado.",
      actorId,
      source: "ADMIN_ACTION",
      extraData: { planType: payment.planType, ...cycle },
      planChangeReason: "payment_confirmed",
    });
    if (result.pendingMissing) planPending = result.pendingMissing.map((m) => m.label);
  } else {
    await prisma.$transaction(async (tx) => {
      await tx.vendor.update({ where: { id: vendor.id }, data: { planType: payment.planType, ...cycle } });
      if (payment.planType !== vendor.planType) await recordPlanChange(tx, { vendorId: vendor.id, fromPlan: vendor.planType, toPlan: payment.planType, reason: "payment_confirmed", actorId });
    });
    await recalcVendorProductQuota(vendor.id);
  }
  await liftBillingSuspension(vendor.id, "Pago aprobado: tienda activada");

  logActivity({
    actorId: actorId ?? vendor.userId,
    actorRole: actorId ? "ADMIN" : "VENDOR",
    vendorId: vendor.id,
    action: "store_activated",
    description: `Tienda activada con el pago aprobado (${payment.months} ${payment.months === 1 ? "mes" : "meses"}, vigente hasta ${fmtDate(periodEnd)})`,
  });
  const body = `Tu tienda ya está activa. Tu plan está vigente hasta el ${fmtDate(periodEnd)}.${planPending ? ` Para activar las funciones y la insignia de tu plan completa: ${planPending.join(", ")}.` : ""}`;
  await notifyVerificationEvent({ ...vendor }, "SUBSCRIPTION_RENEWAL_CONFIRMED", { notes: `hasta el ${fmtDate(periodEnd)}` }).catch(() => {});
  void notifyVendor(vendor.id, { category: "account", whatsappKind: "VENDOR:subscription", title: "Tu tienda ya está activa", body, url: "/vendedor", tag: `activation-ok-${vendor.id}` }).catch(() => {});
  return { periodEnd, planPending };
}

// La tienda completó sus datos: si estaba esperando solo eso (pago aprobado, AWAITING_PROFILE), sale al público y su plan
// empieza a contar. Se llama desde los mismos puntos que activan los planes pendientes (guardar perfil, logo, enviar documentos).
export async function activateWhenProfileComplete(vendorId) {
  const vendor = await prisma.vendor.findUnique({ where: { id: vendorId }, select: { activationStatus: true, deletedAt: true } });
  if (vendor?.activationStatus !== "AWAITING_PROFILE" || vendor.deletedAt) return false;
  if ((await profileMissing(vendorId)).length) return false;
  const payment = await prisma.subscriptionPayment.findFirst({ where: { vendorId, confirmedAt: { not: null }, periodStart: null }, orderBy: { confirmedAt: "desc" }, select: { id: true, confirmedById: true } });
  if (!payment) return false;
  await goLive(payment.id, payment.confirmedById);
  return true;
}

// El equipo rechazó el pago: se devuelve al vendedor con el motivo para que lo corrija y lo reenvíe (conserva el plan y los
// meses elegidos; no pierde nada).
export async function rejectPayment(payment, actorId, reason) {
  const vendor = payment.vendor;
  const now = new Date();
  await prisma.subscriptionPayment.update({ where: { id: payment.id }, data: { claimedAt: null, rejectedAt: now, rejectReason: reason, takenById: null, takenAt: null, reviewReminderStage: 0 } });
  // Una tienda nueva recupera sus días para pagar al ser rechazada (el rechazo no le quita tiempo); la que venció sigue en lo suyo.
  if (vendor.activationStatus === "IN_REVIEW") await prisma.vendor.update({ where: { id: vendor.id }, data: { activationStatus: "AWAITING_PAYMENT", ...(vendor.activatedAt || vendor.planExpiredAt ? {} : { activationRequestedAt: now, unpaidNoticeStage: 0 }) } });
  logActivity({ actorId, actorRole: "ADMIN", vendorId: vendor.id, action: "store_payment_rejected", description: `Rechazó el pago de la tienda: ${reason}` });
  const title = "No pudimos aprobar tu pago";
  const body = `${reason} Corrige el pago y envíalo de nuevo desde Suscripción: no pierdes el plan ni los meses que elegiste.`;
  await prisma.vendorNotification.create({ data: { vendorId: vendor.id, type: "ADMIN_NOTICE", refCode: PLAN_BILLING_REF, title, body } }).catch(() => {});
  void notifyVendor(vendor.id, { category: "account", whatsappKind: "VENDOR:subscription", title, body, url: "/vendedor/verificacion", tag: `activation-no-${vendor.id}` }).catch(() => {});
}

// Cada 15 minutos: un pago sin revisar avisa a todos los admins a las 2 horas y otra vez al cumplirse el plazo prometido.
export async function runActivationReminders() {
  // Red de seguridad: una tienda que completó sus datos por un camino que no avisó (importación, el propio admin) sale igual.
  for (const { id } of await prisma.vendor.findMany({ where: { activationStatus: "AWAITING_PROFILE", deletedAt: null }, select: { id: true } })) await activateWhenProfileComplete(id).catch(() => false);
  const { reviewHours } = await getActivationSettings();
  const now = Date.now();
  const waiting = await prisma.subscriptionPayment.findMany({
    where: { confirmedAt: null, claimedAt: { not: null }, vendor: { activationStatus: "IN_REVIEW", deletedAt: null } },
    include: { vendor: { select: { id: true, companyName: true } } },
  });
  let sent = 0;
  for (const p of waiting) {
    const waited = now - new Date(p.claimedAt).getTime();
    const stage = waited >= reviewHours * HOUR_MS ? 2 : waited >= REMINDER_FIRST_HOURS * HOUR_MS ? 1 : 0;
    if (stage <= p.reviewReminderStage) continue;
    await prisma.subscriptionPayment.update({ where: { id: p.id }, data: { reviewReminderStage: stage } });
    const hours = Math.floor(waited / HOUR_MS);
    await notifyAdminActionNeeded(
      stage === 2 ? "Pago vencido de revisar" : "Pago sin revisar",
      `${p.vendor.companyName} lleva ${hours} ${hours === 1 ? "hora" : "horas"} esperando que apruebes su pago${stage === 2 ? `: ya pasó el plazo de ${reviewHours} h prometido` : ""}.`,
      p.vendor.id,
      { url: "/admin/activaciones" }
    ).catch(() => {});
    sent++;
  }
  return { waiting: waiting.length, sent };
}
