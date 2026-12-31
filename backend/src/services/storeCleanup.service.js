import { prisma } from "../lib/prisma.js";
import { PLAN_BILLING_REF } from "../lib/notify.js";
import { sendPlanBillingEmail } from "../lib/email.js";
import { finalizeUserDeletion } from "../lib/accountDeletion.js";
import { notifyAdminActionNeeded } from "../lib/adminNotify.js";
import { env } from "../config/env.js";

// Limpieza diaria de cuentas (sin plan gratis, decisión del dueño 2026-12-06):
//  - Cuenta que se registró y nunca pagó: recordatorios al día 1, 3, 7, 10 y 13 y, a los 14 días (configurable), se elimina sola.
//    Una tienda que ya envió su pago (en revisión) o ya estuvo activa no entra aquí.
//  - Pago aprobado pero tienda incompleta: recordatorios a 1, 3, 7, 14 y 30 días con lo que le falta. No se elimina: ya pagó.
// La eliminación por inactividad (3 meses) está en jobs/vendorLifecycle.job.js.

const DAY_MS = 24 * 60 * 60 * 1000;
const UNPAID_REMINDER_DAYS = [1, 3, 7, 10, 13];
const PROFILE_REMINDER_DAYS = [1, 3, 7, 14, 30];

const fmtDate = (d) => new Date(d).toLocaleDateString("es-CU", { day: "numeric", month: "long", year: "numeric", timeZone: "America/Havana" });

async function setupPending(vendorId) {
  const { profileMissing } = await import("./activation.service.js");
  return (await profileMissing(vendorId)).length > 0;
}

async function notice(vendor, { title, body, stage = "before", url = "/vendedor/activar", ctaLabel }) {
  await prisma.vendorNotification.create({ data: { vendorId: vendor.id, type: "ADMIN_NOTICE", refCode: PLAN_BILLING_REF, title, body } }).catch(() => {});
  if (vendor.user?.email) await sendPlanBillingEmail(vendor, { title, message: body, stage, ctaHref: `${env.frontendUrl}${url}`, ctaLabel }).catch(() => {});
}

export async function cleanUnpaidAccounts() {
  const stats = { reminders: 0, deleted: 0 };
  const site = await prisma.siteSettings.findFirst({ select: { requirePaymentToActivate: true, unpaidAccountDeleteDays: true } });
  if (!site?.requirePaymentToActivate) return stats;
  const limit = site.unpaidAccountDeleteDays ?? 14;
  const vendors = await prisma.vendor.findMany({
    where: { deletedAt: null, isBlocked: false, activationStatus: "AWAITING_PAYMENT", activatedAt: null, planExpiredAt: null, activationRequestedAt: { not: null } },
    include: { user: { select: { email: true } } },
  });
  const now = Date.now();
  for (const v of vendors) {
    const age = (now - new Date(v.activationRequestedAt).getTime()) / DAY_MS;
    const deleteOn = new Date(new Date(v.activationRequestedAt).getTime() + limit * DAY_MS);
    if (age >= limit) {
      await notice(v, { title: "Tu cuenta se eliminó", body: `Pasaron ${limit} días sin pagar un plan y tu cuenta de ${v.companyName} se eliminó. Si fue un error, escríbenos y el equipo lo revisa.`, stage: "suspended", url: "/contacto" });
      await finalizeUserDeletion(v.userId, { source: "UNPAID", reason: `${limit} días sin pagar el primer plan` });
      await notifyAdminActionNeeded(`Cuenta eliminada por no pagar: ${v.companyName}`, `${v.companyName} se registró hace ${limit} días y nunca pagó, así que se eliminó sola. Está en Tiendas > Eliminadas.`).catch(() => {});
      stats.deleted++;
      continue;
    }
    const stage = UNPAID_REMINDER_DAYS.filter((d) => d < limit).reduce((acc, d, i) => (age >= d ? i + 1 : acc), 0);
    if (stage <= v.unpaidNoticeStage) continue;
    const left = Math.max(1, Math.ceil(limit - age));
    await notice(v, {
      title: left === 1 ? "Tu cuenta se elimina mañana si no pagas" : `Tu tienda aún no está activa: te quedan ${left} días`,
      body: `${(await setupPending(v.id)) ? `Termina de configurar ${v.companyName}, elige tu plan y paga para activarla.` : `Elige tu plan y paga para activar ${v.companyName}.`} Si no lo haces antes del ${fmtDate(deleteOn)}, tu cuenta se elimina. Mientras tanto nadie ve tu tienda.`,
      stage: left <= 3 ? "due" : "before",
      url: "/vendedor",
      ctaLabel: "Terminar y activar mi tienda",
    });
    await prisma.vendor.update({ where: { id: v.id }, data: { unpaidNoticeStage: stage } });
    stats.reminders++;
  }
  return stats;
}

export async function remindAwaitingProfile() {
  let reminders = 0;
  const vendors = await prisma.vendor.findMany({ where: { deletedAt: null, activationStatus: "AWAITING_PROFILE" }, include: { user: { select: { email: true } } } });
  const { profileMissing } = await import("./activation.service.js");
  for (const v of vendors) {
    const paid = await prisma.subscriptionPayment.findFirst({ where: { vendorId: v.id, confirmedAt: { not: null }, periodStart: null }, orderBy: { confirmedAt: "desc" }, select: { confirmedAt: true } });
    if (!paid) continue;
    const age = (Date.now() - new Date(paid.confirmedAt).getTime()) / DAY_MS;
    const stage = PROFILE_REMINDER_DAYS.reduce((acc, d, i) => (age >= d ? i + 1 : acc), 0);
    if (stage <= v.unpaidNoticeStage) continue;
    const missing = await profileMissing(v.id);
    if (!missing.length) continue;
    await notice(v, {
      title: "Tu pago está aprobado: completa tu tienda para que salga",
      body: `Tu tienda aún no se ve. Te falta: ${missing.map((m) => m.label).join(", ")}. Tu plan empieza a contar cuando los completes, así no pierdes ningún día.`,
      url: "/vendedor/completar",
      ctaLabel: "Completar mi tienda",
    });
    await prisma.vendor.update({ where: { id: v.id }, data: { unpaidNoticeStage: stage } });
    reminders++;
  }
  return reminders;
}

// Tienda nueva con el pago guardado y datos devueltos que no ha corregido: recordatorios en los mismos días. No se elimina: ya pagó.
export async function remindNeedsFixes() {
  let reminders = 0;
  const vendors = await prisma.vendor.findMany({ where: { deletedAt: null, activationStatus: "NEEDS_FIXES" }, include: { user: { select: { email: true } } } });
  for (const v of vendors) {
    const returned = await prisma.activityLog.findFirst({ where: { vendorId: v.id, action: "store_data_returned" }, orderBy: { createdAt: "desc" }, select: { createdAt: true } });
    if (!returned) continue;
    const age = (Date.now() - new Date(returned.createdAt).getTime()) / DAY_MS;
    const stage = PROFILE_REMINDER_DAYS.reduce((acc, d, i) => (age >= d ? i + 1 : acc), 0);
    if (stage <= v.unpaidNoticeStage) continue;
    await notice(v, {
      title: "Tu tienda espera que corrijas unos datos",
      body: `Tu pago está guardado, pero ${v.companyName} no se activa hasta que corrijas esto: ${v.activationFixReason ?? "los datos que te devolvimos"} Corrígelo en tu panel y toca Enviar a revisión.`,
      stage: "fixes",
      url: "/vendedor",
      ctaLabel: "Corregir mis datos",
    });
    await prisma.vendor.update({ where: { id: v.id }, data: { unpaidNoticeStage: stage } });
    reminders++;
  }
  return reminders;
}

export async function runStoreCleanup() {
  const unpaid = await cleanUnpaidAccounts();
  const profile = await remindAwaitingProfile();
  const fixes = await remindNeedsFixes();
  console.log(`[storeCleanup] sin pago: avisos=${unpaid.reminders} eliminadas=${unpaid.deleted}; perfil pendiente: avisos=${profile}; datos por corregir: avisos=${fixes}`);
  return { unpaid, profile, fixes };
}
