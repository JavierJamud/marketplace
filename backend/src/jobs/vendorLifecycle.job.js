import cron from "node-cron";
import { prisma } from "../lib/prisma.js";
import { sendVendorInactivityReminderEmail, sendVendorWinbackEmail } from "../lib/email.js";
import { enqueueVendorInactivity } from "../whatsapp/outbox.js";
import { finalizeUserDeletion } from "../lib/accountDeletion.js";
import { unsubscribeUrl, canSendMarketingEmail, markMarketingEmailSent } from "../lib/marketingEmail.js";
import { filterVisibleStoreOffers, publicStoreOfferWhere } from "../lib/storeOfferVisibility.js";
import { currencyLabel } from "../lib/catalog.js";
import { sendVendorFinalInactivityEmail } from "../lib/email.js";
import { esc } from "../templates/_shared.js";
import { notifyAdminActionNeeded } from "../lib/adminNotify.js";
import { env } from "../config/env.js";

// Bloque 62 (pedido explícito): primer cron real de este proyecto — todo lo
// que antes era "tiempo real" (ver comentarios de offers.controller.js/
// storeOffers.controller.js sobre expiración perezosa) sigue así; esto es
// genuinamente nuevo porque no hay ningún evento del cliente que dispare
// "ya pasaron 7/90 días sin loguearte" — solo el paso del tiempo puede.
// Corre una vez al día (ver startVendorLifecycleJob) en 3 pasos, en este
// orden: recordatorio de 7 días -> suspensión a los 90 -> re-enganche de
// clientes. Idempotente por diseño: cada paso deja su propia marca
// (lastInactivityEmailAt, status/suspendedAt, WinbackEmailLog) para que un
// reinicio del servidor a mitad de corrida nunca duplique un envío.

const DAY_MS = 24 * 60 * 60 * 1000;
const INACTIVITY_REMINDER_DAYS = 7;
const SUSPENSION_DAYS = 90;
const WINBACK_MIN_ORDER_AGE_DAYS = 30;
const WINBACK_OFFER_LOOKBACK_HOURS = 24;

// Último acceso a la tienda: lo más reciente entre el inicio de sesión del dueño, el de cualquier persona activa de su
// personal y el último día en que alguno de ellos usó el panel (VendorSectionUsage se anota al abrir sus secciones, aunque la
// sesión venga abierta de antes: quien trabaja todos los días sin volver a iniciar sesión también cuenta como activo). Sin
// nada de eso, se cuenta desde que se creó la tienda. Devuelve un Map vendorId -> fecha.
export async function lastStoreAccess(vendors) {
  const ids = vendors.map((v) => v.id);
  const access = new Map(vendors.map((v) => [v.id, v.user?.lastLoginAt ?? null]));
  const later = (id, date) => {
    if (!date) return;
    const cur = access.get(id);
    if (!cur || date > cur) access.set(id, date);
  };
  if (ids.length) {
    const [staff, usage, orders] = await Promise.all([
      prisma.vendorStaff.findMany({ where: { vendorId: { in: ids }, isActive: true }, select: { vendorId: true, user: { select: { lastLoginAt: true } } } }),
      prisma.vendorSectionUsage.groupBy({ by: ["vendorId"], where: { vendorId: { in: ids } }, _max: { day: true } }),
      // Recibir pedidos también es actividad: una tienda que vende no se elimina por no iniciar sesión.
      prisma.order.groupBy({ by: ["vendorId"], where: { vendorId: { in: ids } }, _max: { createdAt: true } }),
    ]);
    for (const o of orders) later(o.vendorId, o._max.createdAt);
    for (const s of staff) later(s.vendorId, s.user?.lastLoginAt ?? null);
    // El día de uso no dice la hora: se toma el final de ese día (sin pasar de ahora).
    for (const u of usage) if (u._max.day) later(u.vendorId, new Date(Math.min(Date.now(), u._max.day.getTime() + DAY_MS - 1)));
  }
  for (const v of vendors) if (!access.get(v.id)) access.set(v.id, v.createdAt);
  return access;
}

function daysSince(date) {
  return Math.floor((Date.now() - date.getTime()) / DAY_MS);
}

// Tiendas activas sin ningún acceso (dueño, personal ni uso del panel) en los últimos `days` días, con esos días. El filtro de
// la base usa solo el inicio de sesión del dueño (si el dueño entró hace poco, la tienda está activa y no hace falta mirar más);
// el resto se mira aquí con lastStoreAccess.
export async function inactiveVendors(days) {
  const since = new Date(Date.now() - days * DAY_MS);
  const candidates = await prisma.vendor.findMany({
    where: {
      // Activas, o con el plan vencido sin pagar (suspendidas por el vencimiento): una tienda vencida que nadie vuelve a abrir
      // también se elimina a los 3 meses.
      AND: [
        { OR: [{ status: "ACTIVE" }, { status: "SUSPENDED", activationStatus: "AWAITING_PAYMENT", planExpiredAt: { not: null } }] },
        { OR: [{ user: { lastLoginAt: { lte: since } } }, { user: { lastLoginAt: null }, createdAt: { lte: since } }] },
      ],
      isBlocked: false,
      deletedAt: null,
    },
    include: { user: true },
  });
  const access = await lastStoreAccess(candidates);
  return candidates
    .filter((v) => access.get(v.id) <= since)
    .map((v) => ({ vendor: v, daysInactive: daysSince(access.get(v.id)), lastAccess: access.get(v.id) }));
}

// Bloque 160: cuándo le toca la pausa a una tienda inactiva. A los 90 días de su último acceso, o al terminar el tiempo extra
// que le dio el admin (inactivityGraceUntil), lo que llegue después.
export function pauseDateOf(vendor, lastAccess) {
  const byDays = lastAccess.getTime() + SUSPENSION_DAYS * DAY_MS;
  const grace = vendor.inactivityGraceUntil ? new Date(vendor.inactivityGraceUntil).getTime() : 0;
  return new Date(Math.max(byDays, grace));
}

// --- 3.1: recordatorio de 7 días sin acceder --------------------------------
// Sale por dos canales a la vez: el correo de la cuenta y el WhatsApp que la tienda confirmó. La marca
// lastInactivityEmailAt vale para los dos: uno de cada cosa cada 7 días, nunca más. El WhatsApp solo entra a la cola
// (whatsapp/outbox.js decide si sale: número confirmado, sin apagar, sin BAJA, tipo encendido) y nunca frena el correo.
// Exportada para probarla sola, sin correr las pausas de 90 días de este mismo job.
export async function sendInactivityReminders() {
  const candidates = await inactiveVendors(INACTIVITY_REMINDER_DAYS);

  let sent = 0;
  let whatsapp = 0;
  for (const { vendor, daysInactive, lastAccess } of candidates) {
    // Ya se le mandó uno hace menos de 7 días — se re-envía cada 7 días de
    // inactividad continua (día 7, 14, 21...), nunca todos los días.
    if (vendor.lastInactivityEmailAt && Date.now() - vendor.lastInactivityEmailAt.getTime() < INACTIVITY_REMINDER_DAYS * DAY_MS) {
      continue;
    }
    // En los últimos 30 días antes de la eliminación salen sus avisos (runInactivityDeletion), no este saludo.
    const pauseAt = pauseDateOf(vendor, lastAccess);
    if (Date.now() >= pauseAt.getTime() - DELETE_NOTICES[0].days * DAY_MS) continue;
    // Con tiempo extra del admin, la regla de los 90 días no aplica: el saludo no la menciona.
    const inGrace = vendor.inactivityGraceUntil && vendor.inactivityGraceUntil > new Date();
    await sendVendorInactivityReminderEmail(vendor, daysInactive);
    try {
      if (await enqueueVendorInactivity(vendor, { daysInactive, pauseAfterDays: inGrace ? null : SUSPENSION_DAYS })) whatsapp++;
    } catch (err) {
      console.error(`[vendorLifecycleJob] WhatsApp de inactividad (${vendor.id}):`, err);
    }
    await prisma.vendor.update({ where: { id: vendor.id }, data: { lastInactivityEmailAt: new Date() } });
    sent++;
  }
  return { sent, whatsapp };
}

// --- 3.2: eliminación por inactividad (decisión del dueño, 2026-12-06) ----------
// Una tienda sin ninguna actividad durante 3 meses se elimina sola. Antes se pausaba y el equipo decidía; ahora, antes de eliminar,
// el dueño recibe cinco avisos con la fecha fija (a 30, 14, 7, 3 y 1 día, por correo, panel y WhatsApp si lo eligió). Actividad es
// entrar al panel (dueño o personal), usarlo o recibir un pedido. Si alguien entra, el conteo se borra y empieza de cero.
// Una tienda que ya pasó los 90 días cuando se estrena la regla no se elimina de golpe: se le da al menos 30 días desde su
// primer aviso (decisión del dueño, 2026-12-05), con los cinco avisos completos. La eliminación es la de siempre (finalizeUserDeletion): la tienda queda en Admin > Tiendas > Eliminadas.
const DELETE_NOTICES = [
  { stage: 1, days: 30 },
  { stage: 2, days: 14 },
  { stage: 3, days: 7 },
  { stage: 4, days: 3 },
  { stage: 5, days: 1 },
];
const MIN_NOTICE_DAYS = 30;
// Último aviso que tiene que haber salido para poder eliminar: el de 7 días o uno más cercano.
const MIN_STAGE_TO_DELETE = 3;

const fmtDay = (d) => new Date(d).toLocaleDateString("es", { day: "numeric", month: "long", year: "numeric", timeZone: "America/Havana" });

async function sendDeletionNotice(vendor, daysInactive, deleteAt, stage) {
  const left = DELETE_NOTICES.find((n) => n.stage === stage)?.days ?? 1;
  const when = fmtDay(deleteAt);
  const title = left === 1 ? "Tu tienda se elimina mañana" : `Tu tienda se eliminará en ${left} días`;
  const body = `Hace ${daysInactive} días que nadie entra al panel de ${vendor.companyName}. Si nadie entra antes del ${when}, la tienda se elimina. Para conservarla basta con entrar a tu panel.`;
  await sendVendorFinalInactivityEmail(vendor, {
    subject: `${vendor.companyName}: tu tienda se eliminará el ${when}`,
    title,
    paragraphs: [
      `Hace ${daysInactive} días que nadie entra al panel de <strong>${esc(vendor.companyName)}</strong>. Si nadie entra antes del <strong>${when}</strong>, la tienda se elimina.`,
      "Para conservarla basta con entrar a tu panel: el conteo se borra y empieza de cero.",
    ],
    ctaUrl: `${env.frontendUrl}/vendedor`,
  }).catch((err) => console.error(`[vendorLifecycleJob] aviso de eliminación por correo (${vendor.id}):`, err?.message ?? err));
  // Campanita del panel; al crearse sale también el push y el WhatsApp (lib/notify.js; whatsapp/outbox.js decide si sale).
  await prisma.vendorNotification.create({ data: { vendorId: vendor.id, type: "INACTIVITY_WARNING", title, body } });
}

// Exportada para probarla sola con `onlyIds` (solo esas tiendas), sin tocar las demás.
export async function runInactivityDeletion({ onlyIds = null } = {}) {
  const stats = { notices: 0, deleted: 0, reset: 0 };
  const candidates = (await inactiveVendors(SUSPENSION_DAYS - DELETE_NOTICES[0].days)).filter(({ vendor }) => !onlyIds || onlyIds.includes(vendor.id));
  // Alguien volvió a entrar (ya no está entre las inactivas): se borra su cuenta regresiva.
  if (!onlyIds) {
    const still = candidates.map((c) => c.vendor.id);
    const back = await prisma.vendor.updateMany({ where: { deletedAt: null, id: { notIn: still }, OR: [{ inactivityDeleteAt: { not: null } }, { inactivityNoticeStage: { gt: 0 } }] }, data: { inactivityDeleteAt: null, inactivityNoticeStage: 0 } });
    stats.reset = back.count;
  }
  const now = Date.now();
  for (const { vendor, daysInactive, lastAccess } of candidates) {
    const grace = vendor.inactivityGraceUntil ? new Date(vendor.inactivityGraceUntil).getTime() : 0;
    let deleteAt = vendor.inactivityDeleteAt ? new Date(vendor.inactivityDeleteAt).getTime() : 0;
    let stage = vendor.inactivityNoticeStage;
    // Solo cuentan los avisos de pasadas anteriores: un aviso que sale en esta misma pasada nunca va junto con la eliminación.
    let alreadyWarned = vendor.inactivityNoticeStage;
    if (!deleteAt || deleteAt <= lastAccess.getTime()) {
      // Racha nueva: a los 90 días de su último acceso, pero nunca con menos de 30 días de aviso.
      deleteAt = Math.max(lastAccess.getTime() + SUSPENSION_DAYS * DAY_MS, grace, now + MIN_NOTICE_DAYS * DAY_MS);
      stage = 0;
      alreadyWarned = 0;
    } else if (grace > deleteAt) {
      deleteAt = grace;
    }
    const left = (deleteAt - now) / DAY_MS;
    // El más cercano que ya toca: si el servidor estuvo parado no manda los viejos de golpe.
    const due = [...DELETE_NOTICES].reverse().find((n) => left <= n.days);
    if (due && due.stage > stage) {
      await sendDeletionNotice(vendor, daysInactive, new Date(deleteAt), due.stage);
      stage = due.stage;
      stats.notices++;
      if (due.stage === 4) {
        await notifyAdminActionNeeded(
          `Se eliminará por inactividad: ${vendor.companyName}`,
          `${vendor.companyName} lleva ${daysInactive} días sin actividad y se elimina el ${fmtDay(deleteAt)} si nadie entra. Ya recibió los avisos de 30, 14, 7 y 3 días.`,
          vendor.id,
          { url: `/admin/tiendas/${vendor.id}` },
        ).catch(() => {});
      }
    }
    if (now >= deleteAt && alreadyWarned >= MIN_STAGE_TO_DELETE) {
      const reason = `${daysInactive} días sin actividad en la tienda`;
      await sendVendorFinalInactivityEmail(vendor, {
        subject: `${vendor.companyName}: tu tienda fue eliminada`,
        title: "Tu tienda fue eliminada",
        paragraphs: [`<strong>${esc(vendor.companyName)}</strong> estuvo ${daysInactive} días sin actividad y, como te avisamos, se eliminó. Si fue un error, escríbenos y el equipo revisa tu caso.`],
        ctaUrl: `${env.frontendUrl}/contacto`,
      }).catch(() => {});
      await finalizeUserDeletion(vendor.userId, { source: "INACTIVITY", reason });
      await notifyAdminActionNeeded(`Tienda eliminada por inactividad: ${vendor.companyName}`, `${vendor.companyName} se eliminó sola tras ${daysInactive} días sin actividad. Está en Tiendas > Eliminadas.`).catch(() => {});
      stats.deleted++;
      continue;
    }
    if (stage !== vendor.inactivityNoticeStage || !vendor.inactivityDeleteAt || new Date(deleteAt).getTime() !== new Date(vendor.inactivityDeleteAt).getTime()) {
      await prisma.vendor.update({ where: { id: vendor.id }, data: { inactivityDeleteAt: new Date(deleteAt), inactivityNoticeStage: stage } });
    }
  }
  return stats;
}

// --- 3.3: re-enganche de clientes con 1 sola compra -------------------------
// Regla confirmada con el usuario: cliente con EXACTAMENTE 1 pedido no cancelado en la tienda, con 30+ días de antigüedad
// (nunca volvió a comprar ahí desde entonces), y la tienda publicó una oferta nueva. La oferta es una oferta de tienda
// (StoreOffer): antes era una Offer con vendorId, que las tiendas ya no pueden crear, y el correo no salía nunca. Cuenta la
// que se publicó en las últimas 24 h o la programada que empezó en ese tiempo, y solo si el cliente la puede usar: encendida,
// sin suspender, dentro de sus fechas, con su código activo y permitida por el plan (mismas reglas que la tienda pública).
// Exportada para probarla sola (sin correr los recordatorios ni las pausas de inactividad de este mismo job).
export async function sendWinbackEmails() {
  const now = new Date();
  const oneDayAgo = new Date(Date.now() - WINBACK_OFFER_LOOKBACK_HOURS * 60 * 60 * 1000);
  const thirtyDaysAgo = new Date(Date.now() - WINBACK_MIN_ORDER_AGE_DAYS * DAY_MS);

  const candidates = await prisma.storeOffer.findMany({
    where: {
      ...publicStoreOfferWhere(now),
      OR: [{ createdAt: { gte: oneDayAgo }, startsAt: null }, { startsAt: { gte: oneDayAgo, lte: now } }],
    },
    include: { discountCode: { select: { code: true, type: true, value: true, currency: true } } },
  });

  let sent = 0;
  for (const found of candidates) {
    const vendor = await prisma.vendor.findUnique({ where: { id: found.vendorId } });
    if (!vendor || vendor.status !== "ACTIVE" || vendor.isBlocked || vendor.deletedAt) continue;
    const [visible] = await filterVisibleStoreOffers(vendor, [found]);
    if (!visible) continue;
    const dc = visible.discountCode;
    const offer = {
      id: visible.id,
      vendorId: visible.vendorId,
      title: visible.title,
      code: dc.code,
      discountLabel: dc.type === "PERCENTAGE" ? `${Number(dc.value)} % de descuento` : `${Number(dc.value).toLocaleString("es-CU")} ${currencyLabel(dc.currency)} de descuento`,
      expiresAt: visible.isLimitedTime ? visible.expiresAt : null,
    };

    // Un solo pedido no cancelado por cliente en esta tienda — _count===1
    // ya garantiza que _max.createdAt es la fecha de ESE único pedido.
    const perCustomer = await prisma.order.groupBy({
      by: ["customerId"],
      where: { vendorId: offer.vendorId, customerId: { not: null }, status: { not: "CANCELLED" } },
      _count: { id: true },
      _max: { createdAt: true },
    });

    for (const row of perCustomer) {
      if (row._count.id !== 1) continue;
      if (!row._max.createdAt || row._max.createdAt > thirtyDaysAgo) continue;

      const already = await prisma.winbackEmailLog.findUnique({
        where: { customerId_vendorId_storeOfferId: { customerId: row.customerId, vendorId: offer.vendorId, storeOfferId: offer.id } },
      });
      if (already) continue;

      const customer = await prisma.user.findUnique({
        where: { id: row.customerId },
        select: { id: true, email: true, fullName: true, isSuspended: true, deletedAt: true, marketingEmails: true, lastMarketingEmailAt: true },
      });
      if (!customer || customer.isSuspended || customer.deletedAt) continue;
      // Es un correo de promoción: mismas reglas que los recordatorios de carrito y puntos (customerReminders.job.js).
      // Quien apagó estos correos (desde el perfil o desde el enlace del pie) no lo recibe, y nunca más de uno cada 3 días
      // sea de la tienda que sea. Se lee de la base en cada vuelta, así que un segundo correo al mismo cliente en esta
      // misma corrida (otra oferta u otra tienda) ya ve la fecha del primero. Saltado no deja WinbackEmailLog, pero la
      // oferta sale de la ventana de 24 h al día siguiente, así que no se reintenta.
      if (!customer.marketingEmails || !canSendMarketingEmail(customer)) continue;

      const result = await sendVendorWinbackEmail({ customer, vendor, offers: [offer], unsubscribeUrl: unsubscribeUrl(customer.id) });
      await prisma.winbackEmailLog.create({ data: { customerId: row.customerId, vendorId: offer.vendorId, storeOfferId: offer.id } });
      if (result.ok) {
        await markMarketingEmailSent(customer.id);
        sent++;
      }
    }
  }
  return sent;
}

// Exportado por separado (no solo el scheduler) para poder correrlo a mano
// en un smoke test sin esperar al horario del cron ni pelear con su timing.
export async function runVendorLifecycleJob() {
  const { sent: reminders, whatsapp: remindersWhatsapp } = await sendInactivityReminders();
  const deletion = await runInactivityDeletion();
  const winbacks = await sendWinbackEmails();
  console.log(`[vendorLifecycleJob] recordatorios=${reminders} (por WhatsApp=${remindersWhatsapp}) avisos de eliminación=${deletion.notices} eliminadas=${deletion.deleted} winback=${winbacks}`);
  return { reminders, remindersWhatsapp, deletion, winbacks };
}

// Una vez al día, 8:00am hora Cuba — arrancado desde server.js.
export function startVendorLifecycleJob() {
  cron.schedule(
    "0 8 * * *",
    () => {
      runVendorLifecycleJob().catch((err) => console.error("[vendorLifecycleJob] error:", err));
    },
    { timezone: "America/Havana" }
  );
}
