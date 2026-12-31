import { env } from "../config/env.js";
import { money } from "../lib/orderSummary.js";
import { siteLink } from "../lib/siteUrl.js";

// Textos de los mensajes de WhatsApp. Todo sale de datos del sistema. La única parte escrita por IA es la motivación entre
// semana (motivationText), que llega ya revisada desde jobs/vendorMotivation.job.js; si no llega, sale la plantilla fija.
// Forma de todos: un ícono y el título en negrita, dos o tres líneas con lo que importa, el enlace y el pie con la
// referencia. Cortos a propósito: se leen en la notificación sin abrir el chat.
// WhatsApp marca *negrita* y _cursiva_ con símbolos; por eso se quitan de los datos que escribe la gente.

const FOOTER = "Baznova · Responde BAJA para dejar de recibir estos avisos";

export function clean(text, max = 300) {
  const flat = String(text ?? "").replace(/[*_~`]/g, "").replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max - 1).trimEnd()}…` : flat;
}

// Texto que escribió el admin (mensaje masivo): conserva los saltos de línea y el formato de WhatsApp que puso a propósito.
function cleanMultiline(text, max) {
  const lines = String(text ?? "").replace(/\r/g, "").split("\n").map((l) => l.replace(/[ \t]+/g, " ").trim());
  const joined = lines.join("\n").replace(/\n{3,}/g, "\n\n").trim();
  return joined.length > max ? `${joined.slice(0, max - 1).trimEnd()}…` : joined;
}

function link(url) {
  if (!url || url === "/") return env.frontendUrl;
  if (/^https?:\/\//.test(url)) return url;
  return siteLink(url);
}

function withFooter(lines, ref) {
  const footer = ref ? `${FOOTER} · Ref. ${ref}` : FOOTER;
  return [...lines, "", `_${footer}_`].join("\n");
}

// Quita líneas vacías repetidas y las del principio o el final (pasa cuando un dato no viene).
function tidy(lines) {
  const out = [];
  for (const line of lines) {
    if (line === null || line === undefined || line === false) continue;
    if (line === "" && (out.length === 0 || out[out.length - 1] === "")) continue;
    out.push(line);
  }
  while (out[out.length - 1] === "") out.pop();
  return out;
}

function heading(icon, title) {
  return `${icon} *${clean(title, 90)}*`;
}

function orderLines(detail) {
  const lines = [];
  for (const item of (detail.items ?? []).slice(0, 5)) {
    lines.push(`• ${item.quantity} × ${clean(item.name, 60)}${item.size ? ` (${clean(item.size, 20)})` : ""}`);
  }
  const more = (detail.more ?? 0) + Math.max(0, (detail.items?.length ?? 0) - 5);
  if (more > 0) lines.push(more === 1 ? "y 1 producto más" : `y ${more} productos más`);
  return lines;
}

// ── Tiendas ───────────────────────────────────────────────────────────────────────────────────────────────

const VENDOR_ICON = {
  NEW_ORDER: "🛒",
  ORDER_OVERDUE: "⏰",
  ORDER_REMINDER: "⏰",
  ORDER_CANCEL_WARNING: "⚠️",
  ORDER_AUTO_CANCELLED: "⛔",
  ORDER_DELAYED: "⏳",
  ORDER_CANCELLED_BY_CUSTOMER: "❌",
  ORDER_EDITED_BY_CUSTOMER: "✏️",
  SUPPORT_CASE: "🆘",
  NEW_CUSTOMER: "🙌",
  NEW_MESSAGE: "💬",
  LOW_STOCK: "📦",
  VENDOR_STAFF_OUT_OF_STOCK: "📦",
  VENDOR_SUSPENDED: "⏸️",
  INACTIVITY_WARNING: "⏳",
  GROWTH_TIP: "🚀",
};
const VENDOR_CATEGORY_ICON = { orders: "🛒", customers: "🙌", messages: "💬", stock: "📦", reviews: "⭐", account: "🔔", growth: "🚀" };

const VENDOR_LINK_LABEL = {
  orders: "Ábrelo aquí",
  customers: "Ver tus clientes",
  messages: "Leer el mensaje",
  stock: "Revisar tus productos",
  reviews: "Ver la reseña",
  account: "Abrir tu panel",
  growth: "Ábrelo aquí",
};

// Pedido nuevo para la tienda: lo necesario para decidir sin abrir el panel.
function storeNewOrder({ detail, url }) {
  return tidy([
    heading("🛒", `Pedido nuevo · ${detail.code}`),
    "",
    ...orderLines(detail),
    "",
    detail.total ? `Total: *${clean(detail.total, 60)}*` : null,
    detail.shipping ? `Envío: ${clean(detail.shipping, 60)}` : null,
    detail.buyer ? `Cliente: ${clean(detail.buyer, 60)}` : null,
    detail.recipient?.name ? `Recibe: ${clean(detail.recipient.name, 60)}${detail.recipient.phone ? ` (${clean(detail.recipient.phone, 20)})` : ""}` : null,
    detail.point ? `Punto de venta: ${clean(detail.point, 60)}` : null,
    detail.agent?.name ? `Vinculado a su agente de ventas: ${clean(detail.agent.name, 60)}${detail.agent.code ? ` (${clean(detail.agent.code, 12)})` : ""}` : null,
    detail.pickup ? clean(detail.pickup, 160) : null,
    detail.place ? `Entrega: ${clean(detail.place, 100)}` : null,
    "",
    `Confírmalo aquí: ${link(url)}`,
  ]);
}

function generic({ title, body, url }, icon, label) {
  return tidy([heading(icon, title), clean(body, 280) || null, "", `${label}: ${link(url)}`]);
}

function isOrderDetail(payload) {
  return payload.detail?.kind === "order" && Boolean(payload.detail.code);
}

// Aviso para la tienda. `payload` es el mismo que recibe notifyVendor (lib/notify.js).
// Solicitud de soporte (lib/supportAccess.js): la tienda la decide aquí mismo respondiendo CONFIRMAR o RECHAZAR; la respuesta la
// atiende services/supportWhatsapp.service.js.
function supportRequestText(payload, ref) {
  const reason = String(payload.body ?? "").match(/«([^»]+)»/)?.[1];
  return withFooter(
    tidy([
      heading("🛟", "Soporte de Baznova pide entrar a tu panel"),
      reason ? `Motivo: ${clean(reason, 220)}` : null,
      "Si lo permites, soporte podrá ver tu panel y su pantalla y corregir tus productos y ajustes. Nunca ve tu contraseña, tus documentos, tus clientes ni tus mensajes, ni cambia tu plan, tus pagos o tus datos de contacto. Dura 24 horas.",
      "",
      "*Responde con una palabra:*",
      "✅ *CONFIRMAR* para dar el acceso",
      "❌ *RECHAZAR* para no darlo",
      "",
      `También puedes decidirlo en tu panel: ${link("/vendedor")}`,
    ]),
    ref
  );
}

export function vendorNoticeText(payload, ref) {
  if (payload.type === "SUPPORT_ACCESS") return supportRequestText(payload, ref);
  const lines = payload.type === "NEW_ORDER" && isOrderDetail(payload)
    ? storeNewOrder(payload)
    : generic(
      payload,
      VENDOR_ICON[payload.type] ?? VENDOR_CATEGORY_ICON[payload.category] ?? "🔔",
      VENDOR_LINK_LABEL[payload.category] ?? "Abrir tu panel",
    );
  return withFooter(lines, ref);
}

// ── Mesas (al personal) ──────────────────────────────────────────────────────────────────────────────────

// Líneas de una cuenta de mesa: las iguales se juntan ("3 × Café"). `max` evita mensajes interminables.
function tableLines(items, max = 15) {
  const grouped = new Map();
  for (const i of items ?? []) {
    const key = `${i.name}|${i.price}|${i.currency}`;
    const row = grouped.get(key);
    if (row) row.quantity += i.quantity;
    else grouped.set(key, { ...i });
  }
  const rows = [...grouped.values()];
  const lines = rows.slice(0, max).map((i) => `• ${i.quantity} × ${clean(i.name, 60)} · ${money(Number(i.price) * i.quantity, i.currency)}`);
  if (rows.length > max) lines.push(rows.length - max === 1 ? "y 1 producto más" : `y ${rows.length - max} productos más`);
  return lines;
}

const accountLine = (data) => [`Cuenta #${data.orderNumber}`, data.customerName ? `Cliente: ${clean(data.customerName, 40)}` : null].filter(Boolean).join(" · ");

// Cuenta nueva o consumo sumado a una cuenta abierta. `data`: { storeName, tableName, orderNumber, customerName, newItems,
// items, total, opened, byName, pending, url }.
export function tableAccountText(data, ref) {
  const title = data.opened
    ? `${clean(data.tableName, 40)} · ${data.byName ? "Cuenta abierta" : "Pedido nuevo"}`
    : `${clean(data.tableName, 40)} · ${data.byName ? "Se sumó consumo" : "Pidió más"}`;
  return withFooter(tidy([
    heading(data.opened ? "🍽️" : "➕", title),
    clean(data.storeName, 60),
    accountLine(data),
    data.byName ? `Lo agregó: ${clean(data.byName, 40)}` : null,
    "",
    data.opened ? null : "Recién pedido:",
    ...tableLines(data.newItems),
    ...(data.opened ? [] : ["", "La cuenta completa:", ...tableLines(data.items)]),
    "",
    `Total de la cuenta: *${clean(data.total, 80)}*`,
    data.pending ? "Falta confirmarlo en el panel." : null,
    "",
    `Ver la cuenta: ${link(data.url)}`,
  ]), ref);
}

// Cuenta abierta sin actividad (jobs/tableReminder.job.js).
export function tableReminderText(data, ref) {
  return withFooter(tidy([
    heading("⏰", `${clean(data.tableName, 40)} · ${data.pending ? "Pedido sin confirmar" : "Cuenta sin cobrar"}`),
    clean(data.storeName, 60),
    accountLine(data),
    `Lleva ${data.minutes} min sin actividad.`,
    "",
    ...tableLines(data.items),
    "",
    `Total: *${clean(data.total, 80)}*`,
    data.pending ? "Confírmalo o cancélalo en el panel." : "Si ya pagaron, márcala como cobrada para liberar la mesa.",
    "",
    `Ver la cuenta: ${link(data.url)}`,
  ]), ref);
}

// ── Clientes ──────────────────────────────────────────────────────────────────────────────────────────────

// Los avisos de cliente no traen tipo: el ícono sale de cómo empieza el título (lib/notify.js, orders.controller.js...).
const CUSTOMER_ICONS = [
  [/^pedido recibido/i, "🧾"],
  [/^pedido confirmado/i, "✅"],
  [/^preparando/i, "👨‍🍳"],
  [/^tu pedido está listo/i, "📦"],
  [/^pedido entregado/i, "🎉"],
  [/^pedido cancelado/i, "❌"],
  [/no se confirmó/i, "⚠️"],
  [/retraso/i, "⏳"],
  [/activo otra vez/i, "🔄"],
  [/^(factura|garantía)/i, "📄"],
  [/punto/i, "⭐"],
];
function customerIcon(title) {
  return CUSTOMER_ICONS.find(([re]) => re.test(String(title ?? "")))?.[1] ?? "🔔";
}

// Pedido recién hecho, para quien lo compró.
function customerOrder({ title, detail, url }) {
  return tidy([
    heading(customerIcon(title), title),
    `Pedido ${clean(detail.code, 30)}${detail.store ? ` en ${clean(detail.store, 60)}` : ""}`,
    "",
    ...orderLines(detail),
    "",
    detail.total ? `Total: *${clean(detail.total, 60)}*` : null,
    detail.shipping ? `Envío: ${clean(detail.shipping, 60)}` : null,
    detail.point ? `Punto de venta: ${clean(detail.point, 60)}` : null,
    detail.pickup ? clean(detail.pickup, 160) : null,
    detail.place ? `Entrega: ${clean(detail.place, 100)}` : null,
    "",
    "Te avisamos aquí cuando la tienda lo confirme.",
    `Síguelo aquí: ${link(url)}`,
  ]);
}

// Aviso para el cliente. `payload` es el mismo que recibe notifyUsers.
export function customerNoticeText(payload, ref) {
  const lines = isOrderDetail(payload)
    ? customerOrder(payload)
    : generic(payload, customerIcon(payload.title), "Míralo aquí");
  return withFooter(lines, ref);
}

// ── Admin ─────────────────────────────────────────────────────────────────────────────────────────────────

const ADMIN_ICON = { vendors: "🏪", approvals: "📋", errors: "🚨", messages: "💬" };

// Avisos del panel de admin (lo mismo que llega a la campanita y al correo del admin, en corto).
export function adminNoticeText(payload, ref) {
  const lines = generic(payload, ADMIN_ICON[payload.category] ?? "🔔", "Revísalo aquí");
  return withFooter(lines, ref);
}

// Tienda nueva: los datos clave del correo de "tienda nueva" (services/adminReports.service.js).
export function adminNewVendorText(summary, ref) {
  const lines = tidy([
    heading("🏪", "Tienda nueva registrada"),
    `*${clean(summary.companyName, 80)}*`,
    summary.category ? `Rubro: ${clean(summary.category, 60)}` : null,
    summary.place ? `Lugar: ${clean(summary.place, 100)}` : null,
    summary.ownerName ? `Dueño: ${clean(summary.ownerName, 60)}` : null,
    summary.whatsapp ? `WhatsApp: ${clean(summary.whatsapp, 20)}` : null,
    summary.planName ? `Plan: ${clean(summary.planName, 40)}` : null,
    "",
    `Ver la tienda: ${link(`/admin/tiendas/${summary.id}`)}`,
  ]);
  return withFooter(lines, ref);
}

const signedPct = (now, before) => {
  if (!before) return "";
  const pct = Math.round(((now - before) / before) * 100);
  return pct === 0 ? " (igual que la semana pasada)" : ` (${pct > 0 ? "+" : ""}${pct} % frente a la semana pasada)`;
};

// Resumen semanal de la plataforma (sábados). Los números del correo, en corto; el análisis completo queda en el correo.
export function adminWeeklyText(report, ref) {
  const s = report.stats ?? {};
  const t = report.traffic ?? {};
  const lines = tidy([
    heading("📊", "Tu semana en Baznova"),
    `Del ${clean(report.rangeLabel, 60)}`,
    "",
    `• Pedidos: ${count(s.orders)}${signedPct(s.orders, s.ordersPrev)}`,
    `• Tiendas nuevas: ${count(report.newVendors?.length ?? 0)}`,
    `• Clientes nuevos: ${count(s.newCustomers)}${signedPct(s.newCustomers, s.newCustomersPrev)}`,
    t.sessions != null ? `• Visitas al sitio: ${count(t.sessions)}${signedPct(t.sessions, t.sessionsPrev)}` : null,
    s.activeStores != null ? `• Tiendas activas: ${count(s.activeStores)}` : null,
    report.scan?.length ? "" : null,
    report.scan?.length ? "*Para revisar*" : null,
    ...(report.scan ?? []).slice(0, 3).map((line) => `• ${clean(line, 140)}`),
    report.insight?.resumen ? "" : null,
    report.insight?.resumen ? clean(report.insight.resumen, 400) : null,
    "",
    "El análisis completo te llegó al correo.",
    `Abrir el panel: ${link("/admin")}`,
  ]);
  return withFooter(lines, ref);
}

// ── Resumen semanal de la tienda ──────────────────────────────────────────────────────────────────────────

// Los números salen de la base; el consejo es el mismo texto del correo y, si la IA no respondió esa semana, el mensaje
// sale igual, sin esa parte (jobs/weeklyVendorSummary.job.js).
const HAVANA = "America/Havana";
const shortDate = (d) => new Intl.DateTimeFormat("es", { day: "numeric", month: "long", timeZone: HAVANA }).format(d);
const count = (n) => new Intl.NumberFormat("es").format(Number(n) || 0);
const plural = (n, one, many) => `${count(n)} ${Number(n) === 1 ? one : many}`;
// Tiempo corto y legible: "45 s" o "1 min 20 s".
const seconds = (n) => {
  const t = Math.max(1, Math.round(Number(n) || 0));
  if (t < 60) return `${t} s`;
  const m = Math.floor(t / 60);
  const r = t % 60;
  return r ? `${m} min ${r} s` : `${m} min`;
};

// "agregado 5 veces, ahora en 3 carritos": solo lo que es mayor que cero.
function cartLine({ times, carts }) {
  return [
    times ? `agregado ${plural(times, "vez", "veces")}` : null,
    carts ? `${times ? "ahora " : ""}en ${plural(carts, "carrito", "carritos")}` : null,
  ].filter(Boolean).join(", ");
}

export function weeklySummaryText({ vendor, stats, pending, insight }, ref) {
  const end = new Date();
  const start = new Date(end.getTime() - 6 * 24 * 60 * 60 * 1000);
  const lines = [
    heading("📊", "Tu semana en Baznova"),
    `${clean(vendor?.companyName, 80)} · del ${shortDate(start)} al ${shortDate(end)}`,
  ];
  // Bloque 160: solo las cifras que no son cero. Una tienda sin movimiento no recibe una lista de ceros: ve su tienda (productos
  // y salud) y cuánta gente entró a la plataforma. Los números siempre son los reales.
  const showcase = [
    stats.storeViews ? `• Visitas a tu tienda: ${count(stats.storeViews)}` : null,
    stats.productViews ? `• Vistas de tus productos: ${count(stats.productViews)}` : null,
    stats.clicks ? `• Clics en tus productos: ${count(stats.clicks)}${stats.visitors ? ` (${plural(stats.visitors, "persona", "personas")})` : ""}` : null,
  ].filter(Boolean);
  const nowViews = (stats.storeViews ?? 0) + (stats.productViews ?? 0);
  // Solo la subida: una bajada no ayuda a nadie a vender más.
  if (stats.prevWeekViews && nowViews > stats.prevWeekViews) {
    const diff = Math.round(((nowViews - stats.prevWeekViews) / stats.prevWeekViews) * 100);
    if (diff > 0) showcase.push(`• 📈 +${diff} % de vistas que la semana anterior`);
  }
  if (stats.newFavorites) showcase.push(`• Favoritos nuevos: ${count(stats.newFavorites)}`);
  if (stats.productRequests) showcase.push(`• Pidieron productos agotados: ${count(stats.productRequests)}`);
  if (showcase.length) lines.push("", "*Tu vitrina*", ...showcase);
  else {
    lines.push("", "*Tu tienda*");
    if (stats.activeProducts) lines.push(`• ${plural(stats.activeProducts, "producto publicado", "productos publicados")}`);
    if (stats.health?.score) lines.push(`• Salud de tu tienda: ${count(stats.health.score)} de 100`);
  }
  if (stats.platformVisits) lines.push(`• 🌎 ${plural(stats.platformVisits, "persona entró", "personas entraron")} a Baznova esta semana`);

  if (stats.orders || stats.sales || stats.autoCancelled) {
    lines.push("", "*Tus ventas*");
    if (stats.orders) lines.push(`• Pedidos: ${count(stats.orders)}${stats.cancelled ? ` (${plural(stats.cancelled, "cancelado", "cancelados")})` : ""}`);
    if (stats.sales) lines.push(`• Vendiste: ${count(stats.sales)} ${clean(stats.currency, 8)}`);
    if (stats.avgResponseMinutes != null) lines.push(`• Respondiste en ${plural(stats.avgResponseMinutes, "minuto", "minutos")} de promedio`);
    if (stats.autoCancelled) lines.push(`• Se cerraron solos por no responder: ${count(stats.autoCancelled)}`);
  }

  // Productos en carritos: solo si alguien agregó alguno (stats.cartProducts viene vacío si no).
  const inCarts = (stats.cartProducts ?? []).slice(0, 5);
  if (inCarts.length) {
    lines.push("", "*🛒 En los carritos de tus clientes*");
    for (const p of inCarts) lines.push(`• ${clean(p.name, 50)}: ${cartLine(p)}`);
    if (stats.canOfferCarts) lines.push(`Lánzales una oferta: ${link("/vendedor/ofertas-tienda")}`);
  }
  const highlighted = (stats.homeHighlights ?? []).slice(0, 3);
  if (highlighted.length) {
    lines.push("", "*⭐ Pueden salir destacados en la portada*");
    for (const p of highlighted) lines.push(`• ${clean(p.name, 50)}: ${clean(p.label, 20)}`);
  }
  const top = (stats.topProducts ?? []).slice(0, 3);
  if (top.length) {
    lines.push("", "*Lo más visto*");
    top.forEach((p, i) => lines.push(`${i + 1}. ${clean(p.name, 50)} (${plural(p.clicks, "clic", "clics")})`));
  }
  const dwell = (stats.dwellTop ?? []).slice(0, 3);
  if (dwell.length) {
    lines.push("", "*Donde más se detuvieron*");
    dwell.forEach((p, i) => lines.push(`${i + 1}. ${clean(p.name, 50)} (${seconds(p.avgSeconds)} de promedio)`));
  }
  const cold = (stats.viewedNoOrders ?? []).slice(0, 2);
  if (cold.length) {
    lines.push("", "*Muy vistos, sin pedidos todavía*");
    for (const p of cold) lines.push(`• ${clean(p.name, 50)} (${plural(p.views, "vista", "vistas")}): revisa foto, precio y descripción`);
  }
  if (stats.peak) lines.push("", `🕖 Tu mejor momento: ${clean(stats.peak, 80)}. Publica un poco antes.`);
  if (pending?.length) {
    lines.push("", "*Pendiente ahora*");
    for (const p of pending.slice(0, 3)) lines.push(`• ${clean(p.label, 120)}`);
  }
  // El producto para compartir: el más visto, o uno de sus productos elegido para esta semana (nunca se llama "más visto").
  const f = stats.featured;
  if (f?.slug && f.vendorSlug) {
    lines.push("", f.mostViewed ? "*Tu producto más visto*" : "*Tu producto destacado de la semana*", clean(f.name, 60),
      "Compártelo en tu estado y en tus grupos de WhatsApp:", link(`/producto/${f.vendorSlug}/${f.slug}`));
  }
  const advice = sentences(insight?.resumen, 480);
  if (advice) lines.push("", "*Consejo de la semana*", advice);
  lines.push("", `Abre tu panel: ${link("/vendedor")}`);
  return withFooter(lines, ref);
}

// Corta un texto largo en la última oración completa que cabe (antes se cortaba a mitad de palabra: "Te invito a e…").
export function sentences(text, max) {
  const flat = clean(text, 5000);
  if (flat.length <= max) return flat;
  const cut = flat.slice(0, max);
  const end = Math.max(cut.lastIndexOf(". "), cut.lastIndexOf("! "), cut.lastIndexOf("? "));
  return end > max * 0.4 ? cut.slice(0, end + 1) : clean(flat, max);
}

// Recordatorio a la tienda que lleva una semana o más sin entrar a su panel (jobs/vendorLifecycle.job.js). Es un saludo,
// no un reclamo. La pausa automática solo se menciona en el último mes antes de que ocurra: dicha desde el día 7 asusta
// sin motivo, y callada al final sería una sorpresa.
const PAUSE_WARNING_DAYS = 30;
export function vendorInactivityText({ companyName, daysInactive, pauseAfterDays }, ref) {
  const nearPause = pauseAfterDays && daysInactive >= pauseAfterDays - PAUSE_WARNING_DAYS;
  return withFooter(tidy([
    heading("👋", "Te extrañamos en Baznova"),
    `Hola, ${clean(companyName, 60)}. Hace ${count(daysInactive)} días que no entras a tu panel.`,
    "Tus productos y pedidos siguen como los dejaste. Pasa cuando puedas a ver si tienes pedidos o mensajes nuevos.",
    "Entras con el correo y la contraseña de tu tienda; si la olvidaste, la cambias en la misma pantalla.",
    nearPause ? `Si pasan ${count(pauseAfterDays)} días sin entrar, tu tienda se pausa sola. No se borra nada.` : null,
    "",
    `Abre tu panel: ${link("/vendedor")}`,
  ]), ref);
}

// Cómo entrar, para una tienda recién creada a la que nadie ha vuelto (jobs/vendorAccessGuide.job.js).
export function vendorAccessText({ companyName, hasProducts }, ref) {
  return withFooter(tidy([
    heading("🔑", "Así entras a tu tienda"),
    `Hola, ${clean(companyName, 60)}. Tu tienda ya está creada en Baznova.`,
    "1. Abre el enlace de abajo.",
    "2. Escribe el correo y la contraseña con los que creaste la tienda.",
    "3. Si no recuerdas la contraseña, toca «¿Olvidaste tu contraseña?».",
    hasProducts ? null : "Sube tu primer producto con una foto: sin productos, tus clientes todavía no ven tu tienda.",
    "",
    `Entrar a mi tienda: ${link("/vendedor/ingresar")}`,
  ]), ref);
}

// ── Motivación entre semana ──────────────────────────────────────────────────────────────────────────

// Martes: lo que la tienda tiene delante esta semana (lo más urgente primero). Jueves: una idea para vender más, distinta
// según cómo está la tienda y que va rotando por semana. Todo sale de sus propios números: nunca dos tiendas reciben el
// mismo texto, y una tienda no recibe el mismo texto dos semanas seguidas.
function tuesdayLines(d, name) {
  if (!d.products) {
    return [heading("📸", "Tu primer producto te espera"), `Hola, ${name}. Tu tienda ya está creada, pero tus clientes todavía no la ven porque no tiene productos.`,
      "Sube el primero hoy: con una foto, el nombre y el precio ya se muestra y te pueden encontrar.", "", `Subir un producto: ${link("/vendedor/productos")}`];
  }
  if (d.pending) {
    return [heading("⏰", "Tienes pedidos esperando"), `Hola, ${name}. Tienes ${plural(d.pending, "pedido", "pedidos")} sin confirmar.`,
      "Responder rápido es lo que hace que un cliente vuelva a comprarte.", "", `Verlos aquí: ${link("/vendedor/pedidos")}`];
  }
  if (d.orders) {
    return [heading("🎉", "Buena semana"), `Hola, ${name}. En los últimos 7 días recibiste ${plural(d.orders, "pedido", "pedidos")}.`,
      "Sigue así: revisa que tus productos tengan stock y el precio al día para no perder ninguno.", "", `Abre tu panel: ${link("/vendedor")}`];
  }
  if (d.views) {
    return [heading("👀", "Te están mirando"), `Hola, ${name}. En los últimos 7 días tu tienda y tus productos se vieron ${plural(d.views, "vez", "veces")}.`,
      "Una buena foto y una descripción clara ayudan a que esas visitas terminen en pedidos.", "", `Revisa tus productos: ${link("/vendedor/productos")}`];
  }
  return [heading("💪", "Esta semana es tuya"), `Hola, ${name}. Tienes ${plural(d.products, "producto publicado", "productos publicados")} en Baznova.`,
    "Comparte tu tienda en tus estados y grupos de WhatsApp para que más gente la conozca:", "", link(`/tienda/${d.slug}`)];
}

function thursdayLines(d, name) {
  if (!d.products) {
    return [heading("🛍️", "¿Qué vas a vender esta semana?"), `Hola, ${name}. Tu tienda sigue sin productos y por eso tus clientes no la ven.`,
      "Empieza por lo que más vendes. Con un solo producto bien presentado ya se muestra.", "", `Subir un producto: ${link("/vendedor/productos")}`];
  }
  if (d.noPhoto) {
    return [heading("📷", "Productos sin foto"), `Hola, ${name}. Tienes ${plural(d.noPhoto, "producto", "productos")} sin foto.`,
      "Con foto, un producto se entiende de un vistazo y recibe más pedidos.", "", `Ponle foto aquí: ${link("/vendedor/productos")}`];
  }
  if (d.unanswered) {
    return [heading("⭐", "Reseñas sin responder"), `Hola, ${name}. Tienes ${plural(d.unanswered, "reseña", "reseñas")} sin responder.`,
      "Responder, sea buena o mala, muestra que detrás de la tienda hay alguien atento.", "", `Responder: ${link("/vendedor/resenas")}`];
  }
  if (d.products < 5) {
    return [heading("➕", "Suma otro producto"), `Hola, ${name}. Tienes ${plural(d.products, "producto", "productos")} en tu tienda.`,
      "Mientras más productos tengas, más formas tiene un cliente de encontrarte.", "", `Añadir uno: ${link("/vendedor/productos")}`];
  }
  const ideas = [
    [heading("📣", "Comparte tu tienda"), `Hola, ${name}. ¿Ya pusiste tu tienda en tu estado de WhatsApp esta semana?`,
      "Tus contactos son tus primeros clientes. Este es tu enlace:", "", link(`/tienda/${d.slug}`)],
    [heading("🔄", "Precios y stock al día"), `Hola, ${name}. Tienes ${plural(d.products, "producto", "productos")} publicados.`,
      "Dedica cinco minutos a revisar precios y existencias: un pedido de algo que ya no tienes es un cliente que no vuelve.", "",
      `Revisarlos: ${link("/vendedor/productos")}`],
    [heading("💬", "Un cliente contento vende por ti"), `Hola, ${name}. Cuando entregues un pedido, pídele al cliente que te deje una reseña.`,
      "Las reseñas son lo primero que mira quien no te conoce.", "", `Abre tu panel: ${link("/vendedor")}`],
  ];
  return ideas[Math.abs(d.week ?? 0) % ideas.length];
}

// A dónde lleva el enlace de la motivación que escribe la IA (jobs/vendorMotivation.job.js): solo estas acciones existen.
export const MOTIVATION_ACTIONS = {
  productos: ["Revisa tus productos", "/vendedor/productos"],
  pedidos: ["Mira tus pedidos", "/vendedor/pedidos"],
  resenas: ["Responde tus reseñas", "/vendedor/resenas"],
  ofertas: ["Crea una oferta", "/vendedor/ofertas-tienda"],
  compartir: ["Comparte tu tienda", null],
  panel: ["Abre tu panel", "/vendedor"],
};

// `d`: { companyName, slug, products, noPhoto, views, orders, pending, unanswered, slot: "TUE" | "THU", week, ai? }
// `ai`: { title, text, action } ya revisado; sin él (la IA falló o no hay ninguna activa) sale la plantilla fija.
export function motivationText(d, ref) {
  const name = clean(d.companyName, 60);
  if (d.ai?.text) {
    const [label, path] = MOTIVATION_ACTIONS[d.ai.action] ?? MOTIVATION_ACTIONS.panel;
    const url = path ?? `/tienda/${d.slug}`;
    return withFooter(tidy([heading(d.slot === "THU" ? "💡" : "🚀", clean(d.ai.title, 48)), clean(d.ai.text, 480), "", `${label}: ${link(url)}`]), ref);
  }
  return withFooter(tidy(d.slot === "THU" ? thursdayLines(d, name) : tuesdayLines(d, name)), ref);
}

// Aviso corto una hora antes del mejor momento de la tienda (jobs/vendorPeakHour.job.js). `own`: la hora sale de sus propias
// visitas; si no, de toda la plataforma (tienda nueva o con pocas visitas).
export function peakHourText({ companyName, slug, label, own, topProduct }, ref) {
  return withFooter(tidy([
    heading("⏰", "En una hora llega tu mejor momento"),
    own
      ? `Hola, ${clean(companyName, 60)}. ${clean(label, 80)} es cuando más gente visita tu tienda.`
      : `Hola, ${clean(companyName, 60)}. ${clean(label, 80)} es cuando más gente entra a Baznova.`,
    topProduct
      ? `Comparte ahora en tu estado de WhatsApp el producto en el que más se detiene la gente, ${clean(topProduct.name, 50)}:`
      : "Comparte ahora tu tienda en tu estado y en tus grupos de WhatsApp:",
    "",
    link(topProduct ? `/producto/${slug}/${topProduct.slug}` : `/tienda/${slug}`),
  ]), ref);
}

// Oferta o recordatorio de una tienda a un cliente que eligió recibirlos por WhatsApp (jobs/customerReminders.job.js).
// `kind`: "cart" (dejó productos en el carrito) o "store" (volvió a mirar la tienda y tiene puntos u oferta).
export function customerPromoText({ kind, customerName, vendor, items, points, offer, product }, ref) {
  const hi = customerName ? `Hola, ${clean(String(customerName).split(" ")[0], 30)}.` : "Hola.";
  // Bloque 160: un favorito bajó de precio (jobs/customerInterest.job.js).
  if (kind === "price_drop") {
    return withFooter(tidy([
      heading("🏷️", "Bajó de precio uno de tus favoritos"),
      `${hi} ${clean(product.name, 60)}, de ${clean(vendor.companyName, 60)}, bajó de ${clean(product.fromLabel, 30)} a *${clean(product.priceLabel, 30)}*.`,
      "", link(product.url), "", "Puedes apagar estos mensajes en tu perfil.",
    ]), ref);
  }
  const store = clean(vendor.companyName, 60);
  // Una tienda lanzó una oferta de algo que la persona tiene en su carrito (lib/cartOffers.js).
  if (kind === "cart_offer") {
    return withFooter(tidy([
      heading("🏷️", "Oferta para tu carrito"),
      `${hi} ${store} te ofrece ${clean(offer.discountLabel, 40)} en ${clean(product.name, 60)}, que tienes en tu carrito.`,
      `Código: *${clean(offer.code, 30)}*`,
      "", link("/carrito"), "", "Puedes apagar estos mensajes en tu perfil.",
    ]), ref);
  }
  const lines = kind === "cart"
    ? [heading("🛒", "Tu carrito te espera"), `${hi} Dejaste ${plural(items.length, "producto", "productos")} de ${store} en tu carrito:`,
        ...items.slice(0, 3).map((i) => `• ${clean(i.name, 50)}`)]
    : [heading("🎁", `${store} tiene algo para ti`), `${hi} Hace unos días miraste ${store}.`];
  if (offer) lines.push("", `${clean(offer.title, 60)}: ${clean(offer.discountLabel, 40)} con el código *${clean(offer.code, 30)}*`);
  if (points?.usable) lines.push(`Tienes ${plural(points.balance, "punto", "puntos")} para usar en esta tienda.`);
  lines.push("", link(kind === "cart" ? "/carrito" : `/tienda/${vendor.slug}`), "", "Puedes apagar estos mensajes en tu perfil.");
  return withFooter(tidy(lines), ref);
}

// ── Mensaje masivo del admin a las tiendas ────────────────────────────────────────────────────────────────

// Cada mensaje empieza con el nombre de la tienda: así no salen cientos de textos idénticos, que es lo que WhatsApp
// marca como envío masivo no deseado.
export const BROADCAST_MAX = 700;
export function broadcastText({ companyName, message, url }, ref) {
  return withFooter(tidy([
    `Hola, *${clean(companyName, 60)}* 👋`,
    "",
    cleanMultiline(message, BROADCAST_MAX),
    url ? "" : null,
    url ? link(url) : null,
  ]), ref);
}

// ── Mensajes sueltos ──────────────────────────────────────────────────────────────────────────────────────

// Invitación al panel de una tienda para alguien cuyo número ya confirmó. `url`: la página para entrar.
export function staffInviteText({ name, storeName, url, agentCode }, ref) {
  return withFooter([
    heading("👋", "Te agregaron a una tienda"),
    `Hola ${clean(name, 40)}, ${clean(storeName, 60)} te dio acceso a su panel en Baznova.`,
    "Entra con tu correo, crea tu contraseña, tómate una foto y confirma tus datos para empezar.",
    agentCode ? `Tu código de agente: *${agentCode}*` : null,
    url ? link(url) : null,
  ], ref);
}

// Pedido hecho con el código de un agente. Sin teléfono ni dirección del cliente: el agente solo ve lo de sus ventas.
export function agentOrderText({ code, customer, items, more, total, url }, ref) {
  return withFooter([
    heading("🛒", "Pedido con tu código"),
    `${clean(code, 30)} · ${clean(customer, 40)}`,
    ...items.map((i) => `• ${clean(i, 70)}`),
    ...(more ? [`y ${more} más`] : []),
    `Total: *${clean(total, 80)}*`,
    "",
    `Míralo en tu panel: ${link(url)}`,
  ], ref);
}

// Fondo de comisiones de un usuario del equipo. kind: "SATURDAY" (hoy puede pedir) o "RELEASED" (se liberó algo y lo pide el sábado).
export function agentFundText({ kind, amounts, availableLabel, nextLabel, url, store }, ref) {
  const lines = kind === "SATURDAY"
    ? [heading("💰", "Hoy puedes pedir tu fondo"), `Tienes disponible: *${clean(availableLabel, 120)}*`, store ? `Tienda: ${clean(store, 60)}` : null, "", `Entra a tu panel y pulsa "Pedir todo mi fondo": ${link(url)}`]
    : [heading("✅", "Se liberó una comisión"), `Ya pasó el plazo de reclamo de: *${clean(amounts, 120)}*`, `Total que podrás pedir: ${clean(availableLabel, 120)}`, `Los pagos se piden los sábados. El próximo: ${clean(nextLabel, 40)}.`, "", `Míralo en tu panel: ${link(url)}`];
  return withFooter(tidy(lines), ref);
}

// Respuestas a quien verifica su número (services/whatsappVerify.service.js). La persona escribió primero: son cortas.
export function verifiedReplyText({ target, storeName }) {
  const what = target === "STAFF"
    ? `Desde ahora te llegan aquí los avisos de las mesas${storeName ? ` de ${clean(storeName, 60)}` : ""}.`
    : target === "STAFF_INVITE"
      ? `Tu número quedó confirmado${storeName ? ` para trabajar con ${clean(storeName, 60)}` : ""}. Cuando te den acceso, aquí te llegan los avisos de pedidos nuevos.`
      : "Desde ahora tus avisos pueden llegarte aquí.";
  return [heading("✅", "WhatsApp verificado"), what, "Vuelve a Baznova para continuar. Guarda este número en tus contactos.", "", "_Responde BAJA cuando quieras para dejar de recibir avisos._"].join("\n");
}

// Mensaje que la plataforma le manda UNA vez a quien una tienda quiere agregar como usuario: solo tiene que contestar.
export function staffInviteAskText({ storeName }) {
  return [
    heading("👋", "Una tienda quiere agregarte"),
    `${clean(storeName, 60)} quiere agregar este número como usuario de su panel en Baznova.`,
    "¿Eres tú y aceptas? Responde *ACEPTAR* para confirmar tu número o *RECHAZAR* si no la conoces.",
    "",
    "_Responde BAJA si no quieres recibir mensajes de Baznova._",
  ].join("\n");
}

export function staffInviteUnclearText() {
  return [heading("🤔", "No entendí tu respuesta"), "Para confirmar tu número escribe *ACEPTAR*.", "Si no conoces la tienda, escribe *RECHAZAR*."].join("\n");
}

export function staffInviteDeclinedText() {
  return [heading("👍", "Listo, no se agregó tu número"), "No te llegará nada más de esta solicitud. Si fue un error, avísale a la tienda para que lo intente otra vez."].join("\n");
}

// Respuestas a quien contesta CONFIRMAR o RECHAZAR a una solicitud de soporte (services/supportWhatsapp.service.js).
const havana = (date) => new Date(date).toLocaleString("es-CU", { timeZone: "America/Havana", day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit", hour12: false });

export function supportApprovedText({ expiresAt }) {
  return [
    heading("✅", "Listo: diste el acceso"),
    `Soporte puede entrar a tu panel y ver tu pantalla hasta el ${havana(expiresAt)} (hora de Cuba).`,
    "Puedes quitarlo cuando quieras con «Quitar acceso» en tu panel, o dejar de mostrar tu pantalla con el ojo de arriba.",
  ].join("\n");
}

export function supportRejectedText() {
  return [heading("👍", "Entendido: no se dio acceso"), "Soporte no entrará a tu panel. Si más adelante lo necesitas, el equipo te lo vuelve a pedir."].join("\n");
}

export function supportUnclearText() {
  return [
    heading("🤔", "No entendí tu respuesta"),
    "Para dar el acceso a soporte escribe *CONFIRMAR*.",
    "Para no darlo escribe *RECHAZAR*.",
  ].join("\n");
}

// La solicitud ya no estaba pendiente cuando la tienda contestó: se le dice cómo quedó.
export function supportAccessAlreadyText({ row, now = new Date() }) {
  const status = row?.status === "ACTIVE" && (!row.expiresAt || new Date(row.expiresAt).getTime() <= now.getTime()) ? "EXPIRED" : row?.status;
  if (status === "ACTIVE") {
    const where = row.grantedVia === "WHATSAPP" ? "por WhatsApp" : "desde tu panel";
    return [
      heading("ℹ️", "Ya habías dado el acceso"),
      `Lo diste ${where}. Soporte puede entrar hasta el ${havana(row.expiresAt)} (hora de Cuba).`,
      "Si quieres quitarlo, toca «Quitar acceso» en tu panel.",
    ].join("\n");
  }
  if (status === "REJECTED") return [heading("ℹ️", "Ya habías rechazado la solicitud"), "Soporte no tiene acceso a tu panel."].join("\n");
  if (status === "REVOKED") return [heading("ℹ️", "Ya habías quitado el acceso"), "Soporte no tiene acceso a tu panel."].join("\n");
  if (status === "CLOSED") return [heading("ℹ️", "Ese acceso ya terminó"), "El equipo de soporte ya lo dio por cerrado."].join("\n");
  return [heading("ℹ️", "Esa solicitud ya venció"), "Si hace falta, soporte la vuelve a pedir."].join("\n");
}

// No dice qué número se registró: quien escribe desde otro WhatsApp no tiene por qué saberlo.
export function wrongNumberReplyText() {
  return [heading("⚠️", "Ese código es de otro número"), "Se pidió para otro WhatsApp. Envíalo desde el número que registraste en Baznova o corrige el número allí."].join("\n");
}

export function testText() {
  return [heading("✅", "Mensaje de prueba de Baznova"), "Si lo estás leyendo, el WhatsApp de la plataforma está enviando bien."].join("\n");
}

export const OPT_OUT_REPLY = "Listo, no recibirás más avisos de Baznova por WhatsApp. Si cambias de idea, actívalos otra vez desde tu perfil.";
