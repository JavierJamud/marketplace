import crypto from "node:crypto";
import { prisma } from "../lib/prisma.js";
import { digitsOf, normalizePhone, samePhone } from "./phone.js";
import {
  adminNewVendorText, adminNoticeText, adminWeeklyText, broadcastText, customerNoticeText, customerPromoText, motivationText,
  peakHourText, staffInviteText, tableAccountText, tableReminderText, vendorInactivityText, vendorAccessText, vendorNoticeText, weeklySummaryText,
} from "./templates.js";

// Cola de mensajes de WhatsApp. La API solo deja filas aquí; el proceso de WhatsApp (worker.js) las envía.

export const SESSION_ID = "main";
// Prioridad: los códigos salen antes que los avisos.
export const PRIORITY_CODE = 1;
export const PRIORITY_NOTICE = 5;
// Mensajes masivos del admin: salen al final, despacio y solo en horario de día (ver worker.js).
export const PRIORITY_BULK = 8;
// Un aviso viejo ya no sirve: si no pudo salir en este tiempo, se descarta.
const NOTICE_TTL_MS = 6 * 60 * 60 * 1000;
// El mismo aviso al mismo número dentro de esta ventana cuenta como uno solo.
const DEDUPE_WINDOW_MS = 10 * 60 * 1000;
// Tope por número: nadie recibe más avisos que estos en una hora ni en un día. Que una persona reciba ráfagas de mensajes
// es lo que la lleva a reportar el número, y los reportes son lo que hace que WhatsApp lo bloquee.
const PER_PHONE_HOURLY = 30;
const PER_PHONE_DAILY = 80;
// Los avisos de mesa son del trabajo de cada momento (una ronda, un mensaje): su tope por número es más alto.
const TABLE_PHONE_LIMITS = { hourly: 60, daily: 250 };
// Algunos tipos tienen un tope propio más bajo por número y por hora: un error que se repite no puede llenar el teléfono.
const KIND_HOURLY = { "ADMIN:errors": 6 };
// El proceso marca su latido cada 15 s; un minuto sin latido es un proceso caído.
const WORKER_ALIVE_MS = 60_000;

// Tipos de mensaje que el admin puede encender o apagar (Admin → WhatsApp).
export const WHATSAPP_KINDS = [
  { key: "verify", label: "Verificación de números", hint: "La persona envía su código y aquí se le responde que quedó verificada. Si lo apagas, nadie puede verificar su número." },
  { key: "VENDOR:orders", label: "Tiendas: pedidos nuevos", hint: "Pedido nuevo, pedido cambiado o cancelado por el cliente y problemas con un pedido." },
  { key: "VENDOR:orders_pending", label: "Tiendas: pedidos pendientes", hint: "Pedidos que siguen sin confirmar o van atrasados: recordatorio, aviso antes de cerrarse solo y pedido cerrado." },
  { key: "VENDOR:tables", label: "Tiendas: mesas (al personal)", hint: "A los meseros que la tienda eligió: cuenta abierta desde el QR, cada consumo que se suma y el recordatorio de una cuenta sin cobrar. Un restaurante activo envía muchos: revisa los topes por hora y por día." },
  { key: "VENDOR:wallet", label: "Tiendas: fondo de comisiones (al equipo)", hint: "A los usuarios que ganan comisiones: cuando se libera una comisión y los sábados, el día de pedir el pago. Solo a quien confirmó su número." },
  { key: "VENDOR:stock", label: "Tiendas: stock bajo", hint: "Productos que se están agotando." },
  { key: "VENDOR:customers", label: "Tiendas: clientes nuevos", hint: "Cuando alguien le compra por primera vez." },
  { key: "VENDOR:messages", label: "Tiendas: mensajes", hint: "Mensajes nuevos en el chat del panel." },
  { key: "VENDOR:reviews", label: "Tiendas: reseñas", hint: "Reseñas nuevas de sus productos y de la tienda." },
  { key: "VENDOR:verification", label: "Tiendas: verificación", hint: "Documentos aprobados o rechazados, tienda verificada, insignia y cambios de datos." },
  { key: "VENDOR:subscription", label: "Tiendas: suscripción y pagos", hint: "Prueba gratis, plan, cobros, pagos recibidos o fallidos y renovación." },
  { key: "VENDOR:account", label: "Tiendas: alertas de la cuenta", hint: "Tienda pausada o suspendida, reportes, avisos del equipo y otros avisos de la plataforma." },
  { key: "VENDOR:weekly", label: "Tiendas: resumen semanal", hint: "Los números de su semana, lo pendiente y el consejo, el mismo día que el correo." },
  { key: "VENDOR:inactivity", label: "Tiendas: días sin entrar al panel", hint: "Cómo entrar, al día 1 y al día 4 si nadie volvió a una tienda nueva, y un saludo cuando lleva 7 días sin entrar (se repite cada 7 días). Junto con el correo." },
  { key: "VENDOR:motivation", label: "Tiendas: motivación entre semana", hint: "Martes y jueves a las 10:00 de Cuba, un mensaje para cada tienda escrito por la IA con sus propios números (si la IA falla, sale una plantilla). Sale despacio y solo de día." },
  { key: "VENDOR:growth", label: "Tiendas: ideas para vender más", hint: "Compartir un producto recién publicado (como mucho uno al día), su primera venta entregada y productos que llevan mucho tiempo sin actualizar (como mucho uno al mes)." },
  { key: "VENDOR:peak", label: "Tiendas: aviso antes de su mejor hora", hint: "Una vez por semana, una hora antes del día y la hora en que más gente visita la tienda, para que comparta su tienda o su producto más visto." },
  { key: "CLIENT:order_status", label: "Clientes: sus pedidos", hint: "Pedido recibido, confirmado, listo, entregado, cancelado y puntos." },
  { key: "CLIENT:favorites", label: "Clientes: lo que les interesa", hint: "Volvió a haber un producto que pidieron con \"Avísame\". Las bajadas de precio de sus favoritos van con \"Ofertas y carrito\": solo a quien lo eligió y como mucho una por semana." },
  { key: "CLIENT:promos", label: "Clientes: ofertas y carrito", hint: "Carrito sin terminar y ofertas o puntos de tiendas que visitaron. Solo a clientes que lo eligieron en su perfil, de tiendas con un plan que incluye mensajes a sus clientes, como mucho uno por semana y de día." },
  { key: "ADMIN:vendors", label: "Admin: tiendas y verificaciones", hint: "Tiendas nuevas, verificaciones, pagos y suscripciones por revisar." },
  { key: "ADMIN:approvals", label: "Admin: solicitudes y reportes", hint: "Reseñas por aprobar, reportes, sugerencias, socios y casos de soporte." },
  { key: "ADMIN:messages", label: "Admin: mensajes de tiendas", hint: "Cuando una tienda te escribe por el chat del panel." },
  { key: "ADMIN:errors", label: "Admin: errores y revisión de la IA", hint: "Errores nuevos y fallos de la IA. Como mucho 6 por hora." },
  { key: "ADMIN:weekly", label: "Admin: resumen semanal", hint: "Los números de la semana de la plataforma, el mismo día que el correo." },
  { key: "BROADCAST:vendors", label: "Mensajes masivos a tiendas", hint: "Lo que envías desde \"Mensaje a tiendas\". Sale despacio y solo de día." },
];
const KIND_KEYS = new Set(WHATSAPP_KINDS.map((k) => k.key));
// Tipos que salieron de uno más grande: si el admin había apagado el de antes y todavía no tocó el nuevo, siguen apagados.
const PARENT_KIND = { "VENDOR:orders_pending": "VENDOR:orders", "VENDOR:verification": "VENDOR:account", "VENDOR:subscription": "VENDOR:account" };

export async function getSession() {
  const row = await prisma.whatsappSession.findUnique({ where: { id: SESSION_ID } });
  return row ?? prisma.whatsappSession.upsert({ where: { id: SESSION_ID }, create: { id: SESSION_ID }, update: {} });
}

// La sesión se consulta en cada aviso: se guarda unos segundos para no ir a la base de datos cada vez.
let cached = { at: 0, row: null };
async function cachedSession() {
  if (!cached.row || Date.now() - cached.at > 10_000) cached = { at: Date.now(), row: await getSession() };
  return cached.row;
}
export function forgetSessionCache() {
  cached = { at: 0, row: null };
}

export function kindEnabled(session, kind) {
  const own = session?.enabledKinds?.[kind];
  if (own !== undefined) return own !== false;
  return session?.enabledKinds?.[PARENT_KIND[kind]] !== false;
}

export function workerAlive(session) {
  return Boolean(session?.lastSeenAt) && Date.now() - new Date(session.lastSeenAt).getTime() < WORKER_ALIVE_MS;
}

// ¿Puede salir un mensaje ahora mismo? Sesión vinculada, conectada y con el proceso vivo.
export function canSendNow(session) {
  return session?.desired === "ON" && session.status === "CONNECTED" && workerAlive(session);
}

function dedupeKey(phone, kind, body) {
  const bucket = Math.floor(Date.now() / DEDUPE_WINDOW_MS);
  return crypto.createHash("sha256").update(`${digitsOf(phone)}|${kind}|${body}|${bucket}`).digest("hex");
}

// Referencia corta al pie del mensaje: con ella se encuentra el mensaje en el historial del admin.
export function refOf(key) {
  return key.slice(0, 6).toUpperCase();
}

export async function isOptedOut(phone) {
  return Boolean(await prisma.whatsappOptOut.findUnique({ where: { phone } }));
}

// Deja un aviso en la cola. `render(ref)` devuelve el texto.
async function enqueueNotice({ phone: raw, kind, audience, userId, vendorId, refCode, render, ttlMs = NOTICE_TTL_MS, priority = PRIORITY_NOTICE, limits = { hourly: PER_PHONE_HOURLY, daily: PER_PHONE_DAILY } }) {
  const phone = normalizePhone(raw);
  if (!phone || !KIND_KEYS.has(kind)) return null;
  const session = await cachedSession();
  if (session.desired !== "ON" || session.paused || !kindEnabled(session, kind)) return null;
  // El número que envía no se escribe a sí mismo: el mensaje caería en su propio chat y nadie lo vería.
  if (session.phone && samePhone(phone, session.phone)) return null;
  if (await isOptedOut(phone)) return null;
  const hourAgo = new Date(Date.now() - 60 * 60 * 1000);
  const [hour, day, sameKind] = await Promise.all([
    prisma.whatsappMessage.count({ where: { phone, priority: { gte: PRIORITY_NOTICE }, createdAt: { gt: hourAgo } } }),
    prisma.whatsappMessage.count({ where: { phone, priority: { gte: PRIORITY_NOTICE }, createdAt: { gt: new Date(Date.now() - 24 * 60 * 60 * 1000) } } }),
    KIND_HOURLY[kind] ? prisma.whatsappMessage.count({ where: { phone, kind, createdAt: { gt: hourAgo } } }) : 0,
  ]);
  if (hour >= limits.hourly || day >= limits.daily || (KIND_HOURLY[kind] && sameKind >= KIND_HOURLY[kind])) return null;
  // La llave sale del texto sin referencia; la referencia sale de la llave.
  const key = dedupeKey(phone, kind, render(""));
  await prisma.whatsappMessage.createMany({
    data: [{
      dedupeKey: key, kind, audience, phone, userId: userId ?? null, vendorId: vendorId ?? null, refCode: refCode ?? null,
      body: render(refOf(key)), priority, expiresAt: new Date(Date.now() + ttlMs),
    }],
    skipDuplicates: true,
  });
  return key;
}

// A qué número le escribimos a una tienda: solo al WhatsApp que eligió recibir avisos y confirmó (con el código, o porque el
// admin se los activó), mientras sea el número que tiene ahora y no los haya apagado. Quien respondió BAJA tampoco recibe
// (lo mira enqueueNotice por número), y el proceso salta los números sin WhatsApp.
export const VENDOR_NOTICE_SELECT = { id: true, companyName: true, whatsapp: true, whatsappVerifiedPhone: true, whatsappNoticesOff: true };
export function vendorNoticePhone(vendor) {
  if (!vendor || vendor.whatsappNoticesOff) return null;
  if (!vendor.whatsappVerifiedPhone || !samePhone(vendor.whatsappVerifiedPhone, vendor.whatsapp)) return null;
  return normalizePhone(vendor.whatsapp);
}

// Cada aviso de la campanita entra a un tipo de WhatsApp según lo que avisa, para que el admin pueda apagarlos por separado.
const ORDER_PENDING_TYPES = new Set(["ORDER_OVERDUE", "ORDER_REMINDER", "ORDER_CANCEL_WARNING", "ORDER_AUTO_CANCELLED", "ORDER_DELAYED"]);
const SUBSCRIPTION_TYPE = /^(PLAN_|TRIAL_|SUBSCRIPTION_|VERIFICATION_PAYMENT_|VERIFICATION_STRIPE_)/;
const VERIFICATION_TYPE = /^(VERIFICATION_|VENDOR_CHANGE_REQUEST_)/;
export function vendorNoticeKind(payload) {
  if (payload?.whatsappKind) return payload.whatsappKind;
  const type = String(payload?.type ?? "");
  if (payload?.category === "orders") return ORDER_PENDING_TYPES.has(type) ? "VENDOR:orders_pending" : "VENDOR:orders";
  if (payload?.category === "account") {
    if (SUBSCRIPTION_TYPE.test(type)) return "VENDOR:subscription";
    if (VERIFICATION_TYPE.test(type)) return "VENDOR:verification";
    return "VENDOR:account";
  }
  return `VENDOR:${payload?.category}`;
}

// Aviso a la tienda: un solo mensaje al WhatsApp de la tienda (no uno por cada persona del equipo). Devuelve la llave o null.
export async function enqueueVendorNotice(vendorId, payload) {
  if (!vendorId || !payload?.title) return null;
  const kind = vendorNoticeKind(payload);
  if (!KIND_KEYS.has(kind)) return null;
  const vendor = await prisma.vendor.findUnique({ where: { id: vendorId }, select: VENDOR_NOTICE_SELECT });
  const phone = vendorNoticePhone(vendor);
  if (!phone) return null;
  return enqueueNotice({
    phone, kind, audience: "VENDOR", vendorId, refCode: payload.detail?.code ?? null,
    render: (ref) => vendorNoticeText(payload, ref),
  });
}

// Invitación al WhatsApp de un usuario nuevo, solo si ya confirmó ese número. Devuelve la llave o null.
export async function enqueueStaffInvite({ userId, vendorId, phone, verifiedPhone, name, storeName, url, agentCode }) {
  if (!phone || !verifiedPhone || !samePhone(phone, verifiedPhone)) return null;
  return enqueueNotice({
    phone, kind: "VENDOR:account", audience: "VENDOR", userId, vendorId,
    render: (ref) => staffInviteText({ name, storeName, url, agentCode }, ref), ttlMs: 24 * 60 * 60 * 1000,
  });
}

// Pedido nuevo al WhatsApp de los usuarios del equipo a quienes la tienda les marcó "recibe avisos de pedidos nuevos". Solo
// llega al número que esa persona confirmó con el código (y que sigue siendo el suyo), si ya confirmó sus datos y su cuenta
// sigue activa. El personal de un punto de venta solo recibe los pedidos de su punto. Devuelve cuántos mensajes quedaron.
export async function enqueueStaffOrderNotices(vendorId, payload, orderPointId) {
  if (!vendorId || payload?.type !== "NEW_ORDER" || !payload.title) return 0;
  const kind = "VENDOR:orders";
  if (!KIND_KEYS.has(kind)) return 0;
  const staff = await prisma.vendorStaff.findMany({
    where: {
      vendorId, isActive: true, receivesOrderNotifications: true, ordersOnlyOwn: false, profileConfirmedAt: { not: null },
      phone: { not: null }, whatsappVerifiedPhone: { not: null }, user: { isSuspended: false },
    },
    select: { userId: true, phone: true, whatsappVerifiedPhone: true, pointId: true, point: { select: { isMain: true } } },
  });
  let queued = 0;
  for (const s of staff) {
    if (!samePhone(s.whatsappVerifiedPhone, s.phone)) continue;
    if (s.pointId && orderPointId !== undefined && !(s.pointId === orderPointId || (s.point?.isMain && !orderPointId))) continue;
    const key = await enqueueNotice({
      phone: s.phone, kind, audience: "VENDOR", userId: s.userId, vendorId, refCode: payload.detail?.code ?? null,
      render: (ref) => vendorNoticeText(payload, ref),
    });
    if (key) queued += 1;
  }
  return queued;
}

// Pedido hecho con el código de un agente: aviso solo para él, al número que confirmó. Devuelve la fila del mensaje (para saber
// después si salió) o null si no quedó en la cola (WhatsApp apagado, BAJA, tope por número...): entonces va por correo.
export async function enqueueAgentOrderNotice({ phone, userId, vendorId, refCode, render, ttlMs }) {
  const key = await enqueueNotice({ phone, kind: "VENDOR:orders", audience: "VENDOR", userId, vendorId, refCode, render, ttlMs, limits: { hourly: 30, daily: 120 } });
  if (!key) return null;
  return prisma.whatsappMessage.findFirst({ where: { dedupeKey: key }, select: { id: true } });
}

// Aviso del fondo de comisiones a un usuario del equipo (se liberó una comisión, o es sábado y ya puede pedir). Solo al número que
// confirmó. Devuelve la llave o null si no quedó en la cola.
export async function enqueueAgentFundNotice({ phone, userId, vendorId, refCode, render }) {
  return enqueueNotice({ phone, kind: "VENDOR:wallet", audience: "VENDOR", userId, vendorId, refCode, render, ttlMs: 20 * 60 * 60 * 1000 });
}

// Aviso de una mesa a quienes la tienda eligió (services/tableNotify.service.js decide a quién). `data` alimenta la plantilla;
// `reminder` usa la del recordatorio. Vence pronto: pasado ese rato ya no sirve. Devuelve cuántos mensajes quedaron en la cola.
export async function enqueueTableNotice({ vendorId, recipients, data, reminder = false }) {
  let queued = 0;
  for (const r of recipients) {
    const key = await enqueueNotice({
      phone: r.phone, kind: "VENDOR:tables", audience: "VENDOR", userId: r.userId ?? null, vendorId, refCode: `MESA-${data.orderNumber}`,
      render: (ref) => (reminder ? tableReminderText(data, ref) : tableAccountText(data, ref)),
      ttlMs: (reminder ? 20 : 45) * 60 * 1000, limits: TABLE_PHONE_LIMITS,
    });
    if (key) queued += 1;
  }
  return queued;
}

// Resumen semanal de la tienda. Todas las tiendas lo reciben el mismo día: va con los masivos, que salen despacio y solo de día
// (desde las 8:00 de Cuba; el trabajo lo arma a las 00:00 del viernes y antes salía de madrugada), y puede esperar hasta dos
// días en la cola. Devuelve la llave o null.
export async function enqueueVendorWeekly(vendorId, summary) {
  const vendor = await prisma.vendor.findUnique({ where: { id: vendorId }, select: VENDOR_NOTICE_SELECT });
  const phone = vendorNoticePhone(vendor);
  if (!phone) return null;
  return enqueueNotice({
    phone, kind: "VENDOR:weekly", audience: "VENDOR", vendorId,
    render: (ref) => weeklySummaryText(summary, ref), ttlMs: 48 * 60 * 60 * 1000, priority: PRIORITY_BULK,
  });
}

// Recordatorio a la tienda que lleva días sin entrar a su panel. Cuándo sale y cada cuánto lo decide
// jobs/vendorLifecycle.job.js; aquí solo entra a la cola. No es urgente: puede esperar un día. Devuelve la llave o null.
export async function enqueueVendorInactivity(vendor, { daysInactive, pauseAfterDays }) {
  const phone = vendorNoticePhone(vendor);
  if (!phone) return null;
  return enqueueNotice({
    phone, kind: "VENDOR:inactivity", audience: "VENDOR", vendorId: vendor.id,
    render: (ref) => vendorInactivityText({ companyName: vendor.companyName, daysInactive, pauseAfterDays }, ref),
    ttlMs: 24 * 60 * 60 * 1000,
  });
}

// Cómo entrar a la tienda (jobs/vendorAccessGuide.job.js). Va con el mismo tipo que los avisos de días sin entrar, para
// que el admin los apague juntos. No es urgente: puede esperar un día. Devuelve la llave o null.
export async function enqueueVendorAccessGuide(vendor, { hasProducts }) {
  const phone = vendorNoticePhone(vendor);
  if (!phone) return null;
  return enqueueNotice({
    phone, kind: "VENDOR:inactivity", audience: "VENDOR", vendorId: vendor.id,
    render: (ref) => vendorAccessText({ companyName: vendor.companyName, hasProducts }, ref),
    ttlMs: 24 * 60 * 60 * 1000,
  });
}

// Motivación entre semana (jobs/vendorMotivation.job.js). No es urgente: va con los masivos, que salen despacio y solo de
// día, y puede esperar hasta dos días en la cola si hay muchas tiendas. Devuelve la llave o null.
export async function enqueueVendorMotivation(vendor, data) {
  const phone = vendorNoticePhone(vendor);
  if (!phone) return null;
  return enqueueNotice({
    phone, kind: "VENDOR:motivation", audience: "VENDOR", vendorId: vendor.id,
    render: (ref) => motivationText(data, ref), ttlMs: 48 * 60 * 60 * 1000, priority: PRIORITY_BULK,
  });
}

// Aviso antes del mejor momento de la tienda (jobs/vendorPeakHour.job.js). Va con los masivos y vence en hora y media: pasado
// ese rato ya no sirve. Devuelve la llave o null.
export async function enqueueVendorPeak(vendor, data) {
  const phone = vendorNoticePhone(vendor);
  if (!phone) return null;
  return enqueueNotice({
    phone, kind: "VENDOR:peak", audience: "VENDOR", vendorId: vendor.id,
    render: (ref) => peakHourText({ companyName: vendor.companyName, ...data }, ref), ttlMs: 90 * 60 * 1000, priority: PRIORITY_BULK,
  });
}

// Ofertas y carrito a un cliente (jobs/customerReminders.job.js): solo si eligió recibirlos (User.whatsappPromos), con su
// número confirmado, y como mucho uno por semana sea de la tienda que sea. `user` trae id, phone, whatsappVerifiedPhone,
// whatsappPromos y lastWhatsappPromoAt. Devuelve la llave o null.
export const CUSTOMER_PROMO_EVERY_MS = 7 * 24 * 60 * 60 * 1000;
export function customerPromoPhone(user, now = Date.now()) {
  if (!user?.whatsappPromos || !user.whatsappVerifiedPhone || !samePhone(user.whatsappVerifiedPhone, user.phone)) return null;
  if (user.lastWhatsappPromoAt && now - new Date(user.lastWhatsappPromoAt).getTime() < CUSTOMER_PROMO_EVERY_MS) return null;
  return user.phone;
}
export async function enqueueCustomerPromo(user, data) {
  const phone = customerPromoPhone(user);
  if (!phone) return null;
  const key = await enqueueNotice({
    phone, kind: "CLIENT:promos", audience: "CLIENT", userId: user.id,
    render: (ref) => customerPromoText({ ...data, customerName: user.fullName }, ref), ttlMs: 10 * 60 * 60 * 1000, priority: PRIORITY_BULK,
  });
  if (key) await prisma.user.update({ where: { id: user.id }, data: { lastWhatsappPromoAt: new Date() } });
  return key;
}

// Aviso a clientes: a cada uno, al WhatsApp que confirmó en su cuenta.
export async function enqueueCustomerNotice(userIds, payload) {
  if (!userIds?.length || !payload?.title) return;
  const kind = `CLIENT:${payload.category}`;
  if (!KIND_KEYS.has(kind)) return;
  const users = await prisma.user.findMany({
    where: { id: { in: userIds }, deletedAt: null, whatsappVerifiedPhone: { not: null } },
    select: { id: true, phone: true, whatsappVerifiedPhone: true },
  });
  for (const user of users) {
    if (!samePhone(user.whatsappVerifiedPhone, user.phone)) continue;
    await enqueueNotice({
      phone: user.phone, kind, audience: "CLIENT", userId: user.id, refCode: payload.detail?.code ?? null,
      render: (ref) => customerNoticeText(payload, ref),
    });
  }
}

// Por qué un admin no recibe sus avisos por WhatsApp, o null si los recibe. Vincular el número de la plataforma no basta:
// cada admin confirma el suyo en Mi perfil. `platformPhone` es el número vinculado, el que envía.
export async function adminNoticeBlock(admin, platformPhone) {
  if (!normalizePhone(admin.phone)) return "NO_PHONE";
  if (!admin.whatsappVerifiedPhone) return "NOT_CONFIRMED";
  if (!samePhone(admin.whatsappVerifiedPhone, admin.phone)) return "PHONE_CHANGED";
  // Un mensaje del número a sí mismo cae en el chat propio y el teléfono no avisa.
  if (samePhone(admin.phone, platformPhone)) return "SAME_AS_PLATFORM";
  if (await isOptedOut(normalizePhone(admin.phone))) return "OPT_OUT";
  return null;
}

// ¿Hay algún admin que reciba avisos por WhatsApp? Lo usa el vigilante (jobs/whatsappWatch.job.js).
export async function anyAdminReceivesNotices(platformPhone) {
  const admins = await prisma.user.findMany({
    where: { role: { in: ["ADMIN", "SUPPORT"] }, deletedAt: null },
    select: { phone: true, whatsappVerifiedPhone: true },
  });
  for (const admin of admins) {
    if (!(await adminNoticeBlock(admin, platformPhone))) return true;
  }
  return false;
}

// Admins que confirmaron su número (Mi perfil → WhatsApp para avisos). El número es el de la cuenta del admin, distinto
// del número de la plataforma que envía los mensajes.
let warnedNoAdminAt = 0;
async function verifiedAdmins() {
  const admins = await prisma.user.findMany({
    where: { role: { in: ["ADMIN", "SUPPORT"] }, deletedAt: null, whatsappVerifiedPhone: { not: null } },
    select: { id: true, phone: true, whatsappVerifiedPhone: true },
  });
  const ready = admins.filter((a) => samePhone(a.whatsappVerifiedPhone, a.phone));
  // El aviso no sale y no queda fila en el historial: al menos queda una línea en el registro, una por hora como mucho.
  if (!ready.length && Date.now() - warnedNoAdminAt > 60 * 60 * 1000 && (await cachedSession()).desired === "ON") {
    warnedNoAdminAt = Date.now();
    console.warn("[whatsapp] aviso al admin sin destinatario: ningún admin tiene su número confirmado en Mi perfil.");
  }
  return ready;
}

// Aviso al admin: lo mismo que llega a su campanita y a su correo (lib/notify.js → notifyAdmins).
export async function enqueueAdminNotice(payload) {
  if (!payload?.title) return;
  const kind = `ADMIN:${payload.category}`;
  if (!KIND_KEYS.has(kind)) return;
  for (const admin of await verifiedAdmins()) {
    await enqueueNotice({ phone: admin.phone, kind, audience: "ADMIN", userId: admin.id, render: (ref) => adminNoticeText(payload, ref) });
  }
}

// Tienda nueva, con sus datos (services/adminReports.service.js → notifyAdminsNewVendor).
export async function enqueueAdminNewVendor(summary) {
  for (const admin of await verifiedAdmins()) {
    await enqueueNotice({
      phone: admin.phone, kind: "ADMIN:vendors", audience: "ADMIN", userId: admin.id, vendorId: summary.id,
      render: (ref) => adminNewVendorText(summary, ref),
    });
  }
}

// Resumen semanal de la plataforma. Devuelve cuántos admins lo van a recibir.
export async function enqueueAdminWeekly(report) {
  let queued = 0;
  for (const admin of await verifiedAdmins()) {
    const key = await enqueueNotice({
      phone: admin.phone, kind: "ADMIN:weekly", audience: "ADMIN", userId: admin.id,
      render: (ref) => adminWeeklyText(report, ref), ttlMs: 24 * 60 * 60 * 1000,
    });
    if (key) queued += 1;
  }
  return queued;
}

// Mensaje masivo a una tienda. `batch` agrupa los mensajes de un mismo envío en el historial (va en refCode).
export async function enqueueBroadcast({ vendor, message, url, batch }) {
  return enqueueNotice({
    phone: vendor.whatsapp, kind: "BROADCAST:vendors", audience: "VENDOR", vendorId: vendor.id, refCode: batch,
    render: (ref) => broadcastText({ companyName: vendor.companyName, message, url }, ref),
    ttlMs: 48 * 60 * 60 * 1000, priority: PRIORITY_BULK,
  });
}

// Mensaje suelto (código de confirmación, prueba del admin, respuesta a BAJA). Devuelve la fila creada.
// Con `secret`, `body` es solo la etiqueta que se ve en el historial y el texto real viaja cifrado.
export async function enqueueDirect({ phone: raw, kind, audience, userId, vendorId, body, secret, priority, ttlMs }) {
  const phone = normalizePhone(raw);
  if (!phone) return null;
  return prisma.whatsappMessage.create({
    data: {
      dedupeKey: crypto.randomUUID(), kind, audience, phone, userId: userId ?? null, vendorId: vendorId ?? null,
      body, secret: secret ?? undefined, priority, expiresAt: new Date(Date.now() + ttlMs),
    },
  });
}
