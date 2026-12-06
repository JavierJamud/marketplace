import { prisma } from "../lib/prisma.js";
import { getAllPlanConfigs, getDefaultPlanKey, activePromo } from "../lib/planConfig.js";
import { notifyVendor, PLAN_BILLING_REF } from "../lib/notify.js";
import { logActivity } from "../lib/activityLog.js";
import { sendPlanBillingEmail } from "../lib/email.js";
import { env } from "../config/env.js";
import { getActivationSettings } from "./activation.service.js";
import { applyPlanDowngrade } from "./planDowngrade.service.js";

// Vencimiento del plan sin plan gratis (decisión del dueño, 2026-12-06): NO hay días de gracia.
//  - Avisos a 15, 7, 3 y 1 día antes, siempre con la fecha fija de vencimiento, y uno el mismo día.
//  - El día que vence, si no hay un pago aprobado que lo extienda, la tienda se suspende: deja de verse, pierde la insignia y todo
//    lo que daba el plan (applyPlanDowngrade) y su panel queda solo para pagar (planExpiredAt; middleware/requireVendorAccess.js).
//  - Volver es pagar de nuevo desde /vendedor/activar: el mismo recorrido de una tienda nueva (pago, revisión del equipo), pero
//    como su perfil ya está completo, sale apenas se aprueba.
// Un pago adelantado ya aprobado extiende nextPaymentDueDate desde la fecha de vencimiento (confirmSubscriptionRenewal), así que
// "pagos programados" no necesita otra tabla: este servicio solo mira la fecha vigente.
// Solo corre con el interruptor "sin plan gratis" encendido; apagado, siguen los avisos y bajas de siempre.
// Las tiendas con una suscripción de Stripe en curso las gobierna el webhook de Stripe, no este servicio.

const DAY_MS = 24 * 60 * 60 * 1000;
// Etapa del aviso según los días que faltan: 1 = a 15 días, 2 = a 7, 3 = a 3, 4 = a 1 día, 5 = el día del vencimiento.
const NOTICE_DAYS = [
  { stage: 1, days: 15 },
  { stage: 2, days: 7 },
  { stage: 3, days: 3 },
  { stage: 4, days: 1 },
];
export const POPUP_DAYS = 30;

const fmtDate = (d) => new Date(d).toLocaleDateString("es-CU", { day: "numeric", month: "long", year: "numeric", timeZone: "America/Havana" });

// Planes que se pagan: ni gratis ni "por WhatsApp" sin fecha. Los que no pagan no vencen.
async function paidPlanKeys() {
  return (await getAllPlanConfigs({ includeArchived: true })).filter((c) => !c.isFree).map((c) => c.planType);
}

function noticeFor(vendor, stage, planName) {
  const due = fmtDate(vendor.nextPaymentDueDate);
  const left = { 1: 15, 2: 7, 3: 3, 4: 1 }[stage];
  if (stage === 5) {
    return {
      email: "suspended",
      title: "Tu plan venció y tu tienda fue suspendida",
      body: `Hoy venció tu plan ${planName} (${due}). Tu tienda dejó de verse, se quitó la insignia y lo que daba el plan. Para volver, elige un plan y paga desde tu panel: apenas el equipo apruebe el pago, tu tienda sale otra vez.`,
    };
  }
  return {
    email: stage >= 3 ? "due" : "before",
    title: left === 1 ? `Tu plan ${planName} vence mañana` : `Tu plan ${planName} vence en ${left} días`,
    body: `Tu plan ${planName} vence el ${due}. Ese día, si no hay un pago aprobado, tu tienda se suspende, deja de verse y pierdes la insignia y las funciones del plan, sin días de gracia. Puedes pagar más meses desde Suscripción: se suman al final de lo que ya tienes, no pierdes ningún día.`,
  };
}

async function sendNotice(vendor, stage, planName) {
  const { title, body, email } = noticeFor(vendor, stage, planName);
  // El aviso en el panel dispara también el push y el WhatsApp (lib/notify.js): refCode PLAN_BILLING lo lleva a Suscripción.
  await prisma.vendorNotification.create({ data: { vendorId: vendor.id, type: "ADMIN_NOTICE", refCode: PLAN_BILLING_REF, title, body } }).catch(() => {});
  if (vendor.user?.email) await sendPlanBillingEmail(vendor, { title, message: body, stage: email, ctaHref: `${env.frontendUrl}${stage === 5 ? "/vendedor/activar" : "/vendedor/verificacion"}` }).catch(() => {});
}

// El día del vencimiento: sin pago que lo extienda, la tienda se suspende y pierde lo del plan.
async function expireVendor(vendor, planName, { reason: customReason, activityText } = {}) {
  const now = new Date();
  await applyPlanDowngrade(vendor.id, { source: "CRON_EXPIRATION", reason: customReason ?? `Venció tu plan ${planName} sin renovarlo.`, planChangeReason: "downgrade_unpaid" });
  const reason = customReason ?? `Venció el plan ${planName} sin renovar`;
  const fresh = await prisma.vendor.findUnique({ where: { id: vendor.id }, select: { status: true } });
  await prisma.$transaction([
    prisma.vendor.update({
      where: { id: vendor.id },
      data: {
        status: "SUSPENDED",
        suspendedAt: now,
        suspensionReason: reason,
        billingSuspendedAt: now,
        activationStatus: "AWAITING_PAYMENT",
        activationRequestedAt: now,
        planExpiredAt: now,
        nextPaymentDueDate: null,
        expiryNoticeDue: null,
        expiryNoticeStage: 0,
        unpaidNoticeStage: 0,
        inactivityDeleteAt: null,
        inactivityNoticeStage: 0,
        planChoiceDueAt: null,
        planChoiceNoticeStage: 0,
      },
    }),
    prisma.vendorStatusLog.create({ data: { vendorId: vendor.id, fromStatus: fresh?.status ?? vendor.status, toStatus: "SUSPENDED", reason, byAdminId: null } }),
  ]);
  logActivity({ actorId: vendor.userId, actorRole: "VENDOR", vendorId: vendor.id, action: "plan_expired", description: activityText ?? `Venció el plan ${planName} sin renovar: tienda suspendida, sin insignia ni funciones del plan.` });
}

// Una pasada completa (la corre el job cada hora). Devuelve cuántos avisos salieron y cuántas tiendas se suspendieron.
export async function runSubscriptionExpiry() {
  const stats = { notices: 0, expired: 0, skipped: 0 };
  if (!(await getActivationSettings()).required) return stats;
  const paid = await paidPlanKeys();
  if (!paid.length) return stats;
  const plans = new Map((await getAllPlanConfigs({ includeArchived: true })).map((c) => [c.planType, c.displayName]));
  const vendors = await prisma.vendor.findMany({
    where: {
      deletedAt: null,
      isBlocked: false,
      // Una tienda que un administrador suspendió a mano no se toca: si se le suspendiera por vencimiento, al pagar volvería sola y
      // se saltaría la decisión del administrador. Al reactivarla, si ya venció, se suspende en la hora siguiente.
      status: "ACTIVE",
      activationStatus: "ACTIVE",
      nextPaymentDueDate: { not: null },
      stripeSubscriptionId: null,
      planType: { in: paid },
      // Una prueba en curso la resuelve trialExpiry.job.js al terminar.
      OR: [{ trialEndsAt: null }, { trialEndsAt: { lte: new Date() } }],
    },
    include: { user: { select: { email: true } } },
  });
  const now = Date.now();
  for (const v of vendors) {
    const planName = plans.get(v.planType) ?? v.planType;
    const dueMs = new Date(v.nextPaymentDueDate).getTime();
    if (dueMs <= now) {
      await expireVendor(v, planName);
      // Con el plan ya perdido, el aviso se arma con la fecha en que vencía.
      await sendNotice({ ...v, nextPaymentDueDate: v.nextPaymentDueDate }, 5, planName);
      stats.expired++;
      continue;
    }
    // Otra fecha de vencimiento (pagó más meses): los avisos arrancan de nuevo para la fecha nueva.
    const sameDue = v.expiryNoticeDue && new Date(v.expiryNoticeDue).getTime() === dueMs;
    const sent = sameDue ? v.expiryNoticeStage : 0;
    const left = (dueMs - now) / DAY_MS;
    // El más cercano que ya toca: si el servidor estuvo parado, no manda los viejos de golpe, solo el que corresponde.
    const due = [...NOTICE_DAYS].reverse().find((n) => left <= n.days);
    if (!due || due.stage <= sent) {
      if (!sameDue) await prisma.vendor.update({ where: { id: v.id }, data: { expiryNoticeDue: v.nextPaymentDueDate, expiryNoticeStage: 0 } });
      continue;
    }
    await prisma.vendor.update({ where: { id: v.id }, data: { expiryNoticeDue: v.nextPaymentDueDate, expiryNoticeStage: due.stage } });
    await sendNotice(v, due.stage, planName);
    stats.notices++;
  }
  stats.choice = await runPlanChoiceWindow();
  return stats;
}

// --- Fecha única para elegir un plan (decisión del dueño, 2026-12-05) --------------------------------------------------------
// El admin pone una fecha (SiteSettings.planChoiceDeadline) y desde ese día TODA tienda necesita un plan de pago: las que están en el
// plan por defecto (Básico) y las pruebas gratis en curso. No son días por tienda: es la misma fecha para todas. Las que ya tienen un
// plan de pago siguen como están. Antes de la fecha reciben un aviso al anunciarla y a 15, 7, 3 y 1 día (panel, push, WhatsApp, correo)
// y un pop-up en el panel; ese día, sin un pago aprobado, se suspenden igual que un plan vencido: ocultas, sin insignia ni funciones, y
// su panel queda para pagar. Un pago ya enviado y en revisión del equipo la mantiene hasta que lo resuelva.
// Una prueba gratis que termina antes de la fecha pasa al plan por defecto y espera la misma fecha; sin fecha puesta, cae en
// SiteSettings.trialChoiceDays (7 por defecto) como red de seguridad.
const CHOICE_NOTICES = [
  { stage: 1, days: 15 },
  { stage: 2, days: 7 },
  { stage: 3, days: 3 },
  { stage: 4, days: 1 },
];
const stageFor = (left) => [...CHOICE_NOTICES].reverse().find((n) => left <= n.days)?.stage ?? 0;

async function choiceNotice(due, daysLeft, stage) {
  const when = fmtDate(due);
  await getAllPlanConfigs(); // deja leída la oferta de temporada para activePromo()
  const promo = activePromo();
  const promoText = promo ? ` Ahora tienes la ${promo.name}: pagando ${promo.minMonths} meses o más tienes un descuento especial.` : " Pagar varios meses juntos tiene descuento.";
  if (stage === 0) {
    return {
      title: `Cambio importante: elige tu plan antes del ${when}`,
      body: `Desde el ${when} todas las tiendas de Baznova necesitan un plan de pago activo. Elige tu plan y paga antes de esa fecha: si no hay un pago aprobado, tu tienda se suspende y deja de verse.${promoText}`,
      email: "before",
    };
  }
  if (stage === 9) {
    return {
      title: "Tu tienda fue suspendida: elige un plan para volver",
      body: `Terminó el plazo para elegir un plan (${when}) y no hubo un pago. Tu tienda dejó de verse. Para volver, elige un plan y paga desde tu panel: apenas el equipo apruebe el pago, tu tienda sale otra vez y tus datos siguen como estaban.`,
      email: "suspended",
    };
  }
  return {
    title: daysLeft === 1 ? "Mañana se acaba tu plazo para elegir un plan" : `Te quedan ${daysLeft} días para elegir un plan`,
    body: `Tienes hasta el ${when} para elegir un plan y pagar. Ese día, si no hay un pago aprobado, tu tienda se suspende y deja de verse.${promoText}`,
    email: stage >= 3 ? "due" : "before",
  };
}

async function sendChoiceNotice(vendor, due, daysLeft, stage) {
  const { title, body, email } = await choiceNotice(due, daysLeft, stage);
  await prisma.vendorNotification.create({ data: { vendorId: vendor.id, type: "ADMIN_NOTICE", refCode: PLAN_BILLING_REF, title, body } }).catch(() => {});
  if (vendor.user?.email) await sendPlanBillingEmail(vendor, { title, message: body, stage: email, ctaHref: `${env.frontendUrl}${stage === 9 ? "/vendedor/activar" : "/vendedor/verificacion"}` }).catch(() => {});
}

// Tiendas a las que les toca la fecha: visibles y activas, en el plan por defecto o en una prueba gratis que sigue corriendo (sin
// pago aprobado que la extienda), sin tarjeta en curso (esa la gobierna Stripe).
async function affectedWhere(now) {
  const defaultKey = await getDefaultPlanKey();
  return {
    deletedAt: null,
    isBlocked: false,
    status: "ACTIVE",
    activationStatus: "ACTIVE",
    stripeSubscriptionId: null,
    OR: [{ planType: defaultKey }, { trialEndsAt: { gt: now }, OR: [{ nextPaymentDueDate: null }, { nextPaymentDueDate: { lte: now } }] }],
  };
}

export async function getPlanChoiceDeadline() {
  const s = await prisma.siteSettings.findFirst({ select: { requirePaymentToActivate: true, planChoiceDeadline: true } });
  return s?.requirePaymentToActivate && s.planChoiceDeadline ? new Date(s.planChoiceDeadline) : null;
}

// Reparte la fecha a las tiendas que les toca y avisa. Idempotente: solo actúa sobre las que no la tienen todavía (o tienen otra, si el
// admin la movió). Con la fecha ya pasada no asigna a nadie nuevo: solo cierra a las que ya la tenían.
export async function syncPlanDeadline() {
  const stats = { assigned: 0 };
  const deadline = await getPlanChoiceDeadline();
  if (!deadline || deadline.getTime() <= Date.now()) return stats;
  const now = new Date();
  const { OR: affectedOr, ...affected } = await affectedWhere(now);
  const vendors = await prisma.vendor.findMany({
    where: { ...affected, AND: [{ OR: affectedOr }, { OR: [{ planChoiceDueAt: null }, { planChoiceDueAt: { not: deadline } }] }] },
    include: { user: { select: { email: true } } },
  });
  for (const v of vendors) {
    const left = (deadline.getTime() - now.getTime()) / DAY_MS;
    await prisma.vendor.update({ where: { id: v.id }, data: { planChoiceDueAt: deadline, planChoiceNoticeStage: stageFor(left) } });
    await sendChoiceNotice(v, deadline, Math.ceil(left), 0);
    stats.assigned++;
  }
  return stats;
}

// Lo llama trialExpiry.job.js justo después de pasar la tienda al plan por defecto. Devuelve la fecha límite, o null si no aplica.
export async function startPlanChoiceWindow(vendorId) {
  const site = await prisma.siteSettings.findFirst({ select: { requirePaymentToActivate: true, trialChoiceDays: true } });
  if (!site?.requirePaymentToActivate) return null;
  const vendor = await prisma.vendor.findUnique({ where: { id: vendorId }, include: { user: { select: { email: true } } } });
  if (!vendor || vendor.deletedAt || vendor.stripeSubscriptionId || vendor.planChoiceDueAt) return null;
  const global = await getPlanChoiceDeadline();
  const days = site.trialChoiceDays ?? 7;
  const due = global && global.getTime() > Date.now() ? global : new Date(Date.now() + days * DAY_MS);
  const left = (due.getTime() - Date.now()) / DAY_MS;
  await prisma.vendor.update({ where: { id: vendorId }, data: { planChoiceDueAt: due, planChoiceNoticeStage: stageFor(left) } });
  await sendChoiceNotice(vendor, due, Math.ceil(left), 0);
  return due;
}

export async function runPlanChoiceWindow() {
  const stats = { notices: 0, suspended: 0, cleared: 0, assigned: 0 };
  stats.assigned = (await syncPlanDeadline()).assigned;
  const now = Date.now();
  const vendors = await prisma.vendor.findMany({
    where: { planChoiceDueAt: { not: null }, deletedAt: null },
    include: { user: { select: { email: true } } },
  });
  const defaultKey = await getDefaultPlanKey();
  for (const v of vendors) {
    const dueMs = new Date(v.planChoiceDueAt).getTime();
    // Ya tiene un plan de pago vigente (el equipo aprobó su pago), tarjeta en curso o la tienda ya no está en esa situación: se cierra.
    const inTrial = v.trialEndsAt && new Date(v.trialEndsAt).getTime() > now;
    const paid = v.nextPaymentDueDate && new Date(v.nextPaymentDueDate).getTime() > now && v.planType !== defaultKey;
    if (paid || v.stripeSubscriptionId || v.status !== "ACTIVE" || v.activationStatus !== "ACTIVE" || (v.planType !== defaultKey && !inTrial)) {
      await prisma.vendor.update({ where: { id: v.id }, data: { planChoiceDueAt: null, planChoiceNoticeStage: 0 } });
      stats.cleared++;
      continue;
    }
    if (dueMs <= now) {
      // Pago enviado y esperando al equipo: no se suspende mientras no lo resuelva.
      const waiting = await prisma.subscriptionPayment.findFirst({ where: { vendorId: v.id, confirmedAt: null, claimedAt: { not: null } }, select: { id: true } });
      if (waiting) continue;
      await expireVendor(v, v.planType, {
        reason: "Terminó el plazo para elegir un plan, sin pago",
        activityText: "Terminó el plazo para elegir un plan: tienda suspendida.",
      });
      await sendChoiceNotice(v, v.planChoiceDueAt, 0, 9);
      stats.suspended++;
      continue;
    }
    const left = (dueMs - now) / DAY_MS;
    const due = [...CHOICE_NOTICES].reverse().find((n) => left <= n.days);
    if (due && due.stage > v.planChoiceNoticeStage) {
      await prisma.vendor.update({ where: { id: v.id }, data: { planChoiceNoticeStage: due.stage } });
      await sendChoiceNotice(v, v.planChoiceDueAt, due.days, due.stage);
      stats.notices++;
    }
  }
  return stats;
}
