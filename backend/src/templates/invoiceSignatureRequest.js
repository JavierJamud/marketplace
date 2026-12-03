import { emailShell, ctaButton, paragraph, smallNote, esc } from "./_shared.js";

const money = (n, c) => `${Number(n).toLocaleString("es-CU", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${c}`;

// Correo al cliente para que firme a distancia el documento de su compra. La firma se usa en la factura de la tienda.
export async function invoiceSignatureRequestEmail({ vendorName, clientName, orderCode, items, totals, url, expiresAt, role = "CLIENT" }) {
  const deliverer = role === "DELIVERER";
  const subject = deliverer ? `${vendorName} te pide tu firma como quien entrega el pedido ${orderCode}` : `${vendorName} te pide tu firma para el pedido ${orderCode}`;
  const rows = items
    .map((i) => `<li>${esc(String(i.quantity))} × ${esc(i.name)}${i.size ? ` (talla ${esc(i.size)})` : ""} · ${esc(money(i.price * i.quantity, i.currency))}</li>`)
    .join("");
  const total = totals.map((t) => money(t.total, t.currency)).join(" + ");
  const html = await emailShell({
    preview: deliverer ? `Firma la entrega del pedido ${orderCode} de ${vendorName}` : `Firma tu compra en ${vendorName} (pedido ${orderCode})`,
    title: deliverer ? "Firma la entrega" : "Firma tu compra",
    badge: { label: "Firma pendiente", color: "#337475" },
    storeName: vendorName,
    bodyMjml: `
      ${paragraph(deliverer
        ? `Hola <strong>${esc(clientName)}</strong>, <strong>${esc(vendorName)}</strong> te indicó como la persona que entrega el pedido <strong>${esc(orderCode)}</strong> y necesita tu firma en la factura.`
        : `Hola <strong>${esc(clientName)}</strong>, <strong>${esc(vendorName)}</strong> necesita tu firma para completar el documento de tu pedido <strong>${esc(orderCode)}</strong>.`)}
      <mj-text font-size="14px" line-height="22px"><ul>${rows}</ul></mj-text>
      ${paragraph(`Total: <strong>${esc(total)}</strong>`)}
      ${paragraph(deliverer
        ? "Tu firma queda en la factura como constancia de que entregaste estos productos. Es solo para esta factura."
        : "Tu firma debe coincidir con la que aparece en tu carné de identidad: se usa en la factura como constancia de que compraste estos productos en una empresa legalmente registrada.")}
      ${ctaButton("Firmar ahora", url)}
      ${smallNote(`El enlace es solo para ti y vence el ${esc(new Date(expiresAt).toLocaleDateString("es-CU", { day: "numeric", month: "long", year: "numeric", timeZone: "America/Havana" }))}. Si no esperabas este correo, ignóralo: no se firma nada hasta que entres al enlace.`)}
    `,
  });
  return { subject, html };
}
