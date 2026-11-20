import { currencyLabel } from "../lib/catalog.js";
import { env } from "../config/env.js";
import { emailShell, ctaButton, paragraph, smallNote, resolveAssetUrl, esc } from "./_shared.js";
import { unsubscribeFooter } from "./customerReminders.js";
import { getBrandSettings } from "../controllers/settings.controller.js";

// Bloque 160: correos de lo que le interesa al cliente. La reposición la pidió él ("Avísame"); la bajada de precio de un
// favorito y las tiendas nuevas de su provincia son promociones y llevan el enlace de baja (User.marketingEmails).
const money = (n, currency) => `${Number(n).toLocaleString("es-CU", { maximumFractionDigits: 2 })} ${currencyLabel(currency ?? "CUP")}`;
const hello = (customer) => paragraph(`Hola ${esc(customer.fullName ?? "")},`);

export async function restockEmail({ customer, vendor, product, url }) {
  const subject = `Ya hay de nuevo: ${product.name}`;
  const html = await emailShell({
    preview: `${vendor.companyName} repuso el producto que pediste`,
    title: "Volvió el producto que pediste",
    storeName: vendor.companyName,
    storeLogoUrl: resolveAssetUrl(vendor.logoUrl),
    accentColor: vendor.color || undefined,
    bodyMjml: `
      ${hello(customer)}
      ${paragraph(`<strong>${esc(vendor.companyName)}</strong> repuso <strong>${esc(product.name)}</strong>, el producto que pediste que te avisáramos.`)}
      ${smallNote("Pídelo pronto: si se vuelve a agotar, tendrías que esperar de nuevo.")}
      ${ctaButton("Ver el producto", `${env.frontendUrl}${url}`)}
    `,
  });
  return { subject, html };
}

export async function priceDropEmail({ customer, vendor, product, url, unsubscribeUrl }) {
  const subject = `Bajó de precio: ${product.name}`;
  const html = await emailShell({
    preview: `Ahora cuesta ${money(product.price, product.currency)} en ${vendor.companyName}`,
    title: "Uno de tus favoritos bajó de precio",
    storeName: vendor.companyName,
    storeLogoUrl: resolveAssetUrl(vendor.logoUrl),
    accentColor: vendor.color || undefined,
    footerNote: unsubscribeFooter(unsubscribeUrl, { reason: "Te escribimos porque guardaste este producto en tus favoritos." }),
    bodyMjml: `
      ${hello(customer)}
      ${paragraph(`<strong>${esc(product.name)}</strong>, de <strong>${esc(vendor.companyName)}</strong>, bajó de <s>${money(product.priceDropFrom, product.currency)}</s> a <strong>${money(product.price, product.currency)}</strong>.`)}
      ${ctaButton("Ver el producto", `${env.frontendUrl}${url}`)}
    `,
  });
  return { subject, html };
}

// stores: [{ companyName, slug, category, products }] de la misma provincia del cliente.
export async function nearbyStoresEmail({ customer, provinceName, stores, unsubscribeUrl }) {
  const { siteName } = await getBrandSettings();
  const subject = stores.length === 1 ? `Tienda nueva en ${provinceName}: ${stores[0].companyName}` : `${stores.length} tiendas nuevas en ${provinceName}`;
  const list = stores
    .map((s) => `<a href="${env.frontendUrl}/tienda/${encodeURIComponent(s.slug)}" style="color:#1a5f60;font-weight:700;">${esc(s.companyName)}</a>${s.category ? ` · ${esc(s.category)}` : ""} (${s.products} ${s.products === 1 ? "producto" : "productos"})`)
    .join("<br/>");
  const html = await emailShell({
    preview: `Abrieron esta semana en ${provinceName}`,
    title: `Tiendas nuevas en ${provinceName}`,
    storeName: siteName,
    footerNote: unsubscribeFooter(unsubscribeUrl, { reason: `Te escribimos porque tu cuenta es de ${esc(provinceName)}.` }),
    bodyMjml: `
      ${hello(customer)}
      ${paragraph(`Esta semana abrieron en ${esc(provinceName)}:`)}
      ${paragraph(list, { color: "#1b1b1d" })}
      ${stores.length === 1 ? ctaButton("Ver la tienda", `${env.frontendUrl}/tienda/${encodeURIComponent(stores[0].slug)}`) : ctaButton("Ver todas las tiendas", `${env.frontendUrl}/tiendas`)}
    `,
  });
  return { subject, html };
}
