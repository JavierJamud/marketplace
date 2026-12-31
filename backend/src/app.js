import express from "express";
import cors from "cors";
import { idempotency } from "./middleware/idempotency.js";
import helmet from "helmet";
import morgan from "morgan";
import "express-async-errors";

import { env } from "./config/env.js";
import { errorHandler } from "./middleware/errorHandler.js";
import { AppError } from "./utils/AppError.js";

import authRoutes from "./routes/auth.routes.js";
import vendorsRoutes from "./routes/vendors.routes.js";
import productsRoutes from "./routes/products.routes.js";
import locationsRoutes from "./routes/locations.routes.js";
import categoriesRoutes from "./routes/categories.routes.js";
import businessCategoriesRoutes from "./routes/businessCategories.routes.js";
import searchRoutes from "./routes/search.routes.js";
import reviewsRoutes from "./routes/reviews.routes.js";
import reviewInvitationsRoutes from "./routes/reviewInvitations.routes.js";
import ordersRoutes from "./routes/orders.routes.js";
import tablesRoutes from "./routes/tables.routes.js";
import verificationRoutes from "./routes/verification.routes.js";
import salesAgentsRoutes from "./routes/salesAgents.routes.js";
import adminRoutes from "./routes/admin.routes.js";
import customersRoutes from "./routes/customers.routes.js";
import summaryRoutes from "./routes/summary.routes.js";
import trafficRoutes from "./routes/traffic.routes.js";
import rateLimit from "express-rate-limit";
import vendorInvoicesRoutes from "./routes/vendorInvoices.routes.js";
import { publicInvoice, publicSignatureInfo, publicSignatureSubmit } from "./controllers/vendorInvoices.controller.js";
import settingsRoutes from "./routes/settings.routes.js";
import suggestionsRoutes from "./routes/suggestions.routes.js";
import aiRoutes from "./routes/ai.routes.js";
import assistantRoutes from "./routes/assistant.routes.js";
import pushRoutes from "./routes/push.routes.js";
import announcementsRoutes from "./routes/announcements.routes.js";
import staticPagesRoutes from "./routes/staticPages.routes.js";
import contactRoutes from "./routes/contact.routes.js";
import offersRoutes from "./routes/offers.routes.js";
import discountCodesRoutes from "./routes/discountCodes.routes.js";
import storeOffersRoutes from "./routes/storeOffers.routes.js";
import faqRoutes from "./routes/faq.routes.js";
import loyaltyRoutes from "./routes/loyalty.routes.js";
import posRoutes from "./routes/pos.routes.js";
import cartRoutes from "./routes/cart.routes.js";
import sharedCartsRoutes from "./routes/sharedCarts.routes.js";
import customerListingsRoutes from "./routes/customerListings.routes.js";
import reportsRoutes from "./routes/reports.routes.js";
import vendorStaffRoutes from "./routes/vendorStaff.routes.js";
import vendorStaffSalesRoutes from "./routes/vendorStaffSales.routes.js";
import targetedOffersRoutes from "./routes/targetedOffers.routes.js";
import whatsappRoutes from "./routes/whatsapp.routes.js";
import vendorPanelNoticesRoutes from "./routes/vendorPanelNotices.routes.js";
import partnerApiRoutes from "./routes/partnerApi.routes.js";
import partnerPortalRoutes from "./routes/partnerPortal.routes.js";
import partnerApplicationRoutes from "./routes/partnerApplications.routes.js";
import errorReportRoutes from "./routes/errorReports.routes.js";
import supportTicketRoutes from "./routes/supportTickets.routes.js";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { SITE_UPLOAD_DIR } from "./controllers/settings.controller.js";
import { PRODUCT_UPLOAD_DIR } from "./controllers/products.controller.js";
import { PRODUCT_DOC_UPLOAD_DIR } from "./lib/productDocuments.js";
import { VENDOR_BRANDING_DIR } from "./controllers/vendors.controller.js";
import { STAFF_PHOTO_UPLOAD_DIR } from "./controllers/vendorStaff.controller.js";
import { CUSTOMER_LISTING_UPLOAD_DIR } from "./controllers/customerListings.controller.js";
import { REPORT_UPLOAD_DIR } from "./controllers/reports.controller.js";
import { OFFER_UPLOAD_DIR } from "./controllers/offers.controller.js";
import { REVIEW_UPLOAD_DIR } from "./controllers/reviews.controller.js";
import { receiveStripeWebhook } from "./controllers/stripeWebhook.controller.js";
import { renderStoreOgImageJpg, renderProductOgImageJpg } from "./controllers/og.controller.js";
import { clearPublicCache } from "./middleware/publicCache.js";
import { maintenanceGate } from "./middleware/maintenance.js";
import { trackVendorActions } from "./lib/vendorUsage.js";
import { renderStorePage, renderProductPage, sitemapXml, heroPreload, seoHome } from "./controllers/seoPages.controller.js";
import { renderStaticSeoPage } from "./controllers/seoStaticPages.controller.js";

export const app = express();

// Producción (VPS con Nginx delante): sin esto, req.ip es siempre 127.0.0.1
// (la IP de Nginx) y TODOS los visitantes comparten el mismo contador de los
// rate-limiters y de la deduplicación de clics. "1" = confiar solo en el
// proxy inmediato (Nginx en la misma máquina). En desarrollo no hay proxy,
// así que se deja apagado para que nadie pueda falsear X-Forwarded-For.
if (env.nodeEnv === "production") app.set("trust proxy", 1);

app.use(helmet({ crossOriginResourcePolicy: { policy: "cross-origin" } }));

// API pública de socios (/partner/v1): va ANTES del CORS general porque se protege con su propia
// llave + dominio/IP registrados (ver middleware/partnerAuth.js), no con el allowlist del sitio.
app.use("/partner/v1", partnerApiRoutes);

// Auditoría de seguridad: antes `origin: env.frontendUrl` solo admitía UN
// origen — si en producción el frontend termina sirviéndose desde más de
// un dominio (ej. "www." + raíz, o un subdominio admin separado), FRONTEND_URL
// admite una lista separada por comas sin tener que volver a tocar este
// archivo. Nunca `origin: true`/"*" con `credentials: true` (el navegador lo
// rechaza igual, pero es un error común a evitar).
const allowedOrigins = env.frontendUrls;

// Bloque 182 (bug real reportado en vivo — "no me carga el backend cuando
// cambio de red"): FRONTEND_URL solía tener que incluir a mano la IP de LAN
// exacta de la red del momento (ej. http://192.168.1.79:5173) para poder
// abrir el panel desde un celular en esa red — rota apenas se cambia de
// WiFi. En desarrollo, cualquier IP privada (RFC1918: 10.x, 172.16-31.x,
// 192.168.x) en el puerto del frontend (5173/5174, Vite con --host) se
// acepta sola, sin tocar FRONTEND_URL nunca más. Nunca se activa en
// producción (nodeEnv !== "development"), donde el allowlist sigue siendo
// estricto por diseño.
function isPrivateLanDevOrigin(origin) {
  const match = origin.match(/^http:\/\/(\d{1,3})\.(\d{1,3})\.\d{1,3}\.\d{1,3}:(5173|5174)$/);
  if (!match) return false;
  const [, a, b] = match.map(Number);
  return a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168);
}

app.use(
  cors({
    origin: (origin, callback) => {
      // Sin header Origin (curl, apps nativas, health checks) — se permite,
      // igual que el comportamiento por default de cors() con un string fijo.
      if (
        !origin ||
        allowedOrigins.includes(origin) ||
        (env.nodeEnv === "development" && (origin.includes("loca.lt") || isPrivateLanDevOrigin(origin)))
      ) {
        return callback(null, true);
      }
      // AppError (no un Error genérico): un origen rechazado es un 403
      // esperable del uso normal de la API, no un fallo real — con un Error
      // genérico, errorHandler.js lo trataba como 500 y lo registraba en
      // Admin > Errores, ensuciando el log con cada intento bloqueado.
      callback(new AppError("Origen no permitido por CORS.", 403));
    },
    credentials: true,
  })
);
// La pantalla que soporte está mirando se consulta cada segundo: no se anota cada una en el registro del servidor.
app.use(morgan(env.nodeEnv === "development" ? "dev" : "combined", { skip: (req) => /\/support-access\/[^/]+\/screen/.test(req.originalUrl) }));

// Bloque 25: webhook de Stripe — TIENE que montarse antes de express.json()
// con su propio express.raw(), porque la verificación de firma de Stripe
// necesita el body crudo tal cual llegó, no el objeto ya parseado. Si esta
// ruta quedara después de express.json(), req.body ya sería un objeto JS y
// stripe.webhooks.constructEvent() fallaría siempre.
app.post("/stripe/webhook", express.raw({ type: "application/json" }), receiveStripeWebhook);

app.use(express.json({ limit: "5mb" }));
// Cuenta las acciones que guardan algo en el panel de cada tienda, por sección (uso del panel, ver lib/vendorUsage.js).
app.use(trackVendorActions);
// Reintentos sin duplicados de lo hecho sin conexión (cabecera Idempotency-Key, ver middleware/idempotency.js).
app.use(idempotency);
// Cualquier cambio exitoso (crear, editar, borrar) vacía la caché de consultas públicas: lo nuevo se ve de inmediato.
app.use((req, res, next) => {
  if (req.method !== "GET" && req.method !== "HEAD" && req.method !== "OPTIONS") {
    res.on("finish", () => {
      if (res.statusCode < 400) clearPublicCache();
    });
  }
  next();
});
app.use(express.urlencoded({ extended: true }));

// Los datos de la API se pueden leer (la aplicación los necesita para pintar cada página, también cuando la abre Google), pero
// no son páginas: se pide a los buscadores que no los muestren como resultado. Imágenes, PDF, mapa del sitio y /og sí.
app.use((req, res, next) => {
  if (!/^\/(uploads|brand|og|sitemap\.xml|seo-home|hero-preload)(\/|$)/.test(req.path)) res.set("X-Robots-Tag", "noindex");
  next();
});

app.get("/health", (_req, res) => res.json({ ok: true, service: "zeudin-marketplace-api" }));

// Bloque 46 (pedido explícito): el logo de la plataforma dejó de ser un
// archivo subido desde Admin — ahora es un asset fijo del propio código
// (backend/src/assets/logo.png, copia idéntica de
// frontend/src/assets/images/logo.png — el backend no puede leer la
// carpeta del frontend en runtime, corren como servicios separados en
// producción). Se sirve acá para tener una URL pública estable
// (${BACKEND_URL}/brand/logo.png) — usada como fallback de imagen en
// og.controller.js; los correos (_shared.js) leen el mismo archivo
// directo del disco en vez de pedírselo a esta ruta, así nunca dependen
// de poder alcanzarse a sí mismos por HTTP.
app.use("/brand", express.static(join(dirname(fileURLToPath(import.meta.url)), "assets")));
// Imágenes del sitio (hero, etc.) — a diferencia de uploads/kyc, esto es
// público por diseño: sin credenciales, solo marketing.
// Las imágenes subidas llevan un nombre único (uuid) y nunca se reescriben: cambiar una imagen crea otro archivo. Por eso se
// pueden guardar un año en el navegador y en Cloudflare, lo que acelera mucho las visitas repetidas.
const IMMUTABLE_FILES = { maxAge: "365d", immutable: true };
app.use("/uploads/site", express.static(SITE_UPLOAD_DIR, IMMUTABLE_FILES));
// Fotos de producto — públicas también, son parte del catálogo (Bloque 13).
app.use("/uploads/products", express.static(PRODUCT_UPLOAD_DIR, IMMUTABLE_FILES));
// PDF de producto (ficha técnica, manual): públicos, se abren en una pestaña nueva. Nombre uuid, nunca se reescriben.
app.use(
  "/uploads/product-docs",
  express.static(PRODUCT_DOC_UPLOAD_DIR, {
    ...IMMUTABLE_FILES,
    index: false,
    setHeaders: (res) => {
      res.setHeader("Content-Type", "application/pdf");
      res.setHeader("Content-Disposition", "inline");
      res.setHeader("X-Content-Type-Options", "nosniff");
    },
  })
);
// Logo/portada de tienda subidos por el vendedor (Bloque 133) — públicas,
// mismo criterio que /uploads/products de arriba.
app.use("/uploads/vendor-branding", express.static(VENDOR_BRANDING_DIR, IMMUTABLE_FILES));
app.use("/uploads/vendor-staff", express.static(STAFF_PHOTO_UPLOAD_DIR, IMMUTABLE_FILES));
// Imágenes de ofertas personalizadas (Bloque 51) — públicas, mismo criterio.
app.use("/uploads/offers", express.static(OFFER_UPLOAD_DIR, IMMUTABLE_FILES));
// Fotos de reseñas (Bloque 52) — públicas, son parte del comentario visible.
app.use("/uploads/reviews", express.static(REVIEW_UPLOAD_DIR, IMMUTABLE_FILES));
// Fotos de anuncios de venta rápida de clientes — públicas, mismo criterio.
app.use("/uploads/customer-listings", express.static(CUSTOMER_LISTING_UPLOAD_DIR, IMMUTABLE_FILES));
// Capturas de reportes de fraude — públicas para que el admin abra el link
// directo desde AdminFraudReports.jsx, mismo criterio que las de reseña.
app.use("/uploads/reports", express.static(REPORT_UPLOAD_DIR));

// Bloque 137: HTML con meta tags reales de la tienda, para que un link
// compartido se previsualice con SUS datos — ver el comentario largo en
// og.controller.js (incluye la pieza de hosting que falta para producción).
const publicInvoiceLimit = rateLimit({ windowMs: 60 * 1000, limit: 30, standardHeaders: true, legacyHeaders: false, message: { error: "Demasiadas solicitudes." } });
// Factura compartida por la tienda con su enlace privado (antes del mantenimiento: el cliente debe poder abrirla).
app.get("/factura/:token", publicInvoiceLimit, publicInvoice);
// Firma del cliente a distancia: el enlace del correo abre esta página sin iniciar sesión.
const publicSignLimit = rateLimit({ windowMs: 60 * 1000, limit: 10, standardHeaders: true, legacyHeaders: false, message: { error: "Demasiados intentos. Espera un momento." } });
app.get("/firma-factura/:token", publicInvoiceLimit, publicSignatureInfo);
app.post("/firma-factura/:token", publicSignLimit, publicSignatureSubmit);
app.get("/og/pagina/:slug", renderStaticSeoPage);
app.get("/og/tienda/:slug", renderStorePage);
app.get("/og/producto/:vendorSlug/:productSlug", renderProductPage);
app.get("/sitemap.xml", sitemapXml);
app.get("/hero-preload", heroPreload);
app.get("/seo-home", seoHome);
app.get("/og/tienda/:slug/imagen.jpg", renderStoreOgImageJpg);
// Dirección anterior (PNG), para enlaces ya compartidos: responde la misma imagen en JPEG.
app.get("/og/tienda/:slug/imagen.png", renderStoreOgImageJpg);
app.get("/og/producto/:vendorSlug/:productSlug/imagen.jpg", renderProductOgImageJpg);

// Modo mantenimiento: con todo el sitio en mantenimiento, la API pública responde 503 (ver middleware/maintenance.js).
app.use(maintenanceGate);

app.use("/auth", authRoutes);
app.use("/vendors", vendorsRoutes);
app.use("/products", productsRoutes);
app.use("/locations", locationsRoutes);
app.use("/categories", categoriesRoutes);
app.use("/business-categories", businessCategoriesRoutes);
app.use("/search", searchRoutes);
app.use("/reviews", reviewsRoutes);
app.use("/review-invitations", reviewInvitationsRoutes);
app.use("/orders", ordersRoutes);
app.use("/vendor-invoices", vendorInvoicesRoutes);
app.use("/tables", tablesRoutes);
app.use("/verification", verificationRoutes);
app.use("/admin", adminRoutes);
app.use("/customers", customersRoutes);
app.use("/summary", summaryRoutes);
app.use("/traffic", trafficRoutes);
app.use("/partner-portal", partnerPortalRoutes);
app.use("/sales-agents", salesAgentsRoutes);
app.use("/partner-applications", partnerApplicationRoutes);
app.use("/error-reports", errorReportRoutes);
app.use("/support-tickets", supportTicketRoutes);
app.use("/settings", settingsRoutes);
app.use("/suggestions", suggestionsRoutes);
app.use("/ai", aiRoutes);
app.use("/assistant", assistantRoutes);
app.use("/push", pushRoutes);
app.use("/announcements", announcementsRoutes);
app.use("/static-pages", staticPagesRoutes);
app.use("/contact", contactRoutes);
app.use("/offers", offersRoutes);
app.use("/discount-codes", discountCodesRoutes);
app.use("/store-offers", storeOffersRoutes);
app.use("/faq", faqRoutes);
app.use("/cart", cartRoutes);
app.use("/loyalty", loyaltyRoutes);
app.use("/pos", posRoutes);
app.use("/shared-carts", sharedCartsRoutes);
app.use("/customer-listings", customerListingsRoutes);
app.use("/reports", reportsRoutes);
app.use("/vendor-staff", vendorStaffRoutes);
// Bloque 198: "Ventas manuales" — router propio, mismo criterio que
// vendor-staff de arriba (no cuelga de /vendors/me para no mezclar el
// modelo de permisos por sección con el resto de ese archivo).
app.use("/vendor-staff-sales", vendorStaffSalesRoutes);
// Bloque 194: "mis ofertas dirigidas" (popup) + descartar — top-level,
// mismo criterio que vendor-staff de arriba (router propio, no colgado de
// /admin porque lo consume el usuario final, no el admin).
app.use("/targeted-offers", targetedOffersRoutes);
// Confirmar por código el WhatsApp de una cuenta o de una tienda.
app.use("/whatsapp", whatsappRoutes);
app.use("/vendor-notices", vendorPanelNoticesRoutes);

app.use((req, res) => res.status(404).json({ error: `Ruta no encontrada: ${req.method} ${req.path}` }));

app.use(errorHandler);
