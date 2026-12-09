import { currencyLabel } from "../lib/catalog.js";
import { seoProduct } from "../lib/salePointSeo.js";
import { prisma } from "../lib/prisma.js";
import { resolveVendorSlug } from "../lib/vendorSlug.js";
import { env } from "../config/env.js";
import { renderStoreOgImage, renderProductOgImage } from "../lib/ogImage.js";
import { effectiveShipping } from "../lib/shipping.js";
import { brandingLogoDiskPath, productImageDiskPath } from "../lib/uploadFiles.js";
import { sharedSelection, sharedProductPoint, selectionTexts, storeProductsWhere } from "../lib/storeSections.js";
import { findSalesAgentByCode, normalizeAgentCode } from "../lib/agentCode.js";

// Enlace compartido por un agente de ventas (?agente=AG-XXXXXX): la imagen lleva su código y su nombre. Solo vale si ese código
// pertenece a un agente que la tienda aprobó; si no, la imagen sale normal. El nombre sale de la base, nunca del enlace.
export async function sharedAgent(vendorId, requested) {
  if (typeof requested !== "string" || !normalizeAgentCode(requested)) return null;
  const found = await findSalesAgentByCode(vendorId, requested);
  if (!found) return null;
  const words = found.name.trim().split(/\s+/);
  return { code: found.code, name: words.slice(0, 2).join(" ") };
}

// Imagen de vista previa (1200x630) de cada tienda y de cada producto al compartir su enlace, con lo importante en el cuadrado
// del centro para los estados de WhatsApp (lib/ogImage.js). Las páginas para rastreadores (título, descripción, datos
// estructurados) viven en seoPages.controller.js.

function absoluteUrl(path) {
  if (!path) return null;
  return /^https?:\/\//.test(path) ? path : `${env.backendUrl}${path}`;
}

// env.frontendUrl puede traer varios orígenes separados por coma; para armar un enlace real se toma el primero.
const CANONICAL_FRONTEND_URL = env.frontendUrl.split(",")[0].trim();

// Las imágenes se arman con sharp (algo de CPU), así que se guardan unos minutos en memoria por tienda.
const IMAGE_TTL_MS = 10 * 60 * 1000;
const IMAGE_CACHE_MAX = 200;
const imageCache = new Map();

export async function renderStoreOgImageJpg(req, res) {
  const slug = await resolveVendorSlug(req.params.slug);
  // ?punto=: la tarjeta del enlace compartido desde un punto de venta (o desde "Todos").
  const requested = typeof req.query.punto === "string" ? req.query.punto.slice(0, 40) : "";
  const agentParam = typeof req.query.agente === "string" ? req.query.agente.slice(0, 20) : "";
  const cacheKey = `${requested ? `${slug}?${requested}` : slug}${agentParam ? `#${agentParam}` : ""}`;
  const cached = imageCache.get(cacheKey);
  let png = cached && cached.expires > Date.now() ? cached.png : null;

  if (!png) {
    const vendor = await prisma.vendor.findUnique({
      where: { slug },
      include: {
        businessCategory: { select: { name: true, slug: true, icon: true } },
        locations: { include: { province: { select: { name: true } }, municipality: { select: { name: true } }, country: { select: { name: true } } } },
        _count: { select: { products: { where: { isActive: true, hiddenFromStore: false, overQuota: false } } } },
      },
    });
    if (!vendor || vendor.isBlocked || vendor.status !== "ACTIVE" || vendor.isPrivate) return res.redirect(302, `${CANONICAL_FRONTEND_URL}/og-baznova-4.jpg`);

    // Misma ubicación que la cabecera de la tienda: municipio y provincia de su primera ubicación.
    const loc = vendor.locations[0];
    const place = loc ? [loc.municipality?.name, loc.province?.name ?? loc.stateOther ?? loc.country?.name].filter(Boolean).join(", ") || null : null;
    const selection = await sharedSelection(vendor, requested);
    const texts = selection ? selectionTexts(selection) : null;
    const point = selection?.point ?? null;
    const productCount = point ? point.productCount : vendor._count.products;
    // Solo el logo subido a /uploads/vendor-branding, leído del disco. La ruta es pública y logoUrl lo escribe la tienda:
    // el servidor nunca descarga una dirección elegida por ella (auditoría run-2). Un logo externo deja la imagen sin logo.
    const logoUrl = brandingLogoDiskPath(vendor.logoUrl);
    const agent = agentParam ? await sharedAgent(vendor.id, agentParam) : null;
    png = await renderStoreOgImage({
      agent,
      id: vendor.id,
      companyName: vendor.companyName,
      color: vendor.color,
      logoUrl,
      category: vendor.businessCategory?.name ?? null,
      categorySlug: vendor.businessCategory?.slug ?? null,
      categoryIcon: vendor.businessCategory?.icon ?? null,
      isRestaurant: vendor.isRestaurant,
      place: texts ? texts.where || null : place,
      pointLabel: texts?.label ?? null,
      verified: vendor.verificationStatus === "VERIFIED",
      rating: Number(vendor.rating),
      reviewCount: vendor.reviewCount,
      productCount,
    });
    if (imageCache.size >= IMAGE_CACHE_MAX) imageCache.delete(imageCache.keys().next().value);
    // Un ?punto= que no corresponde a nada da la imagen general y no ocupa sitio en la memoria.
    if ((!requested || selection) && (!agentParam || agent)) imageCache.set(cacheKey, { png, expires: Date.now() + IMAGE_TTL_MS });
  }

  // JPEG como la del producto: sin canal transparente y más liviana, que es lo que WhatsApp lee mejor para la vista
  // previa grande. La dirección vieja (imagen.png) sigue respondiendo con esta misma imagen para los enlaces ya compartidos.
  res.set({ "Content-Type": "image/jpeg", "Cache-Control": "public, max-age=600" });
  res.send(png);
}

const money = (n, cur) => `${Number(n).toLocaleString("es-CU")} ${currencyLabel(cur)}`;
const productImageCache = new Map();
const SITE_HOST = (() => {
  try {
    return new URL(CANONICAL_FRONTEND_URL).host.replace(/^www./, "");
  } catch {
    return "baznova.com";
  }
})();

// Mismo texto corto que la tarjeta y la ficha (frontend lib/shipping.js shippingLabel), ya con la regla de la tienda.
// Con puntos de venta (`point`): si ahí solo se recoge, se dice; si el punto tiene envío propio, manda el suyo.
function productShippingText(product, vendor, point = null) {
  if (point && !point.delivery) return "Solo recogida";
  const own = point?.shipping;
  const s = effectiveShipping(product, own ? { ...vendor, storeShippingMode: own.mode, storeShippingLocal: own.local, storeShippingOther: own.other, storeShippingCurrency: own.currency } : vendor);
  if (s.mode === "COORDINATE") return "Envío a coordinar";
  if (s.mode === "FIXED") return s.local === s.other ? `Envío ${money(s.local, s.currency)}` : `Envío desde ${money(Math.min(s.local, s.other), s.currency)}`;
  return "Envío gratis";
}

export async function renderProductOgImageJpg(req, res) {
  const vendorSlug = await resolveVendorSlug(req.params.vendorSlug);
  // ?punto=: la tarjeta del enlace compartido desde un punto de venta, con su precio y sus existencias.
  const requested = typeof req.query.punto === "string" ? req.query.punto.slice(0, 40) : "";
  const agentParam = typeof req.query.agente === "string" ? req.query.agente.slice(0, 20) : "";
  const key = `${vendorSlug}/${req.params.productSlug}${requested ? `?${requested}` : ""}${agentParam ? `#${agentParam}` : ""}`;
  const cached = productImageCache.get(key);
  let jpg = cached && cached.expires > Date.now() ? cached.jpg : null;

  if (!jpg) {
    // Mismas reglas que la página del producto (seoPages.controller.js): solo lo que se ve en el sitio.
    const product = await prisma.product.findFirst({
      where: {
        slug: req.params.productSlug,
        isActive: true,
        hiddenFromStore: false,
        overQuota: false,
        // Plato del menú de mesa con el menú oculto: la ficha da 404 (getProductBySlug, Bloque 208), su tarjeta tampoco sale.
        NOT: { availableForTableMenu: true, vendor: { menuPublic: false } },
        vendor: { slug: vendorSlug, isBlocked: false, status: "ACTIVE", isPrivate: false },
      },
      include: {
        vendor: {
          include: {
            businessCategory: { select: { name: true, slug: true } },
            locations: { take: 1, include: { province: { select: { name: true } }, municipality: { select: { name: true } } } },
          },
        },
      },
    });
    if (!product) return res.redirect(302, `${CANONICAL_FRONTEND_URL}/og-baznova-4.jpg`);

    const v = product.vendor;
    const loc = v.locations[0];
    // Tienda con puntos de venta: precio, existencias y lugares de sus puntos.
    const shop = await seoProduct(product);
    const point = await sharedProductPoint(product, requested);
    const shown = point ?? shop;
    // El envío es el del punto que se muestra (el del enlace o, sin él, el elegido por defecto).
    const shippingPoint = point ?? shop.salePoints?.find((o) => o.pointId === shop.pointId) ?? null;
    const place = point ? point.where || null : shop.places.length ? shop.places.join(" y ") : loc ? [loc.municipality?.name, loc.province?.name ?? loc.stateOther].filter(Boolean).join(", ") || null : null;
    const sizeTotal = product.sizeStock && typeof product.sizeStock === "object" ? Object.values(product.sizeStock).reduce((a, n) => a + Number(n || 0), 0) : 0;
    const price = Number(shown.price);
    const old = shown.oldPrice ? Number(shown.oldPrice) : null;
    const hasDiscount = old && old > price;
    const agent = agentParam ? await sharedAgent(v.id, agentParam) : null;
    jpg = await renderProductOgImage({
      agent,
      name: product.name,
      priceText: money(price, shown.currency),
      oldPriceText: hasDiscount ? money(old, shown.currency) : null,
      discount: hasDiscount ? Math.round((1 - price / old) * 100) : 0,
      inStock: point ? point.inStock : shop.inStock ?? (product.unlimitedStock || product.stock > 0 || sizeTotal > 0),
      pointLabel: point?.label ?? null,
      rating: Number(product.rating),
      reviewCount: product.reviewCount,
      shippingText: productShippingText(product, v, shippingPoint),
      place,
      // Solo la foto subida al servidor, leída del disco: una dirección externa nunca se descarga.
      photoPath: productImageDiskPath(product.images?.[0]),
      siteHost: SITE_HOST,
      store: {
        id: v.id,
        companyName: v.companyName,
        color: v.color,
        logoPath: brandingLogoDiskPath(v.logoUrl),
        verified: v.verificationStatus === "VERIFIED",
        isRestaurant: v.isRestaurant,
        category: v.businessCategory?.name ?? null,
        categorySlug: v.businessCategory?.slug ?? null,
      },
    });
    if (productImageCache.size >= IMAGE_CACHE_MAX) productImageCache.delete(productImageCache.keys().next().value);
    // Un ?punto= que no corresponde a nada da la imagen general y no ocupa sitio en la memoria.
    if ((!requested || point) && (!agentParam || agent)) productImageCache.set(key, { jpg, expires: Date.now() + IMAGE_TTL_MS });
  }

  res.set({ "Content-Type": "image/jpeg", "Cache-Control": "public, max-age=600" });
  res.send(jpg);
}
