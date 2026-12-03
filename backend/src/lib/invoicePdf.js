// La factura en PDF (A4). Estructura de una factura comercial: datos de quien emite, título, cliente y número, tabla de
// productos, forma de pago junto a los totales y los recuadros de firma (emite, entrega, recibe). La emite la tienda a través
// de la plataforma. pdfkit dibuja el documento a mano.
import fs from "node:fs";
import PDFDocument from "pdfkit";
import sharp from "sharp";
import { currencyLabel } from "./catalog.js";
import { lineAmount } from "./invoiceMath.js";
import { brandingLogoDiskPath } from "./uploadFiles.js";
import { ORDER_EVENT_LABEL } from "./orderEvents.js";
import { getBrandSettings } from "../controllers/settings.controller.js";
import { env } from "../config/env.js";

const M = 40;
const BOTTOM = 56;
const INK = "#16181b";
const MUTED = "#5b6066";
const LINE = "#c9ced3";
const SOFT = "#f3f4f5";
// Series que caben bajo la descripción; si son más, van en un anexo al final.
const SERIALS_INLINE = 8;

const num = (n) => Number(n).toLocaleString("es-CU", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const qty = (n) => Number(n).toLocaleString("es-CU", { maximumFractionDigits: 3 });
const money = (n, currency) => `${num(n)} ${currencyLabel(currency)}`;
const day = (d) => new Intl.DateTimeFormat("es-ES", { timeZone: "UTC", day: "2-digit", month: "2-digit", year: "numeric" }).format(new Date(d));
const dayTime = (d) => new Intl.DateTimeFormat("es-ES", { timeZone: "America/Havana", dateStyle: "short", timeStyle: "short" }).format(new Date(d));

// Color de la tienda para las líneas y el título; uno muy claro no se leería sobre blanco.
function accentOf(color) {
  if (!/^#[0-9a-f]{6}$/i.test(color ?? "")) return "#1a5f60";
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(color.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.3 ? "#1a5f60" : color;
}

async function logoPng(url) {
  const path = brandingLogoDiskPath(url);
  if (!path) return null;
  try {
    return await sharp(await fs.promises.readFile(path)).resize(240, 240, { fit: "inside" }).flatten({ background: "#ffffff" }).png().toBuffer();
  } catch {
    return null;
  }
}

// invoice: la fila (o el borrador) con items. options: { preview, suspended, events (movimientos del pedido) }
export async function generateInvoiceDocument(invoice, { preview = false, events = null } = {}) {
  const { siteName } = await getBrandSettings();
  const issuer = invoice.issuer ?? {};
  const client = invoice.client ?? {};
  const payment = invoice.payment ?? {};
  const delivery = invoice.delivery ?? {};
  const totals = invoice.totals ?? [];
  const accent = accentOf(issuer.color);
  const logo = await logoPng(issuer.logoUrl);
  const suspended = !!invoice.deletionRequestedAt;
  const single = totals.length === 1 ? totals[0].currency : null;
  const siteHost = env.frontendUrl.split(",")[0].trim().replace(/^https?:\/\//, "").replace(/\/+$/, "");

  const doc = new PDFDocument({ size: "A4", margins: { top: M, left: M, right: M, bottom: BOTTOM }, bufferPages: true, info: { Title: `Factura ${invoice.number}`, Author: issuer.legalName || issuer.companyName, Creator: siteName } });
  const chunks = [];
  doc.on("data", (c) => chunks.push(c));
  const done = new Promise((resolve, reject) => {
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
  });

  const W = doc.page.width - M * 2;
  const limit = () => doc.page.height - BOTTOM - 8;

  const slimHeader = () => {
    doc.font("Helvetica-Bold").fontSize(9).fillColor(INK).text(issuer.legalName || issuer.companyName, M, M - 6, { width: W * 0.65, lineBreak: false, ellipsis: true });
    doc.font("Helvetica").fillColor(MUTED).text(`Factura ${invoice.number}`, M, M - 6, { width: W, align: "right", lineBreak: false });
    doc.moveTo(M, M + 10).lineTo(M + W, M + 10).lineWidth(1).strokeColor(accent).stroke();
    doc.y = M + 22;
  };
  const room = (h) => {
    if (doc.y + h <= limit()) return false;
    doc.addPage();
    slimHeader();
    return true;
  };

  // "Etiqueta: valor" en una columna; devuelve la y donde termina.
  const facts = (rows, x, y, width, size = 9) => {
    let cy = y;
    for (const [label, value] of rows.filter((r) => r[1])) {
      doc.font("Helvetica-Bold").fontSize(size).fillColor(INK).text(`${label}: `, x, cy, { width, continued: true });
      doc.font("Helvetica").fillColor("#2b2f33").text(String(value));
      cy = doc.y + 1.5;
    }
    return cy;
  };

  // ---------------- quien emite
  const logoSize = 76;
  if (logo) doc.image(logo, M, M, { fit: [logoSize, logoSize], align: "center", valign: "center" });
  else {
    doc.roundedRect(M, M, logoSize, logoSize, 10).fill(accent);
    doc.font("Helvetica-Bold").fontSize(34).fillColor("#ffffff").text((issuer.companyName?.[0] ?? "?").toUpperCase(), M, M + 22, { width: logoSize, align: "center", lineBreak: false });
  }
  const ix = M + logoSize + 18;
  const iw = W - logoSize - 18;
  doc.font("Helvetica-Bold").fontSize(15).fillColor(INK).text(issuer.legalName || issuer.companyName, ix, M, { width: iw });
  if (issuer.legalName && issuer.legalName !== issuer.companyName) doc.font("Helvetica").fontSize(9).fillColor(MUTED).text(issuer.companyName, ix, doc.y, { width: iw });
  let y = doc.y + 4;
  y = facts([["Domicilio", issuer.address]], ix, y, iw);
  const half = (iw - 12) / 2;
  // Los datos personales del responsable salen solo si la tienda lo eligió (por defecto sí); si no, solo los de la empresa.
  const left = facts([["Teléfono", issuer.phone], ["NIT / ID fiscal", issuer.taxId], ["Tipo de entidad", issuer.entityType], ["Código", issuer.companyCode], ["Responsable", issuer.ownerName]], ix, y, half);
  const right = facts([["Correo", issuer.email], ["Licencia / registro", issuer.license], ["Contrato N.º", issuer.contractNumber], ["CI del responsable", issuer.ownerIdNumber]], ix + half + 12, y, half);
  y = Math.max(left, right, M + logoSize) + 12;

  // ---------------- título
  doc.font("Helvetica-Bold").fontSize(22);
  const titleW = doc.widthOfString("FACTURA");
  doc.rect(M, y + 7, W - titleW - 14, 3).fill(accent);
  doc.rect(M, y + 13, W - titleW - 14, 1).fill(accent);
  doc.fillColor(accent).text("FACTURA", M + W - titleW, y, { lineBreak: false });
  y += 34;

  // ---------------- cliente y número
  const boxGap = 10;
  const numberW = 168;
  const clientW = W - numberW - boxGap;
  const clientRows = [
    ["Nombre o razón social", client.name],
    ["Identificación / NIT", client.idNumber],
    ["Tipo", client.kind],
    ["Domicilio", client.address],
    ["Teléfono", client.phone],
    ["Correo", client.email],
    ["Contrato con el cliente N.º", client.contractNumber],
  ];
  doc.font("Helvetica-Bold").fontSize(10).fillColor(accent).text("Cliente", M + 10, y + 8, { lineBreak: false });
  const clientEnd = facts(clientRows, M + 10, y + 24, clientW - 20);
  const numberRows = [
    ["Factura N.º", preview && !invoice.id ? "Se asigna al emitir" : invoice.number],
    ["Fecha", day(invoice.issueDate)],
    ["Pedido", invoice.orderCode],
    ["Punto de venta", invoice.pointName],
    ["Modificada", invoice.version > 1 ? `${dayTime(invoice.updatedAt ?? new Date())} (versión ${invoice.version})` : null],
  ];
  const numberEnd = facts(numberRows, M + clientW + boxGap + 10, y + 10, numberW - 20);
  const boxH = Math.max(clientEnd, numberEnd) - y + 8;
  doc.lineWidth(0.9).strokeColor(accent).rect(M, y, clientW, boxH).stroke().rect(M + clientW + boxGap, y, numberW, boxH).stroke();
  doc.y = y + boxH + 14;

  // ---------------- productos
  const amountHead = single ? ` ${currencyLabel(single)}` : "";
  const cols = [
    { key: "n", title: "Ítem", w: 28, align: "center" },
    { key: "code", title: "Código", w: 74, align: "left" },
    { key: "desc", title: "Descripción", w: 0, align: "left" },
    { key: "unit", title: "UM", w: 30, align: "center" },
    { key: "qty", title: "Cant.", w: 44, align: "right" },
    { key: "price", title: `Precio${amountHead}`, w: 72, align: "right" },
    { key: "amount", title: `Importe${amountHead}`, w: 82, align: "right" },
  ];
  cols[2].w = W - cols.reduce((s, c) => s + c.w, 0);
  const grid = (top, height) => {
    doc.lineWidth(0.6).strokeColor(LINE).rect(M, top, W, height).stroke();
    let x = M;
    for (const c of cols.slice(0, -1)) {
      x += c.w;
      doc.moveTo(x, top).lineTo(x, top + height).stroke();
    }
  };
  const tableHead = () => {
    const top = doc.y;
    doc.rect(M, top, W, 20).fill(SOFT);
    grid(top, 20);
    let x = M;
    doc.font("Helvetica-Bold").fontSize(8.5).fillColor(INK);
    for (const c of cols) {
      doc.text(c.title, x + 4, top + 6, { width: c.w - 8, align: c.align === "right" ? "right" : "center", lineBreak: false });
      x += c.w;
    }
    doc.y = top + 20;
  };
  room(60);
  tableHead();
  const annex = [];
  invoice.items.forEach((item, index) => {
    const serials = item.serials ?? [];
    let extra = item.size ? `Talla: ${item.size}` : "";
    // Un número de serie por línea, uno debajo del otro.
    if (serials.length && serials.length <= SERIALS_INLINE) extra = [extra, serials.length === 1 ? `N.º de serie: ${serials[0]}` : `N.º de serie:\n${serials.map((s, k) => `${k + 1}. ${s}`).join("\n")}`].filter(Boolean).join("\n");
    else if (serials.length) {
      extra = [extra, `${serials.length} números de serie en el anexo`].filter(Boolean).join("\n");
      annex.push({ index: index + 1, item, serials });
    }
    const values = {
      n: String(index + 1),
      code: item.code ?? "",
      desc: item.description,
      unit: item.unit,
      qty: qty(item.quantity),
      price: single ? num(item.price) : money(item.price, item.currency),
      amount: single ? num(lineAmount({ quantity: Number(item.quantity), price: Number(item.price) })) : money(lineAmount({ quantity: Number(item.quantity), price: Number(item.price) }), item.currency),
    };
    doc.font("Helvetica").fontSize(9);
    const descH = doc.heightOfString(values.desc, { width: cols[2].w - 8 });
    const extraH = extra ? doc.fontSize(7.8).heightOfString(extra, { width: cols[2].w - 8 }) + 2 : 0;
    const codeH = doc.fontSize(8.5).heightOfString(values.code || " ", { width: cols[1].w - 8 });
    const h = Math.max(20, descH + extraH + 10, codeH + 10);
    if (room(h)) tableHead();
    const top = doc.y;
    grid(top, h);
    let x = M;
    for (const c of cols) {
      const size = c.key === "code" ? 8.5 : c.key === "price" || c.key === "amount" ? 8.8 : 9;
      doc.font("Helvetica").fontSize(size).fillColor(INK).text(values[c.key], x + 4, top + 5, { width: c.w - 8, align: c.align });
      if (c.key === "desc" && extra) doc.fontSize(7.8).fillColor(MUTED).text(extra, x + 4, top + 5 + descH + 2, { width: c.w - 8 });
      x += c.w;
    }
    doc.y = top + h;
  });
  doc.y += 12;

  // ---------------- pago y totales
  const totalsW = 220;
  const payW = W - totalsW - 14;
  const totalRows = [];
  for (const t of totals) {
    const suffix = single ? "" : ` ${currencyLabel(t.currency)}`;
    totalRows.push({ label: `Subtotal${suffix}`, value: money(t.subtotal, t.currency) });
    for (const l of t.lines ?? []) totalRows.push({ label: `${l.label}${l.percent ? ` (${qty(l.percent)} %)` : ""}`, value: `${l.kind === "DISCOUNT" ? "-" : "+"}${money(l.amount, t.currency)}` });
    totalRows.push({ label: `TOTAL${suffix || ` ${currencyLabel(t.currency)}`}`, value: money(t.total, t.currency), strong: true });
  }
  const payRows = [
    ["Forma de pago", payment.method],
    ["Términos", payment.terms],
    ["Información bancaria", payment.bankDetails],
    ["Observaciones", payment.notes],
  ].filter((r) => r[1]);
  doc.font("Helvetica").fontSize(9);
  const payH = payRows.length ? payRows.reduce((s, [l, v]) => s + doc.heightOfString(`${l}: ${v}`, { width: payW - 20 }) + 4, 12) : 0;
  const totalsH = totalRows.reduce((s, r) => s + (r.strong ? 26 : 15), 6);
  room(Math.max(payH, totalsH) + 6);
  const top = doc.y;
  let payEnd = top;
  if (payRows.length) {
    payEnd = facts(payRows, M + 10, top + 9, payW - 20) + 6;
    doc.lineWidth(0.9).strokeColor(accent).rect(M, top, payW, payEnd - top).stroke();
  }
  let ty = top + 2;
  const tx = M + W - totalsW;
  for (const r of totalRows) {
    if (r.strong) {
      doc.rect(tx, ty + 1, totalsW, 21).fill(SOFT);
      doc.font("Helvetica-Bold").fontSize(11).fillColor(INK).text(r.label, tx + 8, ty + 7, { width: totalsW * 0.42, lineBreak: false });
      doc.text(r.value, tx + totalsW * 0.42, ty + 7, { width: totalsW * 0.58 - 8, align: "right", lineBreak: false });
      ty += 26;
    } else {
      doc.font("Helvetica").fontSize(9).fillColor(INK).text(r.label, tx + 8, ty + 3, { width: totalsW * 0.56, lineBreak: false, ellipsis: true });
      doc.text(r.value, tx + totalsW * 0.56, ty + 3, { width: totalsW * 0.44 - 8, align: "right", lineBreak: false });
      ty += 15;
    }
  }
  doc.y = Math.max(payEnd, ty) + 16;

  // ---------------- firmas: la del dueño va sobre su línea
  const sigH = 128;
  room(sigH);
  const sy = doc.y;
  const colW = (W - 24) / 3;
  const blocks = [
    { title: "Emite", rows: [["Nombre", invoice.signerName], ["Cargo", invoice.signerRole]], signature: invoice.signature },
    // Quien entrega firma por su propio enlace (no es la firma del dueño). Quien recibe no lleva cargo: solo recibe.
    { title: "Entrega", rows: [["Nombre", delivery.deliveredByName], ["CI", delivery.deliveredById], ["Tel.", delivery.deliveredByPhone], ["Cargo", delivery.deliveredByRole]], signature: invoice.delivererSignature, signedAt: invoice.delivererSignedAt },
    { title: "Recibe", rows: [["Nombre", delivery.receivedByName || (invoice.clientSignature ? invoice.clientName : null)], ["CI", delivery.receivedById], ["Tel.", delivery.receivedByPhone]], signature: invoice.clientSignature, signedAt: invoice.clientSignedAt },
  ];
  blocks.forEach((b, i) => {
    const x = M + i * (colW + 12);
    doc.font("Helvetica-Bold").fontSize(10).fillColor(accent).text(b.title, x, sy, { width: colW, lineBreak: false });
    let cy = sy + 16;
    for (const [label, value] of b.rows) {
      doc.font("Helvetica-Bold").fontSize(8.5).fillColor(INK).text(`${label}: `, x, cy, { width: colW, continued: !!value, lineBreak: !!value });
      if (value) doc.font("Helvetica").text(String(value), { lineBreak: false, ellipsis: true });
      cy += 13;
    }
    const lineY = sy + sigH - 22;
    if (b.signature) doc.image(Buffer.from(b.signature), x + 6, lineY - 50, { fit: [colW - 12, 48], align: "center", valign: "bottom" });
    doc.moveTo(x, lineY).lineTo(x + colW, lineY).lineWidth(0.9).strokeColor(accent).stroke();
    doc.font("Helvetica-Bold").fontSize(8.5).fillColor(INK).text(b.signedAt ? `Firma digital · ${dayTime(b.signedAt)}` : b.title === "Recibe" ? "Firma y fecha" : "Firma", x, lineY + 5, { width: colW, lineBreak: false, ellipsis: true });
  });
  doc.y = sy + sigH;

  // ---------------- movimientos del pedido
  if (events?.length) {
    room(34 + Math.min(events.length, 3) * 13);
    doc.y += 8;
    doc.font("Helvetica-Bold").fontSize(9.5).fillColor(accent).text("Registro del pedido", M, doc.y);
    doc.y += 3;
    for (const ev of events) {
      room(13);
      const at = doc.y;
      doc.font("Helvetica").fontSize(8.3).fillColor(MUTED).text(dayTime(ev.createdAt), M, at, { width: 90, lineBreak: false });
      doc.fillColor(INK).text([ORDER_EVENT_LABEL[ev.type] ?? ev.type, ev.detail].filter(Boolean).join(". "), M + 96, at, { width: W - 96, lineBreak: false, ellipsis: true });
      doc.y = at + 12;
    }
  }

  // ---------------- anexo de números de serie
  if (annex.length) {
    doc.addPage();
    slimHeader();
    doc.font("Helvetica-Bold").fontSize(13).fillColor(INK).text("Anexo: números de serie", M, doc.y);
    doc.y += 6;
    for (const { index, item, serials } of annex) {
      room(40);
      doc.font("Helvetica-Bold").fontSize(9.5).fillColor(INK).text(`Ítem ${index}. ${item.description}`, M, doc.y, { width: W });
      doc.y += 4;
      // Uno por línea, en una sola columna.
      serials.forEach((s, i) => {
        room(13);
        const at = doc.y;
        doc.font("Courier").fontSize(8.5).fillColor(INK).text(`${i + 1}. ${s}`, M, at, { width: W, lineBreak: false, ellipsis: true });
        doc.y = at + 12.5;
      });
      doc.y += 8;
    }
  }

  // ---------------- marca de agua y pie en cada hoja
  const range = doc.bufferedPageRange();
  for (let i = 0; i < range.count; i++) {
    doc.switchToPage(range.start + i);
    const { width, height } = doc.page;
    const mark = suspended ? "SUSPENDIDA" : preview ? "VISTA PREVIA" : null;
    if (mark) {
      doc.save();
      doc.rotate(-35, { origin: [width / 2, height / 2] });
      doc.font("Helvetica-Bold").fontSize(mark.length > 10 ? 70 : 82).fillColor(suspended ? "#b3261e" : "#5b6066").fillOpacity(0.14).text(mark, 0, height / 2 - 40, { width, align: "center", lineBreak: false });
      doc.restore();
      doc.fillOpacity(1);
    }
    // El pie vive dentro del margen inferior: se desactiva un momento para que pdfkit no agregue otra hoja.
    const saved = doc.page.margins.bottom;
    doc.page.margins.bottom = 0;
    const fy = height - 40;
    doc.moveTo(M, fy - 6).lineTo(width - M, fy - 6).lineWidth(0.6).strokeColor(LINE).stroke();
    doc.font("Helvetica").fontSize(7.8).fillColor(MUTED).text(`Factura emitida a través de ${siteName} (${siteHost}).`, M, fy, { width: W, lineBreak: false });
    if (issuer.storeUrl) doc.fillColor("#1a5d8f").text(issuer.storeUrl.replace(/^https?:\/\//, ""), M, fy + 11, { width: W * 0.7, lineBreak: false, ellipsis: true, link: issuer.storeUrl, underline: true });
    doc.fillColor(MUTED).text(`Factura ${invoice.number} · Página ${i + 1} de ${range.count}`, M, fy + 11, { width: W, align: "right", lineBreak: false, underline: false });
    doc.page.margins.bottom = saved;
  }

  doc.end();
  return done;
}
