import { prisma, setMutationHook } from "./prisma.js";
import { requestContext } from "./requestContext.js";
import { refreshUsers, sendToUser, connectedCount } from "./realtime.js";
import { pushToUsers } from "./push.js";
import { isPickupOrder } from "./orderStatus.js";
import { orderNoticeDetail } from "./orderSummary.js";
import { OWNER_ONLY_NOTIFICATION_TYPES } from "./staffSupervision.js";
import { enqueueAdminNotice, enqueueCustomerNotice, enqueueStaffOrderNotices, enqueueVendorNotice } from "../whatsapp/outbox.js";

// Un solo lugar para avisar a las personas. Cada aviso llega por tres vías según lo que tengan abierto:
//  1. En vivo (canal SSE): las pantallas abiertas se actualizan y, si hay una abierta, muestra el aviso.
//  2. Push: llega al teléfono o al navegador aunque la página esté cerrada (solo si la persona lo activó).
//  3. Lo que ya existía (campanita, correo), que sigue igual.

// Categorías que cada persona puede silenciar (guarda User.pushMuted). `audience` dice a quién se le ofrece.
export const PUSH_CATEGORIES = {
  order_status: { audience: "CLIENT", label: "Estado de mis pedidos", hint: "Confirmado, en preparación, listo, entregado o cancelado." },
  orders: { audience: "VENDOR", label: "Pedidos", hint: "Pedidos nuevos, atrasados y cambios o cancelaciones del cliente." },
  customers: { audience: "VENDOR", label: "Clientes nuevos", hint: "Cuando alguien te compra por primera vez." },
  messages: { audience: "BOTH", label: "Mensajes", hint: "Mensajes nuevos en el chat de tu panel." },
  stock: { audience: "VENDOR", label: "Stock bajo", hint: "Productos que se están agotando." },
  reviews: { audience: "VENDOR", label: "Reseñas", hint: "Reseñas nuevas de tus productos y de tu tienda." },
  account: { audience: "VENDOR", label: "Avisos de la plataforma", hint: "Verificación, suscripción, autorizaciones y respuestas del equipo." },
  growth: { audience: "VENDOR", label: "Ideas para vender más", hint: "Compartir un producto nuevo, tu primera venta y productos que conviene actualizar." },
  favorites: { audience: "CLIENT", label: "Lo que te interesa", hint: "Cuando vuelve a haber un producto que pediste, baja de precio un favorito o hay una oferta de algo que tienes en el carrito." },
  vendors: { audience: "ADMIN", label: "Tiendas y verificaciones", hint: "Tiendas nuevas, verificaciones y pagos por revisar." },
  approvals: { audience: "ADMIN", label: "Solicitudes y reportes", hint: "Solicitudes, sugerencias, casos de soporte y reportes." },
  errors: { audience: "ADMIN", label: "Errores", hint: "Errores de la plataforma y de la inteligencia artificial." },
};

const AUDIENCE_CACHE_MS = 60_000;
const caches = { admins: { at: 0, ids: [] }, vendor: new Map() };

export async function adminUserIds() {
  if (Date.now() - caches.admins.at > AUDIENCE_CACHE_MS) {
    // Administradores y agentes de soporte: los avisos de pagos por revisar y de tiendas les llegan a todos.
    const rows = await prisma.user.findMany({ where: { role: { in: ["ADMIN", "SUPPORT"] }, deletedAt: null }, select: { id: true } });
    caches.admins = { at: Date.now(), ids: rows.map((r) => r.id) };
  }
  return caches.admins.ids;
}

// Quita al personal asignado a un punto de venta distinto del pedido. `orderPointId` null = pedido del principal o sin punto.
async function withoutOtherPoints(userIds, vendorId, orderPointId) {
  const assigned = await prisma.vendorStaff.findMany({ where: { vendorId, pointId: { not: null } }, select: { userId: true, pointId: true, point: { select: { isMain: true } } } });
  const out = new Set(assigned.filter((s) => !(s.pointId === orderPointId || (s.point.isMain && !orderPointId))).map((s) => s.userId));
  return userIds.filter((id) => !out.has(id));
}

// Dueño de la tienda y su personal con acceso al panel.
export async function vendorUserIds(vendorId) {
  const hit = caches.vendor.get(vendorId);
  if (hit && Date.now() - hit.at < AUDIENCE_CACHE_MS) return hit.ids;
  const v = await prisma.vendor.findUnique({ where: { id: vendorId }, select: { userId: true, staff: { select: { userId: true } } } });
  const ids = v ? [...new Set([v.userId, ...(v.staff ?? []).map((s) => s.userId)])] : [];
  if (caches.vendor.size > 2000) caches.vendor.clear();
  caches.vendor.set(vendorId, { at: Date.now(), ids });
  return ids;
}

// Avisa a personas concretas: en vivo (si tienen la página abierta) y por push.
// `detail` (opcional): datos para la tarjeta del aviso en pantalla (p. ej. un pedido). `app` (CLIENT, VENDOR, ADMIN): a qué app
// instalada va el push si la persona tiene varias en el mismo dispositivo (si no, se elige por la categoría).
// `image`: foto para el aviso del teléfono (Android la muestra grande; iOS no muestra imágenes en avisos web).
// `type`: el tipo de aviso de la tienda (NEW_ORDER, ORDER_OVERDUE...), para que la página decida cómo mostrarlo.
// `whatsapp: false`: sin el WhatsApp de cliente (las promociones van por su propia cola, con su permiso y su tope semanal).
export async function notifyUsers(userIds, { category, title, body, url = "/", tag, ttl, urgency, detail, app, image, type, whatsapp = true } = {}) {
  const ids = [...new Set(userIds.filter(Boolean))];
  if (!ids.length) return;
  for (const id of ids) sendToUser(id, "notify", { category, title, body, url, tag, detail, type, at: Date.now() });
  refreshUsers(ids);
  // WhatsApp: los avisos de cliente van también al número que cada persona confirmó. No espera ni depende de si tiene
  // la página abierta, y un fallo ahí no toca los demás canales.
  if (whatsapp && PUSH_CATEGORIES[category]?.audience === "CLIENT") {
    void enqueueCustomerNotice(ids, { category, title, body, url, detail, type }).catch((err) => console.error("[whatsapp] aviso a cliente:", err.message));
  }
  await pushToUsers(ids, { category, title, body, url, tag, ttl, urgency, app: app ?? APP_FOR_AUDIENCE[PUSH_CATEGORIES[category]?.audience], image });
}

const APP_FOR_AUDIENCE = { CLIENT: "CLIENT", VENDOR: "VENDOR", ADMIN: "ADMIN" };

// `whatsapp: false`: el aviso no va al WhatsApp del admin (porque sale por otro lado con más datos, o porque habla de que
// WhatsApp mismo no funciona).
export async function notifyAdmins({ whatsapp = true, ...payload }) {
  // WhatsApp: al número que cada admin confirmó en Mi perfil. Un fallo ahí no toca los demás canales.
  if (whatsapp) void enqueueAdminNotice(payload).catch((err) => console.error("[whatsapp] aviso al admin:", err.message));
  await notifyUsers(await adminUserIds(), { app: "ADMIN", ...payload });
}

export async function notifyVendor(vendorId, payload) {
  // WhatsApp: un mensaje al WhatsApp que la tienda confirmó (o que el admin le activó), tenga o no el panel abierto.
  void enqueueVendorNotice(vendorId, payload).catch((err) => console.error("[whatsapp] aviso a tienda:", err.message));
  // Un pedido nuevo también llega al WhatsApp del personal que tiene activados esos avisos (y confirmó su número).
  void enqueueStaffOrderNotices(vendorId, payload, payload.orderPointId).catch((err) => console.error("[whatsapp] aviso al personal:", err.message));
  const { orderPointId, ...rest } = payload;
  // Quien solo ve los pedidos con su código no recibe los avisos generales de la tienda: los suyos van aparte.
  const onlyOwn = new Set((await prisma.vendorStaff.findMany({ where: { vendorId, ordersOnlyOwn: true }, select: { userId: true } })).map((s) => s.userId));
  const ids = (await vendorUserIds(vendorId)).filter((id) => !onlyOwn.has(id));
  await notifyUsers(orderPointId === undefined ? ids : await withoutOtherPoints(ids, vendorId, orderPointId), rest);
}

// --- Cambios en la base de datos: las pantallas abiertas se actualizan solas --------------------------------------------

// Entidades de negocio que, al cambiar, deben verse al instante en los paneles. Lo que no está aquí (visitas, clics, sesiones,
// registros de actividad, chats) cambia constantemente y no merece refrescar nada.
const WATCHED = new Set([
  "Product", "ProductOption", "ProductPriceTier", "Category", "BusinessCategory", "Vendor", "VendorLocation", "VendorDeliveryCountry", "SalePoint", "ProductPoint",
  "VendorSchedule", "VendorStaff", "VendorStaffAllocation", "VendorStaffSale", "VendorStaffCashClose", "Order", "OrderItem", "OrderEvent",
  "Table", "TableOrder", "VerificationRequest", "VerificationArchive", "SubscriptionPayment", "VendorChangeRequest", "Announcement",
  "Campaign", "Suggestion", "VendorMessage", "VendorNotification", "Review", "Address", "Favorite", "CustomerListing", "Report",
  "ProductRequest", "Offer", "DiscountCode", "StoreOffer", "SupportCase", "VendorCustomer", "User", "PlanConfig", "SiteSettings",
  "Country", "Province", "Municipality", "LocationSuggestion", "ErrorLog", "SupportTicket", "SupportTicketMessage", "Integration", "Partner", "PartnerApplication", "TargetedOffer",
  "PosSale", "CashEntry", "PosSettings", "LoyaltyProgram", "LoyaltyAccount",
]);

// Si solo cambian estos campos (contadores y marcas de actividad) no se refresca nada: pasan con cada visita.
const NOISE_FIELDS = new Set([
  "viewCount", "clickCount", "searchClickCount", "totalDwellMs", "lastActivityAt", "lastLoginAt", "lastSeenAt", "lastLogin", "updatedAt",
  "lowStockNotifiedAt", "salesCount", "rating", "reviewCount",
]);

const WRITE = new Set(["create", "createMany", "update", "updateMany", "upsert", "delete", "deleteMany", "createManyAndReturn"]);

function idsFrom(model, args, result) {
  const first = Array.isArray(args?.data) ? args.data[0] : args?.data;
  const vendorId = model === "Vendor" ? result?.id ?? args?.where?.id : result?.vendorId ?? args?.where?.vendorId ?? first?.vendorId ?? null;
  const customerId = model === "Order" ? result?.customerId ?? first?.customerId ?? null : model === "User" ? result?.id ?? args?.where?.id : null;
  return { vendorId: typeof vendorId === "string" ? vendorId : null, customerId: typeof customerId === "string" ? customerId : null };
}

async function onMutation({ model, operation, args, result }) {
  if (!WRITE.has(operation) || !WATCHED.has(model) || connectedCount() === 0) return;
  // Un updateMany/deleteMany que no tocó ninguna fila no cambió nada. Sin esto, tareas que se repiten en cada lectura (como
  // vencer la etiqueta "Nuevo") avisaban "algo cambió" en cada consulta: el panel recargaba, volvía a consultar y la gráfica
  // de ventas del panel de la tienda parpadeaba sin parar.
  if (operation.endsWith("Many") && typeof result?.count === "number" && result.count === 0) return;
  if (operation.startsWith("update") && args?.data && typeof args.data === "object") {
    const keys = Object.keys(args.data);
    if (keys.length && keys.every((k) => NOISE_FIELDS.has(k))) return;
  }
  const { vendorId, customerId } = idsFrom(model, args, result);
  const targets = new Set(await adminUserIds());
  if (vendorId) for (const id of await vendorUserIds(vendorId)) targets.add(id);
  if (customerId) targets.add(customerId);
  refreshUsers([...targets]);
}

// --- Avisos automáticos por tipo de cambio ------------------------------------------------------------------------------

const VENDOR_NOTIF_CATEGORY = {
  NEW_ORDER: "orders", ORDER_CANCELLED_BY_CUSTOMER: "orders", ORDER_EDITED_BY_CUSTOMER: "orders", ORDER_OVERDUE: "orders", SUPPORT_CASE: "orders",
  ORDER_REMINDER: "orders", ORDER_CANCEL_WARNING: "orders", ORDER_AUTO_CANCELLED: "orders", ORDER_DELAYED: "orders",
  NEW_CUSTOMER: "customers", NEW_MESSAGE: "messages", LOW_STOCK: "stock", VENDOR_STAFF_OUT_OF_STOCK: "stock",
  GROWTH_TIP: "growth", AGENT_ORDER_RECEIVED: "orders", INVOICE_CLIENT_SIGNED: "orders", INVOICE_ORDER_CANCELLED: "orders", ORDER_AUTO_DELIVERED: "orders",
};
// Bloque 160: el tipo de WhatsApp de algunos avisos no sale de su categoría (ver whatsapp/outbox.js, vendorNoticeKind).
const VENDOR_NOTIF_WHATSAPP = { INACTIVITY_WARNING: "VENDOR:inactivity", GROWTH_TIP: "VENDOR:growth" };
const VENDOR_NOTIF_URL = {
  NEW_ORDER: "/vendedor/pedidos", ORDER_CANCELLED_BY_CUSTOMER: "/vendedor/pedidos", ORDER_EDITED_BY_CUSTOMER: "/vendedor/pedidos",
  ORDER_OVERDUE: "/vendedor/pedidos", NEW_CUSTOMER: "/vendedor/clientes", NEW_MESSAGE: "/vendedor/mensajes", LOW_STOCK: "/vendedor/productos",
  VENDOR_STAFF_OUT_OF_STOCK: "/vendedor/usuarios", SUPPORT_CASE: "/vendedor/pedidos",
  ORDER_REMINDER: "/vendedor/pedidos", ORDER_CANCEL_WARNING: "/vendedor/pedidos", ORDER_AUTO_CANCELLED: "/vendedor/pedidos", ORDER_DELAYED: "/vendedor/pedidos",
  SUPPORT_ACCESS: "/vendedor", STAFF_REVIEW_REQUEST: "/vendedor/usuarios", STAFF_JOINED: "/vendedor/usuarios", AGENT_ORDER_PENDING: "/vendedor/pedidos", STAFF_PAYOUT_REQUEST: "/vendedor/usuarios",
  AGENT_REQUEST: "/vendedor/agentes", AGENT_PAYOUT_REQUEST: "/vendedor/agentes?tab=pagos",
  AGENT_ORDER_RECEIVED: "/vendedor/mis-ventas?tab=pedidos", INVOICE_CLIENT_SIGNED: "/vendedor/facturas", INVOICE_ORDER_CANCELLED: "/vendedor/facturas", ORDER_AUTO_DELIVERED: "/vendedor/pedidos",
};
// refCode de los avisos de cobro de un plan sin insignia (planBilling.service.js): son ADMIN_NOTICE, pero llevan a
// Suscripción, donde se paga, y comparten etiqueta para que cada aviso de cobro reemplace al anterior en el teléfono.
export const PLAN_BILLING_REF = "PLAN_BILLING";
// Avisos de un pedido que sigue esperando: cada uno con su etiqueta (si usaran la del pedido nuevo, el teléfono los
// trataría como el mismo aviso) y el enlace que abre ese pedido.
const ORDER_FOLLOW_UP_TAG = { ORDER_OVERDUE: "overdue", ORDER_REMINDER: "reminder", ORDER_CANCEL_WARNING: "warning", ORDER_AUTO_CANCELLED: "autoclosed", ORDER_DELAYED: "delayed" };

async function onCreated({ model, args, result }) {
  if (!result) return;
  switch (model) {
    case "VendorNotification": {
      // Hecho por el admin sin marcar "Avisar a la tienda": queda en el historial de la campana, sin push ni aviso en vivo.
      if (requestContext()?.notifyVendor === false) return;
      const cat = VENDOR_NOTIF_CATEGORY[result.type] ?? "account";
      const planBilling = result.type === "ADMIN_NOTICE" && result.refCode === PLAN_BILLING_REF;
      const url = VENDOR_NOTIF_URL[result.type] ?? (planBilling || String(result.type).startsWith("VERIFICATION") || String(result.type).startsWith("TRIAL") ? "/vendedor/verificacion" : "/vendedor");
      // Los avisos de pedido nuevo ya tienen su propia ventana y sonido en el panel: aquí solo viaja el push y el refresco.
      // Al pedido nuevo se le suma el detalle (productos, quién recibe, dónde) para la tarjeta del aviso y la foto para Android.
      let detail;
      let image;
      // Avisos de un pedido: al personal asignado a otro punto de venta no le llegan.
      const about = cat === "orders" && result.refCode ? await prisma.order.findFirst({ where: { vendorId: result.vendorId, code: result.refCode }, select: { pointId: true } }) : null;
      if (result.type === "NEW_ORDER" && result.refCode) {
        const order = await prisma.order.findFirst({
          where: { vendorId: result.vendorId, code: result.refCode },
          include: { items: { include: { product: { select: { images: true } } } }, vendor: { select: { companyName: true } } },
        });
        if (order) {
          detail = { ...(await orderNoticeDetail(order)), audience: "vendor" };
          image = detail.image ?? undefined;
        }
      }
      // El de pedido atrasado lleva su propia etiqueta: si usara la del pedido nuevo, el sistema lo trataría como el mismo aviso.
      const followUp = ORDER_FOLLOW_UP_TAG[result.type];
      const tag = followUp ? `${followUp}-${result.refCode}` : planBilling ? `plan-billing-${result.vendorId}` : `vn-${result.refCode ?? result.id}`;
      // GROWTH_TIP lleva en refCode la ruta que abre (el producto para compartir, Productos...).
      const growthPath = result.type === "GROWTH_TIP" && String(result.refCode ?? "").startsWith("/") ? result.refCode : null;
      const link = growthPath ?? (followUp && result.refCode ? `/vendedor/pedidos?buscar=${encodeURIComponent(result.refCode)}` : url);
      // Aviso personal (un pedido con el código de un agente): solo a esa persona. El WhatsApp y el correo salen aparte
      // (lib/agentOrderNotices.js), con su propio respaldo.
      if (result.userId) {
        return notifyUsers([result.userId], { category: cat, app: "VENDOR", title: result.title, body: result.body, url: link, tag, urgency: "high", type: result.type, whatsapp: false });
      }
      // Avisos del equipo y de su dinero: solo al dueño (ni al teléfono ni a la campana de los demás usuarios).
      if (OWNER_ONLY_NOTIFICATION_TYPES.includes(result.type)) {
        const owner = await prisma.vendor.findUnique({ where: { id: result.vendorId }, select: { userId: true } });
        const payload = { category: cat, app: "VENDOR", title: result.title, body: result.body, url: link, tag, urgency: "normal", type: result.type };
        if (result.type !== "STAFF_ACTIVITY") void enqueueVendorNotice(result.vendorId, payload).catch((err) => console.error("[whatsapp] aviso a tienda:", err.message));
        return owner ? notifyUsers([owner.userId], { ...payload, whatsapp: false }) : undefined;
      }
      return notifyVendor(result.vendorId, { ...(about ? { orderPointId: about.pointId } : {}), category: cat, app: "VENDOR", title: result.title, body: result.body, url: link, tag, urgency: cat === "orders" ? "high" : "normal", detail, image, type: result.type, ...(planBilling ? { whatsappKind: "VENDOR:subscription" } : VENDOR_NOTIF_WHATSAPP[result.type] ? { whatsappKind: VENDOR_NOTIF_WHATSAPP[result.type] } : {}) });
    }
    case "Vendor": {
      // Por WhatsApp sale aparte, con los datos de la tienda (notifyAdminsNewVendor).
      return notifyAdmins({ category: "vendors", title: "Nueva tienda registrada", body: result.companyName ?? "Una tienda nueva se registró.", url: "/admin/tiendas", tag: `vendor-${result.id}`, whatsapp: false });
    }
    case "VendorMessage": {
      if (result.senderRole === "ADMIN") return notifyVendor(result.vendorId, { category: "messages", title: "Mensaje de la plataforma", body: result.body ?? "Tienes un mensaje nuevo.", url: "/vendedor/mensajes", tag: `msg-${result.vendorId}` });
      const v = await prisma.vendor.findUnique({ where: { id: result.vendorId }, select: { companyName: true } });
      return notifyAdmins({ category: "messages", title: `Mensaje de ${v?.companyName ?? "una tienda"}`, body: result.body ?? "", url: `/admin/mensajes/${result.vendorId}`, tag: `msg-${result.vendorId}` });
    }
    case "Suggestion":
      return notifyAdmins({ category: "approvals", title: "Nueva sugerencia", body: String(result.message ?? result.body ?? result.title ?? "Alguien envió una sugerencia.").slice(0, 140), url: "/admin/sugerencias", tag: `sug-${result.id}` });
    case "SupportCase":
      if (result.vendorId) return notifyVendor(result.vendorId, { category: "orders", title: result.kind === "ORDER" ? "Problema con un pedido" : "Caso de soporte", body: `${result.name ?? "Un cliente"} reportó un problema.`, url: "/vendedor/pedidos", tag: `case-${result.id}` });
      return notifyAdmins({ category: "approvals", title: result.kind === "ORDER" ? "Problema con un pedido" : "Problema con la web", body: result.name ?? "", url: "/admin/casos-soporte", tag: `case-${result.id}` });
    case "Report":
      return notifyAdmins({ category: "approvals", title: "Nuevo reporte", body: "Alguien reportó un producto, una tienda o un anuncio.", url: "/admin/reportes-fraude", tag: `rep-${result.id}` });
    case "Review":
      // Bloque 160: una reseña de 4 o 5 estrellas trae la idea de compartirla.
      return notifyVendor(result.vendorId, { category: "reviews", title: Number(result.rating) >= 4 ? "Reseña nueva: ¡te felicitan!" : "Reseña nueva", body: `${String(result.comment ?? "").slice(0, 140) || "Recibiste una reseña."}${Number(result.rating) >= 4 ? " Respóndela y compártela: una buena reseña convence a quien todavía no te conoce." : ""}`, url: "/vendedor/resenas", tag: `rev-${result.id}` });
    case "VendorCustomer": {
      const v = args?.data;
      await prisma.vendorNotification.create({ data: { vendorId: result.vendorId, type: "NEW_CUSTOMER", title: "Cliente nuevo", body: `${result.name ?? v?.name ?? "Un cliente"} te compró por primera vez.` } });
      return;
    }
    // ErrorLog no avisa desde aquí: logError (lib/errorLog.js) ya avisa al admin de cada error nuevo, y los dos juntos
    // mandaban dos alertas por el mismo fallo.
    default:
  }
}

export function installNotifyHooks() {
  setMutationHook((info) => {
    void onMutation(info).catch(() => {});
    if (info.operation === "create") void onCreated(info).catch(() => {});
  });
}

// Aviso al cliente por el movimiento de su pedido (lo llama recordOrderEvent). Los cambios que hizo el propio cliente no se le avisan.
const CUSTOMER_ORDER_COPY = {
  CONFIRMED: ["Pedido confirmado", "La tienda confirmó tu pedido."],
  PREPARING: ["Preparando tu pedido", "La tienda está preparando tu pedido."],
  READY: ["Tu pedido fue enviado", "La tienda ya envió tu pedido."],
  DELIVERED: ["Pedido entregado", "Tu pedido fue entregado. ¡Gracias por comprar!"],
  CANCELLED: ["Pedido cancelado", "La tienda canceló tu pedido."],
  // Cerrado por el sistema: sin culpar a la tienda, y con el camino para retomarlo.
  AUTO_CANCELLED: ["Tu pedido no se confirmó a tiempo", "La tienda no alcanzó a confirmarlo. Puedes escribirle directo para retomarlo."],
  REACTIVATED: ["Tu pedido está activo otra vez", "La tienda retomó tu pedido y lo está revisando."],
  INVOICE_SENT: ["Factura de tu pedido", "La tienda te envió la factura."],
  WARRANTY_SENT: ["Garantía de tu pedido", "La tienda te envió la garantía."],
};

export async function notifyCustomerOrderEvent(orderId, type, detail) {
  let copy = CUSTOMER_ORDER_COPY[type];
  if (!copy || String(detail ?? "").startsWith("Cliente")) return;
  const order = await prisma.order.findUnique({ where: { id: orderId }, select: { code: true, customerId: true, fulfillment: true, shippingSource: true, vendor: { select: { companyName: true } } } });
  if (!order?.customerId) return;
  // "Listo": con envío salió hacia el cliente; si lo recoge, ya lo recolectó.
  if (type === "READY") copy = isPickupOrder(order) ? ["Pedido recolectado", "La tienda marcó tu pedido como recolectado."] : ["Tu pedido fue enviado", "La tienda ya envió tu pedido."];
  const reason = type === "CANCELLED" && detail ? ` Motivo: ${String(detail).slice(0, 100)}` : "";
  await notifyUsers([order.customerId], {
    category: "order_status",
    title: `${copy[0]} · ${order.code}`,
    body: `${order.vendor?.companyName ?? "La tienda"}: ${copy[1]}${reason}`,
    url: "/cuenta/panel?tab=orders",
    tag: `order-${order.code}`,
  });
}

// Aviso del admin a una tienda por un cambio que hoy no tiene aviso propio (bloqueo, desbloqueo, cambio de plan, reactivación).
// Solo si el admin marcó "Avisar a la tienda" en esa acción; queda en la campana del panel y llega como push.
export async function adminNoticeToVendor(vendorId, title, body) {
  if (requestContext()?.notifyVendor !== true) return;
  await prisma.vendorNotification.create({ data: { vendorId, type: "ADMIN_NOTICE", title, body: String(body).slice(0, 500) } }).catch(() => {});
}
