import { prisma } from "./prisma.js";
import { AppError } from "../utils/AppError.js";
import { screenSummary } from "./supportScreen.js";

// Acceso de soporte al panel de una tienda. La tienda lo autoriza (aprobando la solicitud del admin o por su cuenta), dura
// SUPPORT_GRANT_HOURS y lo puede quitar cuando quiera. Soporte ve el panel y corrige productos y ajustes de la tienda.
// Nunca: contraseñas, documentos de verificación, plan y pagos, usuarios del equipo, clientes, mensajes, reportes ni borrar.
//
// La regla de abajo es una lista CERRADA: una ruta que no esté aquí se niega. Una función nueva del panel queda fuera del
// alcance de soporte hasta que alguien la agregue a propósito.
export const SUPPORT_GRANT_HOURS = 24;
export const SUPPORT_REQUEST_DAYS = 7;

const route = (method, pattern, label = null) => ({ method, re: new RegExp(`^${pattern.replaceAll(":id", "[^/]+")}$`), label });
const read = (...patterns) => patterns.map((p) => route("GET", p));

const SUPPORT_ROUTES = [
  ...read(
    "/auth/me",
    "/vendors/me",
    "/vendors/me/trial",
    "/vendors/me/dashboard",
    "/vendors/me/dashboard/(analytics|sales-series|tips|insights)",
    "/vendors/me/rating",
    "/vendors/me/sale-points",
    "/vendors/me/point-stock",
    "/vendors/me/point-report",
    "/vendors/me/reviews",
    "/products/me/list",
    "/products/me/highlights",
    "/products/me/:id/sales",
    "/orders/me",
    "/orders/me/email-usage",
    "/tables/me",
    "/tables/me/notices",
    "/tables/order/:id",
    "/tables/orders/:id/activity",
    "/tables/pending-orders",
    "/tables/stale-orders",
    "/pos/state",
    "/pos/products",
    "/discount-codes/me/list",
    "/store-offers/me/list",
    "/store-offers/me/cart-demand",
    "/vendor-invoices",
    "/vendor-invoices/(settings|clients|products)",
    "/vendor-invoices/order/:id",
    "/vendor-invoices/:id"
  ),

  // Productos (sin eliminarlos).
  route("POST", "/products", "Creó un producto"),
  route("PATCH", "/products/:id", "Editó un producto"),
  route("POST", "/products/:id/activate-quota", "Puso un producto dentro del cupo del plan"),
  route("POST", "/products/:id/images", "Subió fotos a un producto"),
  route("POST", "/products/:id/images/link", "Agregó una foto por enlace a un producto"),
  route("DELETE", "/products/:id/images", "Quitó una foto de un producto"),
  route("PATCH", "/products/:id/images/reorder", "Cambió el orden de las fotos de un producto"),

  // Ajustes de la tienda. En PATCH /vendors/me además se protegen los datos de abajo (assertSupportVendorChanges).
  route("PATCH", "/vendors/me", "Guardó la configuración de la tienda"),
  route("POST", "/vendors/me/logo", "Cambió el logo"),
  route("PATCH", "/vendors/me/schedule", "Cambió el horario"),
  route("POST", "/vendors/me/delivery-countries", "Agregó un país de entrega"),
  route("DELETE", "/vendors/me/delivery-countries/:id", "Quitó un país de entrega"),
  route("POST", "/vendors/me/locations", "Agregó una zona de venta"),
  route("POST", "/vendors/me/locations/sync-province", "Cambió las zonas de venta de una provincia"),
  route("DELETE", "/vendors/me/locations/:id", "Quitó una zona de venta"),
  route("POST", "/vendors/me/sale-points", "Creó un punto de venta"),
  route("PATCH", "/vendors/me/sale-points/:id", "Editó un punto de venta"),
  route("PATCH", "/vendors/me/point-stock", "Cambió existencias o precios de un punto de venta"),
  route("POST", "/vendors/me/point-stock/transfer", "Movió existencias entre puntos de venta"),
];

export function supportRoute(method, path) {
  const clean = path.length > 1 ? path.replace(/\/+$/, "") : path;
  const wanted = method === "HEAD" ? "GET" : method;
  return SUPPORT_ROUTES.find((r) => r.method === wanted && r.re.test(clean)) ?? null;
}

// Datos que identifican a la tienda, la contactan o deciden su plan y sus cobros: soporte no los cambia. El formulario manda
// todo en cada guardado, así que lo que llega igual (o vacío, porque a soporte no se le muestra) se descarta sin más y solo
// se rechaza un intento real de cambio.
const sameText = (a, b) => String(a ?? "").trim() === String(b ?? "").trim();
const sameLower = (a, b) => String(a ?? "").trim().toLowerCase() === String(b ?? "").trim().toLowerCase();
const sameList = (a, b) => JSON.stringify([...(a ?? [])].sort()) === JSON.stringify([...(b ?? [])].sort());
const PROTECTED = {
  planType: { label: "el plan", same: (v, s) => v === s.planType },
  companyName: { label: "el nombre de la tienda", same: (v, s) => sameText(v, s.companyName) },
  username: { label: "el nombre de usuario", same: (v, s) => sameLower(v, s.slug) },
  ownerName: { label: "el nombre del responsable", same: (v, s) => sameText(v, s.ownerName) },
  ownerIdNumber: { label: "el documento del responsable", same: (v, s) => sameText(v, s.ownerIdNumber) },
  companyAddress: { label: "la dirección legal", same: (v, s) => sameText(v, s.companyAddress) },
  whatsapp: { label: "el WhatsApp", same: (v, s) => sameText(v, s.whatsapp) },
  email: { label: "el correo", same: (v, s) => sameLower(v, s.email) },
  checkoutPaymentOptions: { label: "las formas de pago", same: (v, s) => sameList(v, s.checkoutPaymentOptions) },
  acceptedPaymentMethods: { label: "las formas de cobro", same: (v, s) => sameList(v, s.acceptedPaymentMethods) },
};


// A soporte no se le muestran algunos datos del dueño, así que el formulario los devuelve vacíos: se quitan antes de
// validar para que no cuenten como un cambio ni fallen la validación.
export function withoutEmptyProtected(body) {
  return Object.fromEntries(Object.entries(body ?? {}).filter(([k, v]) => !(k in PROTECTED && (v === "" || v === null))));
}

// `data` es lo que llegó ya validado; se le quitan los campos protegidos. `normalizeSocial` es el mismo normalizador con el
// que se guardan las redes, para comparar igual con igual.
export function assertSupportVendorChanges(data, vendor, normalizeSocial) {
  const blocked = [];
  for (const [key, rule] of Object.entries(PROTECTED)) {
    if (data[key] === undefined) continue;
    if (!rule.same(data[key], vendor)) blocked.push(rule.label);
    delete data[key];
  }
  if (data.socialLinks !== undefined) {
    const next = normalizeSocial(data.socialLinks, vendor.socialLinks) ?? null;
    const now = normalizeSocial(vendor.socialLinks, vendor.socialLinks) ?? null;
    if (JSON.stringify(next) !== JSON.stringify(now)) blocked.push("las redes sociales");
    delete data.socialLinks;
  }
  if (blocked.length) {
    throw new AppError(`En modo soporte no se puede cambiar ${blocked.join(", ")}. Eso lo cambia la tienda desde su cuenta.`, 403, { support: "protected" });
  }
}

// Estado real de un acceso: una solicitud sin respuesta y un permiso pasado de hora cuentan como vencidos.
export function supportStatus(row, now = Date.now()) {
  if (!row) return null;
  if (row.status === "PENDING" && now - new Date(row.requestedAt).getTime() > SUPPORT_REQUEST_DAYS * 86_400_000) return "EXPIRED";
  if (row.status === "ACTIVE" && (!row.expiresAt || new Date(row.expiresAt).getTime() <= now)) return "EXPIRED";
  return row.status;
}

export function presentSupportAccess(row) {
  return {
    id: row.id,
    status: supportStatus(row),
    reason: row.reason,
    requestedByStore: !row.requestedById,
    requestedAt: row.requestedAt,
    grantedAt: row.grantedAt,
    grantedVia: row.grantedVia ?? null,
    expiresAt: row.expiresAt,
    endedAt: row.endedAt,
    actions: (row.actions ?? []).map((a) => ({ id: a.id, label: a.label, ok: a.status < 400, createdAt: a.createdAt })),
  };
}

// Los últimos accesos de una tienda, con lo que se hizo en cada uno. `open`: el permiso vigente o la solicitud sin responder.
export async function supportOverview(vendorId) {
  const rows = await prisma.supportAccess.findMany({
    where: { vendorId },
    orderBy: { requestedAt: "desc" },
    take: 10,
    include: { actions: { orderBy: { createdAt: "desc" }, take: 50 } },
  });
  const list = rows.map(presentSupportAccess);
  const open = list.find((r) => r.status === "ACTIVE") ?? list.find((r) => r.status === "PENDING") ?? null;
  // De la pantalla solo se dice si hay y cuándo se actualizó; el contenido solo lo reproduce el admin con su código.
  if (open?.status === "ACTIVE") open.screen = screenSummary(open.id);
  return {
    open,
    history: list,
    grantHours: SUPPORT_GRANT_HOURS,
  };
}
