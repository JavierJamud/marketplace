import { emailShell, ctaButton, paragraph, smallNote, esc, resolveAssetUrl } from "./_shared.js";

// Agradecimiento por la compra, en nombre de la tienda, con el botón que lleva a escribir la reseña (sin iniciar sesión).
export async function reviewInvitationEmail({ vendorName, vendorLogoUrl, customerName, products, url }) {
  const first = String(customerName ?? "").trim().split(/\s+/)[0] || "";
  const subject = `Gracias por tu compra en ${vendorName}`;
  const list = (products ?? []).slice(0, 5).map((p) => `<li>${esc(p)}</li>`).join("");
  const html = await emailShell({
    preview: `${vendorName} te agradece tu compra. ¿Nos cuentas qué te pareció?`,
    title: "¡Gracias por tu compra!",
    storeName: vendorName,
    storeLogoUrl: resolveAssetUrl(vendorLogoUrl),
    bodyMjml: `
      ${paragraph(`${first ? `Hola <strong>${esc(first)}</strong>, ` : ""}en <strong>${esc(vendorName)}</strong> queremos darte las gracias por tu compra. Esperamos que te haya gustado.`)}
      ${list ? `<mj-text font-size="14px" line-height="22px"><ul>${list}</ul></mj-text>` : ""}
      ${paragraph("Tu opinión ayuda a otros clientes a elegir bien y a nosotros a mejorar. ¿Nos dejas una reseña breve? Toma menos de un minuto y no necesitas iniciar sesión.")}
      ${ctaButton("Dejar mi reseña", url)}
      ${smallNote("El enlace es solo para ti y vale 30 días. Si no esperabas este correo, ignóralo.")}
    `,
  });
  return { subject, html };
}
