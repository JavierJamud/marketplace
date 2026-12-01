import { currencyLabel } from "../lib/catalog.js";
import { env } from "../config/env.js";
import { emailShell, ctaButton, paragraph, smallNote, resolveAssetUrl, esc } from "./_shared.js";
import { unsubscribeFooter } from "./customerReminders.js";

// Bloque 160: correos de lo que le interesa al cliente. La reposición la pidió él ("Avísame"); la bajada de precio de un
// favorito es una promoción y lleva el enlace de baja (User.marketingEmails).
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

export async function cartOfferEmail({ customer, vendor, product, percent, code, expiresAt, unsubscribeUrl }) {
  const until = new Date(expiresAt).toLocaleDateString("es-CU", { day: "numeric", month: "long", timeZone: "America/Havana" });
  const subject = `${percent} % de descuento en ${product.name}, que está en tu carrito`;
  const html = await emailShell({
    preview: `${vendor.companyName} te ofrece ${percent} % de descuento hasta el ${until}`,
    title: "Hay una oferta para tu carrito",
    storeName: vendor.companyName,
    storeLogoUrl: resolveAssetUrl(vendor.logoUrl),
    accentColor: vendor.color || undefined,
    footerNote: unsubscribeFooter(unsubscribeUrl, { reason: "Te escribimos porque tienes este producto en tu carrito." }),
    bodyMjml: `
      ${hello(customer)}
      ${paragraph(`<strong>${esc(vendor.companyName)}</strong> te ofrece <strong>${percent} % de descuento</strong> en <strong>${esc(product.name)}</strong>, que tienes en tu carrito.`)}
      ${paragraph(`En el carrito toca <strong>Usar oferta</strong>, o escribe el código <strong>${esc(code)}</strong>. Vale hasta el ${until}.`)}
      ${ctaButton("Terminar mi pedido", `${env.frontendUrl}/carrito`)}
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
