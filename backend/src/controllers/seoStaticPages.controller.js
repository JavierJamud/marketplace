import { presentProducts } from "../lib/salePointPublic.js";
import { isNoindexPath, staticSeoFor } from "../lib/seoRoutes.js";
import { prisma } from "../lib/prisma.js";
import { getBrandSettings } from "./settings.controller.js";
import { ORIGIN, SITE_IMAGE, esc, money, notFound, planSectionsHtml, plainText, publicVendorWhere, shell, visibleProductWhere } from "./seoPages.controller.js";

// Páginas públicas fijas para los rastreadores (Nginx las entrega a los bots, igual que las de tienda y producto). Antes recibían
// el HTML vacío de la aplicación con el mismo título en todas, y Google las marcaba como duplicadas o "Soft 404". Llevan el
// título, la descripción y la dirección canónica de cada una (lib/seoRoutes.js) y el mismo contenido que ve una persona.

const LIST_MAX = 200;
const url = (path) => esc(`${ORIGIN}${path}`);
const storeUrl = (slug) => url(`/tienda/${encodeURIComponent(slug)}`);
const placeOf = (v) => v.locations[0]?.municipality?.name ?? v.locations[0]?.province?.name ?? v.locations[0]?.stateOther ?? null;
const LOCATION = { take: 1, select: { stateOther: true, province: { select: { name: true } }, municipality: { select: { name: true } } } };

const listStores = (where = {}) =>
  prisma.vendor.findMany({
    where: { ...publicVendorWhere, products: { some: visibleProductWhere }, ...where },
    orderBy: [{ salesCount: "desc" }, { createdAt: "asc" }],
    take: LIST_MAX,
    select: { slug: true, companyName: true, isRestaurant: true, businessCategory: { select: { name: true } }, locations: LOCATION },
  });
const storeItem = (v) => {
  const place = placeOf(v);
  return `<li><a href="${storeUrl(v.slug)}">${esc(v.companyName)}</a> · ${esc(v.businessCategory?.name ?? (v.isRestaurant ? "Restaurante" : "Tienda"))}${place ? ` en ${esc(place)}` : ""}</li>`;
};
const list = (items, empty) => (items.length ? `<ul>\n${items.join("\n")}\n</ul>` : `<p>${empty}</p>`);

// Texto que administra el equipo en Admin > Páginas (ya viene saneado al guardarse).
const editable = (slug, heading) => async () => {
  const html = (await prisma.staticPage.findUnique({ where: { slug }, select: { htmlContent: true } }))?.htmlContent;
  if (!html) return `<h1>${heading}</h1>`;
  return /<h1[\s>]/i.test(html) ? html : `<h1>${heading}</h1>\n${html}`;
};

const PAGES = {
  tiendas: async () => `<h1>Todas las tiendas</h1>\n${list((await listStores()).map(storeItem), "Todavía no hay tiendas publicadas.")}`,
  mapa: async () => {
    // El mapa solo muestra negocios que pusieron su ubicación (mismo filtro que GET /vendors/map).
    const stores = await listStores({ latitude: { not: null }, longitude: { not: null } });
    return `<h1>Negocios cerca de ti</h1>\n<p>Los negocios que ya pusieron su ubicación.</p>\n${list(stores.map(storeItem), "Todavía ningún negocio puso su ubicación.")}`;
  },
  catalogo: async () => {
    const products = await prisma.product.findMany({
      where: { ...visibleProductWhere, vendor: publicVendorWhere },
      orderBy: [{ salesCount: "desc" }, { createdAt: "desc" }],
      take: LIST_MAX,
      select: { id: true, vendorId: true, soldAtMain: true, name: true, slug: true, price: true, currency: true, vendor: { select: { slug: true, companyName: true } } },
    });
    const items = (await presentProducts(products)).map((p) => `<li><a href="${url(`/producto/${encodeURIComponent(p.vendor.slug)}/${encodeURIComponent(p.slug)}`)}">${esc(p.name)}</a> · ${esc(money(p.price, p.currency))} en ${esc(p.vendor.companyName)}</li>`);
    return `<h1>Catálogo completo</h1>\n${list(items, "Todavía no hay productos publicados.")}`;
  },
  "ventas-rapidas": async () => {
    const rows = await prisma.customerListing.findMany({
      where: { isActive: true, isSold: false, publicVisibleUntil: { gte: new Date() }, suspendedAt: null, owner: { isSuspended: false, deletedAt: null } },
      orderBy: { createdAt: "desc" },
      take: LIST_MAX,
      select: { id: true, name: true, price: true, currency: true },
    });
    const items = rows.map((r) => `<li><a href="${url(`/ventas-rapidas/${r.id}`)}">${esc(r.name)}</a> · ${esc(money(r.price, r.currency))}</li>`);
    return `<h1>Venta rápida</h1>\n<p>Productos publicados directamente por clientes, sin tienda. Todo se coordina por WhatsApp.</p>\n${list(items, "Ahora mismo no hay anuncios publicados.")}`;
  },
  planes: async () => `<h1>Elige el plan para tu tienda</h1>\n<p>Sin comisiones por venta.</p>\n${await planSectionsHtml()}\n<p><a href="${url("/reembolsos")}">Política de reembolso de los planes</a></p>`,
  faq: async () => {
    const rows = await prisma.faqItem.findMany({ orderBy: { createdAt: "asc" }, select: { audience: true, question: true, answer: true } });
    const section = (audience, title) => {
      const items = rows.filter((r) => r.audience === audience);
      return items.length ? `<h2>${title}</h2>\n${items.map((r) => `<h3>${esc(plainText(r.question))}</h3>\n<p>${esc(plainText(r.answer))}</p>`).join("\n")}` : "";
    };
    return `<h1>Preguntas frecuentes</h1>\n${section("CUSTOMER", "Para clientes")}\n${section("VENDOR", "Para vendedores")}`;
  },
  ayuda: editable("ayuda", "Centro de ayuda"),
  contacto: editable("contacto", "Contacto"),
  terminos: editable("terminos", "Términos y condiciones"),
  privacidad: editable("privacidad", "Política de privacidad"),
  reembolsos: editable("reembolsos", "Política de reembolso"),
};

export async function renderStaticSeoPage(req, res) {
  const { siteName: configured } = await getBrandSettings();
  const siteName = configured || "Baznova";
  const slug = req.params.slug;
  const path = `/${slug}`;
  const seo = Object.hasOwn(PAGES, slug) && !isNoindexPath(path) ? staticSeoFor(path, siteName) : null;
  // Dirección que no existe en el sitio: 404 de verdad, para que Google deje de listarla.
  if (!seo) return notFound(res, siteName);
  const canonical = `${ORIGIN}${path}`;
  res.set({ "Content-Type": "text/html; charset=utf-8", "Cache-Control": "public, max-age=300" });
  res.send(
    shell({
      title: seo.title,
      description: seo.description,
      canonical,
      image: SITE_IMAGE,
      imageAlt: siteName,
      ogType: "website",
      siteName,
      keywords: seo.keywords,
      jsonLd: { "@context": "https://schema.org", "@type": "WebPage", name: seo.title, description: seo.description, url: canonical, inLanguage: "es" },
      body: await PAGES[slug](),
    })
  );
}
