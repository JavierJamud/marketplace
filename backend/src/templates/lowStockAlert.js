import { env } from "../config/env.js";
import { emailShell, ctaButton, smallNote, paragraph, esc } from "./_shared.js";
import { getBrandSettings } from "../controllers/settings.controller.js";

// Bloque 194 (pedido explícito — "notificación por correo al admin [de la
// tienda] para notificar sobre bajo stock en productos antes que se
// agoten"): mismo criterio visual que vendorInactivityReminderEmail.js —
// tono útil, nunca alarmista. `products` = [{ name, stock }] ya filtrados
// y ordenados (menos stock primero) por lowStock.job.js — este archivo solo
// arma el HTML, no decide el umbral.
export async function lowStockAlertEmail({ vendor, products }) {
  const { siteName } = await getBrandSettings();
  // Con puntos de venta el mismo producto puede venir por varios sitios: se cuentan productos, no filas.
  const count = new Set(products.map((p) => p.id ?? p.name)).size;
  const subject = count === 1 ? `"${products[0].name}" está por agotarse en tu tienda` : `${count} productos están por agotarse en tu tienda`;

  const rows = products
    .map(
      (p) =>
        `<tr><td style="padding:8px 0;border-bottom:1px solid #f0edee;color:#1b1b1d;font-size:13.5px;">${esc(p.name)}${p.place ? `<br><span style="color:#5f5e62;font-size:12px;">${esc(p.place)}</span>` : ""}</td><td style="padding:8px 0;border-bottom:1px solid #f0edee;text-align:right;color:#8A5100;font-size:13.5px;font-weight:700;">${p.stock === 0 ? "agotado" : `${p.stock} ${p.stock === 1 ? "unidad" : "unidades"}`}</td></tr>`
    )
    .join("");

  const html = await emailShell({
    preview: `${count === 1 ? "1 producto está" : `${count} productos están`} por agotarse en ${vendor.companyName}`,
    title: "Productos por agotarse",
    badge: { label: "Inventario", color: "#8A5100" },
    storeName: siteName,
    bodyMjml: `
      ${paragraph(`Hola equipo de <strong>${esc(vendor.companyName)}</strong>, ${count === 1 ? "este producto está" : "estos productos están"} quedándose sin stock:`)}
      ${paragraph(`<table role="presentation" width="100%" style="width:100%;border-collapse:collapse;">${rows}</table>`, { padding: "4px 0 8px" })}
      ${smallNote("Repón el stock (o marca el producto como \"disponible siempre\" si no le llevas seguimiento) antes de que se agote y deje de venderse. Te avisamos una sola vez por esta baja: si vuelve a subir y a bajar del umbral, te lo recordamos de nuevo.")}
      ${ctaButton("Ver mis productos", `${env.frontendUrl}/vendedor/productos`)}
    `,
  });
  return { subject, html };
}
