// Facturas de las tiendas: emitidas desde un pedido confirmado o sueltas, guardadas, editables y con eliminación diferida
// (quedan suspendidas 30 días y luego se borran solas, jobs/invoicePurge.job.js). El controlador decide quién puede qué; aquí
// están las reglas de la factura.
import crypto from "node:crypto";
import sharp from "sharp";
import { prisma } from "../lib/prisma.js";
import { env } from "../config/env.js";
import { AppError } from "../utils/AppError.js";
import { computeInvoice, lineAmount } from "../lib/invoiceMath.js";
import { decrementSizeStock, incrementSizeStock } from "../lib/productStock.js";
import { extraPointOf, returnPointStock, takePointStock } from "../lib/pointStock.js";
import { registerPoint, productAtRegister } from "../lib/posPoint.js";
import { orderWhereAtPoint } from "../lib/staffPoint.js";
import { channelLabel } from "../lib/catalog.js";
import { havanaDay } from "../lib/siteTraffic.js";
import { contentFingerprint } from "../lib/invoiceFingerprint.js";
import { canInvoiceStatus, invoiceBlockedMessage } from "../lib/orderStatus.js";
import { findForClient, saveClientSignature } from "../lib/clientSignatures.js";

export const PURGE_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;
const SIGNATURE_MAX_CHARS = 500_000;

export const purgeDate = (invoice) => (invoice.deletionRequestedAt ? new Date(invoice.deletionRequestedAt.getTime() + PURGE_DAYS * DAY_MS) : null);

const clean = (v) => {
  const s = String(v ?? "").trim();
  return s || null;
};

// ---------------------------------------------------------------- datos de la tienda y firma
export async function getSettingsRow(vendorId, db = prisma) {
  return (await db.vendorInvoiceSettings.findUnique({ where: { vendorId } })) ?? { vendorId, prefix: "F", nextNumber: 1, staffCanUseSignature: false, signature: null };
}

export const signatureDataUrl = (bytes) => (bytes ? `data:image/png;base64,${Buffer.from(bytes).toString("base64")}` : null);

// La firma llega dibujada como PNG en la página. Se comprueba, se recorta a lo dibujado y se guarda pequeña.
export async function signatureFromDataUrl(dataUrl) {
  const text = String(dataUrl ?? "");
  if (!text.startsWith("data:image/png;base64,") || text.length > SIGNATURE_MAX_CHARS) throw new AppError("La firma no es válida. Vuelve a dibujarla.", 400);
  const input = Buffer.from(text.slice("data:image/png;base64,".length), "base64");
  try {
    const meta = await sharp(input, { limitInputPixels: 4_000_000 }).metadata();
    if (meta.format !== "png") throw new Error("formato");
    const base = await sharp(input, { limitInputPixels: 4_000_000 }).ensureAlpha().toBuffer();
    const stats = await sharp(base).stats();
    // Sin ningún trazo (todo transparente) no hay firma.
    if (stats.channels[3].max === 0) throw new AppError("La firma está vacía: dibújala antes de usarla.", 400);
    const trimmed = await sharp(base).trim({ background: { r: 0, g: 0, b: 0, alpha: 0 }, threshold: 1 }).toBuffer();
    return await sharp(trimmed).resize(600, 220, { fit: "inside", withoutEnlargement: true }).png().toBuffer();
  } catch (err) {
    if (err instanceof AppError) throw err;
    throw new AppError("La firma no es válida. Vuelve a dibujarla.", 400);
  }
}

// ¿La empresa tiene algún número que la identifique (NIT, número de entidad, código, licencia de TCP o MIPYME)?
const hasCompanyId = (settings, vendor) => !!(clean(settings.taxId) || clean(settings.companyCode) || clean(settings.license) || clean(vendor?.companyTaxId));

export async function saveSettings(vendorId, data) {
  const current = await getSettingsRow(vendorId);
  if (data.nextNumber !== undefined && data.nextNumber < current.nextNumber) {
    throw new AppError(`El próximo número no puede bajar de ${current.nextNumber}: ya hay facturas hasta ahí.`, 400);
  }
  const fields = ["legalName", "taxId", "companyCode", "license", "contractNumber", "entityType", "bankDetails", "paymentTerms", "notes", "signerName", "signerRole"];
  const values = Object.fromEntries(fields.filter((f) => data[f] !== undefined).map((f) => [f, clean(data[f])]));
  if (data.prefix !== undefined) values.prefix = clean(data.prefix)?.toUpperCase() ?? "F";
  if (data.nextNumber !== undefined) values.nextNumber = data.nextNumber;
  if (data.staffCanUseSignature !== undefined) values.staffCanUseSignature = data.staffCanUseSignature;
  if (data.requireClientSignature !== undefined) values.requireClientSignature = data.requireClientSignature;
  if (data.showOwnerData !== undefined) {
    // Sin los datos personales la factura se identifica solo con la empresa: tiene que haber con qué.
    const vendor = await prisma.vendor.findUnique({ where: { id: vendorId }, select: { companyTaxId: true } });
    if (data.showOwnerData === false && !hasCompanyId({ ...current, ...values }, vendor)) {
      throw new AppError("Para no mostrar tus datos personales, escribe antes el número de identificación de tu empresa (NIT, número de entidad, TCP, MIPYME...).", 400);
    }
    values.showOwnerData = data.showOwnerData;
  }
  return prisma.vendorInvoiceSettings.upsert({ where: { vendorId }, create: { vendorId, ...values }, update: values });
}

export async function saveSignature(vendorId, dataUrl) {
  const signature = await signatureFromDataUrl(dataUrl);
  const values = { signature, signatureUpdatedAt: new Date() };
  return prisma.vendorInvoiceSettings.upsert({ where: { vendorId }, create: { vendorId, ...values }, update: values });
}

export async function removeSignature(vendorId) {
  await prisma.vendorInvoiceSettings.updateMany({ where: { vendorId }, data: { signature: null, signatureUpdatedAt: null, staffCanUseSignature: false } });
}

// `showOwner`: con los datos personales del responsable (nombre y carné) o solo con los de la empresa.
export function issuerSnapshot(vendor, settings, showOwner = settings.showOwnerData !== false) {
  const site = env.frontendUrl.split(",")[0].trim().replace(/\/+$/, "");
  return {
    showOwner: !!showOwner,
    ownerName: showOwner ? clean(vendor.ownerName) : null,
    ownerIdNumber: showOwner ? clean(vendor.ownerIdNumber) : null,
    entityType: settings.entityType ?? null,
    companyName: vendor.companyName,
    legalName: settings.legalName ?? null,
    taxId: settings.taxId ?? vendor.companyTaxId ?? null,
    companyCode: settings.companyCode ?? null,
    license: settings.license ?? null,
    contractNumber: settings.contractNumber ?? null,
    address: vendor.companyAddress ?? null,
    phone: vendor.whatsapp ?? null,
    email: vendor.email ?? null,
    color: vendor.color ?? null,
    logoUrl: vendor.logoUrl ?? null,
    storeUrl: `${site}/tienda/${vendor.slug}`,
  };
}

// ---------------------------------------------------------------- productos y clientes para escribir la factura
export async function searchProducts(vendorId, { q, pointId }) {
  const { current, pointId: extra, points } = await registerPoint(vendorId, pointId, { strict: false });
  const term = clean(q);
  const where = {
    vendorId,
    isActive: true,
    ...(extra ? { pointOffers: { some: { pointId: extra } } } : points.length ? { soldAtMain: true } : {}),
    ...(term ? { OR: [{ name: { contains: term, mode: "insensitive" } }, { barcode: term }] } : {}),
  };
  const rows = await prisma.product.findMany({
    where,
    orderBy: [{ name: "asc" }],
    take: 20,
    select: { id: true, name: true, barcode: true, price: true, currency: true, stock: true, unlimitedStock: true, sizes: true, sizeStock: true, images: true, soldAtMain: true },
  });
  const products = [];
  for (const row of rows) {
    const shown = extra ? await productAtRegister(prisma, row, extra) : row;
    const sizeStock = extra ? (await prisma.productPoint.findUnique({ where: { productId_pointId: { productId: row.id, pointId: extra } }, select: { sizeStock: true } }))?.sizeStock : row.sizeStock;
    products.push({
      id: row.id,
      name: row.name,
      code: row.barcode,
      price: Number(shown.price),
      currency: shown.currency,
      stock: shown.stock,
      unlimitedStock: shown.unlimitedStock,
      sizes: row.sizes,
      sizeStock: sizeStock ?? null,
      image: row.images?.[0] ?? null,
    });
  }
  return { products, point: current };
}

// Clientes ya facturados (el más reciente de cada uno), con sus datos y su contrato para no escribirlos otra vez.
export async function pastClients(where, q) {
  const term = clean(q);
  const rows = await prisma.invoice.findMany({
    where: { ...where, ...(term ? { AND: [{ OR: [{ clientName: { contains: term, mode: "insensitive" } }, { clientIdNumber: { contains: term, mode: "insensitive" } }] }] } : {}) },
    orderBy: { createdAt: "desc" },
    take: 200,
    select: { client: true, clientIdNumber: true },
  });
  const seen = new Map();
  for (const r of rows) if (!seen.has(r.clientIdNumber.toUpperCase())) seen.set(r.clientIdNumber.toUpperCase(), r.client);
  return [...seen.values()].slice(0, 8);
}

// ---------------------------------------------------------------- desde un pedido
export async function loadOrder(vendorId, orderId, staffPoint, ownAgentId = null) {
  const order = await prisma.order.findFirst({
    where: { id: orderId, vendorId, ...(ownAgentId ? { agentId: ownAgentId } : {}), ...(staffPoint ? orderWhereAtPoint(staffPoint) : {}) },
    include: { items: { include: { product: { select: { barcode: true } }, units: { select: { code: true }, orderBy: { createdAt: "asc" } } } }, discountCode: { select: { code: true, currency: true } }, vendor: { select: { currency: true } } },
  });
  if (!order) throw new AppError("Pedido no encontrado.", 404);
  if (order.status === "NEW") throw new AppError("Este pedido todavía no fue confirmado. Confirma la venta antes de facturarlo.", 400);
  if (order.status === "CANCELLED") throw new AppError("Este pedido fue rechazado o cancelado, no se puede facturar.", 400);
  // La factura se emite cuando el pedido ya salió de la tienda: marcado Enviado (si lo llevan) o Recolectado (si lo recoge el cliente), o ya
  // Entregado. Mientras está solo Vendido (en preparación) todavía puede cambiar.
  if (!canInvoiceStatus(order.status)) throw new AppError(invoiceBlockedMessage(order), 400, { reason: "ORDER_NOT_SENT" });
  return order;
}

const optionsText = (selected) => {
  if (!selected || typeof selected !== "object") return "";
  return Object.entries(selected)
    .map(([k, v]) => `${k}: ${Array.isArray(v) ? v.join(", ") : v}`)
    .join(" · ");
};

// "Tipo" del cliente en la factura según el documento que dio en el pedido.
const ID_KIND = { CU_ID: "Persona natural (carné de identidad)", PASSPORT: "Persona natural (pasaporte)", OTHER: "Persona natural (otro documento)" };

// El borrador de factura de un pedido: sus productos, su descuento, sus puntos usados y su envío, para revisarlo antes de emitir.
export async function draftFromOrder(order) {
  const items = order.items.map((i) => ({
    productId: i.productId,
    code: i.product?.barcode ?? null,
    description: [i.name, optionsText(i.selectedOptions)].filter(Boolean).join(". "),
    unit: "U",
    quantity: i.quantity,
    price: Number(i.price),
    currency: i.currency ?? "CUP",
    size: i.size ?? null,
    // Las series de las unidades vendidas en esta línea se escriben solas.
    serials: (i.units ?? []).map((u) => u.code),
  }));
  const currencies = new Set(items.map((i) => i.currency));
  const onlyCurrency = currencies.size === 1 ? [...currencies][0] : null;
  const adjustments = [];
  if (Number(order.discountAmount) > 0) {
    const currency = order.discountCode?.currency ?? onlyCurrency ?? order.vendor.currency;
    adjustments.push({ kind: "DISCOUNT", label: order.discountCode?.code ? `Código ${order.discountCode.code}` : "Descuento", mode: "FIXED", value: Number(order.discountAmount), currency });
  }
  if (Number(order.loyaltyDiscount) > 0) {
    adjustments.push({ kind: "DISCOUNT", label: "Puntos usados", mode: "FIXED", value: Number(order.loyaltyDiscount), currency: onlyCurrency ?? order.vendor.currency });
  }
  for (const fee of Array.isArray(order.shippingFees) ? order.shippingFees : []) {
    if (Number(fee.amount) > 0) adjustments.push({ kind: "CHARGE", label: "Envío", mode: "FIXED", value: Number(fee.amount), currency: fee.currency });
  }
  const province = order.shippingProvinceId ? await prisma.province.findUnique({ where: { id: order.shippingProvinceId }, select: { name: true } }) : null;
  return {
    orderId: order.id,
    orderCode: order.code,
    pointId: order.pointId,
    pointName: order.pointName,
    // Si recibió otra persona, la factura va a su nombre y con su documento (es quien recibe y firma); el correo sigue siendo el de
    // quien compró, para enviársela. Si recibió quien compra, lleva su documento.
    client: {
      name: (order.recipientName || order.customerName) ?? "",
      idNumber: (order.recipientName ? order.recipientIdNumber : order.customerIdNumber) ?? "",
      kind: (order.recipientName ? order.recipientIdType : order.customerIdType) ? ID_KIND[order.recipientName ? order.recipientIdType : order.customerIdType] ?? "" : "",
      address: [order.shippingAddress, province?.name].filter(Boolean).join(", "),
      phone: (order.recipientName ? order.recipientPhone : order.customerPhone) ?? "",
      email: order.customerEmail ?? "",
      contractNumber: "",
    },
    items,
    adjustments,
    payment: { method: channelLabel(order.channel) || "" },
    delivery: { receivedByName: order.recipientName || order.customerName || "", receivedById: (order.recipientName ? order.recipientIdNumber : order.customerIdNumber) ?? "" },
  };
}

// ---------------------------------------------------------------- inventario
async function takeStock(tx, vendorId, extraPoint, item) {
  if (!item.productId) return 0;
  const product = await tx.product.findFirst({ where: { id: item.productId, vendorId }, select: { id: true, name: true, stock: true, unlimitedStock: true, sizes: true, soldAtMain: true } });
  if (!product) return 0;
  const quantity = Number(item.quantity);
  if (!Number.isInteger(quantity)) throw new AppError(`Para descontar "${product.name}" del inventario la cantidad tiene que ser entera.`, 400);
  if (product.sizes.length && !item.size) throw new AppError(`Elige la talla de "${product.name}" para descontarla del inventario.`, 400);
  if (extraPoint) {
    const taken = await takePointStock(tx, { pointId: extraPoint.id, productId: product.id, size: item.size ?? null, quantity });
    if (!taken.ok) throw new AppError(`No hay suficiente existencia de "${product.name}" en ${extraPoint.name} (quedan ${taken.available}).`, 409);
    return taken.available === null ? 0 : quantity;
  }
  if (product.soldAtMain === false) throw new AppError(`"${product.name}" no se vende en el punto principal.`, 409);
  if (product.unlimitedStock) return 0;
  const ok = item.size
    ? await decrementSizeStock(tx, product.id, item.size, quantity)
    : (await tx.product.updateMany({ where: { id: product.id, stock: { gte: quantity } }, data: { stock: { decrement: quantity } } })).count > 0;
  if (!ok) throw new AppError(`No hay suficiente existencia de "${product.name}"${item.size ? ` en la talla ${item.size}` : ""}.`, 409);
  return quantity;
}

// Devuelve al inventario lo que las líneas habían descontado, al sitio del que salió.
async function returnStock(tx, invoice, items) {
  const point = await extraPointOf(tx, invoice.pointId);
  for (const item of items) {
    if (!item.productId || !item.stockTaken) continue;
    if (point) await returnPointStock(tx, { pointId: point.id, productId: item.productId, size: item.size, quantity: item.stockTaken });
    else if (item.size) await incrementSizeStock(tx, item.productId, item.size, item.stockTaken);
    else await tx.product.updateMany({ where: { id: item.productId }, data: { stock: { increment: item.stockTaken } } });
  }
}

// Un número de serie no puede salir en dos facturas vigentes de la tienda: es lo que prueba qué se vendió a quién.
async function assertSerialsFree(db, vendorId, items, exceptId) {
  const all = items.flatMap((i) => i.serials);
  const repeated = all.find((s, i) => all.indexOf(s) !== i);
  if (repeated) throw new AppError(`El número de serie ${repeated} está repetido en esta factura.`, 400);
  if (!all.length) return;
  const clash = await db.invoiceItem.findFirst({
    where: { serials: { hasSome: all }, invoice: { vendorId, deletionRequestedAt: null, ...(exceptId ? { id: { not: exceptId } } : {}) } },
    select: { serials: true, invoice: { select: { number: true } } },
  });
  if (clash) throw new AppError(`El número de serie ${clash.serials.find((s) => all.includes(s))} ya está en la factura ${clash.invoice.number}.`, 409);
}

// Un solo cambio a la vez por tienda mientras se mueven números, series e inventario.
const lockVendor = (tx, vendorId) => tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`invoices:${vendorId}`}))`;

// ---------------------------------------------------------------- armar y comprobar
// `input` ya viene validado en forma por el controlador. Devuelve todo lo que se guarda (y lo que dibuja la vista previa).
export async function buildInvoice({ vendor, input, order = null, point = null, existing = null }) {
  const settings = await getSettingsRow(vendor.id);
  if (!clean(vendor.companyAddress)) throw new AppError("Completa la dirección de la empresa en Configuración > Facturación y otros antes de emitir facturas.", 400);
  // Datos personales del responsable en esta factura: lo elegido ahora, si no lo que tenía, si no lo que dice la tienda.
  const showOwner = input.showOwnerData ?? existing?.issuer?.showOwner ?? settings.showOwnerData !== false;
  if (!showOwner && !hasCompanyId(settings, vendor)) {
    throw new AppError("Sin tus datos personales la factura se identifica con los de la empresa: escribe su número de identificación (NIT, número de entidad, TCP, MIPYME...) en Facturas > Datos y firma.", 400);
  }

  const ids = [...new Set(input.items.map((i) => i.productId).filter(Boolean))];
  const products = ids.length ? await prisma.product.findMany({ where: { id: { in: ids }, vendorId: vendor.id }, select: { id: true, barcode: true } }) : [];
  const byId = new Map(products.map((p) => [p.id, p]));
  // Líneas de un pedido o de una factura anterior cuyo producto ya se borró: quedan como líneas escritas a mano.
  const items = input.items.map((i, position) => {
    const product = i.productId ? byId.get(i.productId) : null;
    if (i.productId && !product && !order && !existing) throw new AppError(`Uno de los productos ya no está en tu tienda: "${i.description}".`, 400);
    const serials = (i.serials ?? []).map((s) => s.trim().toUpperCase()).filter(Boolean);
    const quantity = Math.round(Number(i.quantity) * 1000) / 1000;
    if (serials.length > Math.ceil(quantity)) throw new AppError(`"${i.description}" tiene más números de serie (${serials.length}) que unidades.`, 400);
    return {
      position,
      productId: product?.id ?? null,
      code: clean(i.code) ?? product?.barcode ?? null,
      description: i.description.trim(),
      unit: clean(i.unit) ?? "U",
      quantity,
      price: Math.round(Number(i.price) * 100) / 100,
      currency: i.currency,
      size: clean(i.size),
      serials,
    };
  });
  const adjustments = input.adjustments.map((a) => ({ kind: a.kind, label: a.label.trim(), mode: a.mode, value: Number(a.value), currency: a.mode === "FIXED" ? a.currency : null }));
  const { totals, errors } = computeInvoice(items, adjustments);
  if (errors.length) throw new AppError(errors[0], 400);
  if (items.some((i) => lineAmount(i) > 9_999_999_999)) throw new AppError("El importe de una línea es demasiado grande.", 400);

  const client = Object.fromEntries(["name", "idNumber", "kind", "address", "phone", "email", "contractNumber"].map((f) => [f, clean(input.client[f])]));
  const payment = Object.fromEntries(["method", "terms", "bankDetails", "notes"].map((f) => [f, clean(input.payment?.[f])]));
  const delivery = Object.fromEntries(["deliveredByName", "deliveredById", "deliveredByPhone", "deliveredByRole", "receivedByName", "receivedById", "receivedByPhone", "receivedByRole"].map((f) => [f, clean(input.delivery?.[f])]));
  const issueDate = input.issueDate ? new Date(`${input.issueDate}T00:00:00Z`) : existing?.issueDate ?? havanaDay();
  if (Number.isNaN(issueDate.getTime()) || issueDate.getUTCFullYear() < 2000 || issueDate.getTime() > havanaDay().getTime() + DAY_MS) {
    throw new AppError("La fecha de la factura no es válida: no puede ser futura.", 400);
  }

  return {
    settings,
    items,
    data: {
      issueDate,
      orderId: order?.id ?? existing?.orderId ?? null,
      orderCode: order?.code ?? existing?.orderCode ?? null,
      pointId: point?.id ?? null,
      pointName: point?.name ?? null,
      clientName: client.name,
      clientIdNumber: client.idNumber,
      clientEmail: client.email,
      client,
      issuer: issuerSnapshot(vendor, settings, showOwner),
      adjustments,
      totals,
      payment,
      delivery,
    },
  };
}

// Qué firma lleva la factura. `signature.mode`: NONE, SAVED (la guardada), DRAWN (dibujada ahora), KEEP (la que ya tenía).
// `rights`: { owner, useSaved }. Quien no puede usar la firma del dueño no la pone ni la conserva al cambiar la factura.
// `rights.own`: la firma propia de un usuario del equipo ({ signature, name, role }); la registra él en su perfil y es la única que
// puede poner (con su nombre y cargo, que no se pueden cambiar a mano). Así cada firma en una factura es de quien la emitió.
export async function resolveSignature({ settings, signature, existing, rights }) {
  const own = rights.own ?? null;
  const signerName = own ? own.name : clean(signature?.signerName) ?? settings.signerName ?? null;
  const signerRole = own ? own.role : clean(signature?.signerRole) ?? settings.signerRole ?? null;
  const none = { signature: null, signerName, signerRole };
  const mode = signature?.mode ?? "NONE";
  if (mode === "NONE") return none;
  if (mode === "DRAWN") {
    if (!rights.owner) throw new AppError("Solo el dueño de la tienda dibuja la firma en la factura. Registra la tuya una vez en Mi perfil y úsala desde aquí.", 403);
    return { ...none, signature: await signatureFromDataUrl(signature.data) };
  }
  if (mode === "KEEP") {
    // Conserva la firma que ya tenía: la del dueño o la de quien emitió esa factura; nunca la ajena.
    const allowed = rights.owner || rights.staffCanUseOwner || (own && existing?.createdByUserId === rights.userId);
    if (!allowed) throw new AppError("Esta factura la firmó otra persona. Quita la firma o pídele que la modifique.", 403);
    return existing?.signature ? { signature: Buffer.from(existing.signature), signerName: existing.signerName, signerRole: existing.signerRole } : none;
  }
  if (own) return { ...none, signature: Buffer.from(own.signature) };
  if (!rights.useSaved) throw new AppError("Solo el dueño de la tienda puede usar la firma guardada. Registra la tuya en Mi perfil o pídele que emita la factura.", 403);
  if (!settings.signature) throw new AppError("Todavía no hay una firma guardada.", 400);
  return { ...none, signature: Buffer.from(settings.signature) };
}

// ¿Cambió lo que el cliente firmó? Productos, cantidades, precios, cargos o totales. Si cambió, su firma ya no vale.
export function contentChanged(existing, built) {
  const lines = (items) => items.map((i) => [String(i.description).trim(), Number(i.quantity), Number(i.price), i.currency]);
  const totals = (t) => (t ?? []).map((x) => [x.currency, Number(x.total)]).sort((p, q) => String(p[0]).localeCompare(String(q[0])));
  const adjustments = (a) => (a ?? []).map((x) => [x.kind, String(x.label).trim(), x.mode, Number(x.value), x.currency ?? null]);
  return (
    JSON.stringify(lines(existing.items)) !== JSON.stringify(lines(built.items)) ||
    JSON.stringify(totals(existing.totals)) !== JSON.stringify(totals(built.data.totals)) ||
    JSON.stringify(adjustments(existing.adjustments)) !== JSON.stringify(adjustments(built.data.adjustments))
  );
}

// La firma del cliente: la dibuja en el teléfono al emitir y es solo de ESTA factura (no queda guardada para el cliente: la próxima
// vez firma de nuevo). Con la opción activada en los datos de facturación, sin ella no se emite. Si luego se cambian los montos o
// los productos, la firma anterior ya no vale y hay que pedirla otra vez.
export async function resolveClientSignature({ settings, clientSignature, existing = null, changed = false, remote = null, saved = null }) {
  const mode = clientSignature?.mode ?? "NONE";
  // Firma pedida a distancia: la que el cliente ya envió desde su enlace (de este pedido y de estos mismos productos y montos).
  if (mode === "REMOTE" && remote) {
    const { takeForInvoice } = await import("./invoiceSignatureRequests.service.js");
    const taken = await takeForInvoice({ vendorId: remote.vendorId, requestId: clientSignature.requestId, orderId: remote.orderId, fingerprint: remote.fingerprint });
    return { clientSignature: taken.clientSignature, clientSignedAt: taken.clientSignedAt, remoteRequestId: taken.requestId };
  }
  if (mode === "DRAWN") return { clientSignature: await signatureFromDataUrl(clientSignature.data), clientSignedAt: new Date() };
  // La firma que este cliente ya dio a la tienda (autorizó usarla en sus compras relacionadas): se busca por su documento.
  if (mode === "SAVED" && saved) {
    const found = await findForClient(saved.vendorId, saved.clientIdNumber);
    if (!found) throw new AppError("No hay una firma guardada de este cliente. Pídele que firme.", 400, { reason: "CLIENT_SIGNATURE_REQUIRED" });
    return { clientSignature: Buffer.from(found.signature), clientSignedAt: found.signedAt };
  }
  if (mode === "KEEP" && existing?.clientSignature && !changed) return { clientSignature: Buffer.from(existing.clientSignature), clientSignedAt: existing.clientSignedAt };
  if (settings.requireClientSignature) {
    throw new AppError(
      existing?.clientSignature && changed
        ? "Cambiaste productos o montos: el cliente tiene que firmar de nuevo."
        : "Falta la firma del cliente. Pásale el teléfono para que firme antes de emitir la factura.",
      400,
      { reason: "CLIENT_SIGNATURE_REQUIRED" }
    );
  }
  return { clientSignature: null, clientSignedAt: null };
}

// La firma de quien entrega: solo llega por el enlace del correo (nunca se usa la firma del dueño en su lugar). Es opcional. Si la
// factura cambia de productos o montos después de firmada, esa firma ya no vale y se quita.
export async function resolveDelivererSignature({ delivererSignature, existing = null, changed = false, remote = null }) {
  const mode = delivererSignature?.mode ?? "NONE";
  if (mode === "REMOTE" && remote) {
    const { takeForInvoice } = await import("./invoiceSignatureRequests.service.js");
    const taken = await takeForInvoice({ vendorId: remote.vendorId, requestId: delivererSignature.requestId, orderId: remote.orderId, fingerprint: remote.fingerprint, role: "DELIVERER" });
    return { delivererSignature: taken.clientSignature, delivererSignedAt: taken.clientSignedAt, delivererRequestId: taken.requestId };
  }
  // Firmó aquí mismo, en el teléfono de la tienda, al emitir. Es solo de esta factura (no se guarda para otras).
  if (mode === "DRAWN") return { delivererSignature: await signatureFromDataUrl(delivererSignature.data), delivererSignedAt: new Date() };
  if (mode === "KEEP" && existing?.delivererSignature && !changed) return { delivererSignature: Buffer.from(existing.delivererSignature), delivererSignedAt: existing.delivererSignedAt };
  return { delivererSignature: null, delivererSignedAt: null };
}

async function nextNumber(tx, vendorId, issueDate) {
  await tx.vendorInvoiceSettings.upsert({ where: { vendorId }, create: { vendorId }, update: {} });
  for (let attempt = 0; attempt < 50; attempt++) {
    const row = await tx.vendorInvoiceSettings.update({ where: { vendorId }, data: { nextNumber: { increment: 1 } }, select: { nextNumber: true, prefix: true } });
    const number = formatNumber(row.prefix, issueDate, row.nextNumber - 1);
    // Si la tienda cambió el prefijo, puede coincidir con uno anterior: se salta.
    if (!(await tx.invoice.findUnique({ where: { vendorId_number: { vendorId, number } }, select: { id: true } }))) return number;
  }
  throw new AppError("No se pudo asignar un número. Cambia el prefijo en Datos de facturación.", 409);
}

export const formatNumber = (prefix, issueDate, sequence) => `${prefix}-${issueDate.getUTCFullYear()}-${String(sequence).padStart(5, "0")}`;

const assertOrderFree = async (tx, vendorId, orderId, exceptId) => {
  const other = await tx.invoice.findFirst({ where: { vendorId, orderId, deletionRequestedAt: null, ...(exceptId ? { id: { not: exceptId } } : {}) }, select: { id: true, number: true } });
  if (other) throw new AppError(`Este pedido ya tiene la factura ${other.number}. Ábrela para cambiarla.`, 409, { invoiceId: other.id });
};

// Un usuario del equipo (no el dueño) no puede cambiar productos, cantidades, precios ni descuentos de la factura de un pedido: tiene
// que coincidir con el pedido. Si no coincide se bloquea y se reporta al admin. `orderId` es el pedido de la factura.
const sameMoney = (a, b) => Math.abs(Number(a) - Number(b)) < 0.005;
export async function assertMatchesOrder({ vendor, orderId, input, rights }) {
  if (rights.owner || !orderId) return;
  const order = await prisma.order.findFirst({
    where: { id: orderId, vendorId: vendor.id },
    include: { items: { include: { product: { select: { barcode: true } } } }, discountCode: { select: { code: true, currency: true } }, vendor: { select: { currency: true } } },
  });
  if (!order) throw new AppError("Pedido no encontrado.", 404);
  const draft = await draftFromOrder(order);
  const items = input.items ?? [];
  const adjustments = input.adjustments ?? [];
  const itemsOk =
    items.length === draft.items.length &&
    draft.items.every((d, i) => items[i].productId === d.productId && sameMoney(items[i].quantity, d.quantity) && sameMoney(items[i].price, d.price) && items[i].currency === d.currency);
  const adjOk =
    adjustments.length === draft.adjustments.length &&
    draft.adjustments.every((d, i) => adjustments[i].kind === d.kind && adjustments[i].mode === d.mode && sameMoney(adjustments[i].value, d.value) && (adjustments[i].currency ?? null) === (d.currency ?? null));
  if (itemsOk && adjOk) return;
  const { reportStaffViolation } = await import("../lib/staffSecurity.js");
  void reportStaffViolation({ userId: rights.userId, kind: "INVOICE_TAMPER", detail: `pedido ${order.code}`, path: "factura de pedido" });
  throw new AppError("La factura de un pedido debe coincidir con el pedido: no puedes cambiar productos, cantidades, precios ni descuentos. El intento quedó registrado y se avisó al administrador.", 403);
}

// La firma que el cliente dibuja al emitir queda guardada en la tienda: la usarán las garantías de ese pedido y sus facturas y
// garantías futuras. Las de otro modo (a distancia, ya guardada, conservada) ya están guardadas o no son nuevas.
async function keepDrawnClientSignature(tx, { vendor, input, invoice, orderId }) {
  if (input.clientSignature?.mode !== "DRAWN" || !invoice.clientSignature) return;
  await saveClientSignature(tx, {
    vendorId: vendor.id, orderId, invoiceId: invoice.id, clientName: input.client.name, clientIdNumber: input.client.idNumber,
    signature: invoice.clientSignature, signedAt: invoice.clientSignedAt ?? new Date(), source: "INVOICE_DRAWN",
  });
}

export async function createInvoice({ vendor, input, order, point, rights, userId }) {
  await assertMatchesOrder({ vendor, orderId: order?.id, input, rights });
  const built = await buildInvoice({ vendor, input, order, point });
  const sign = await resolveSignature({ settings: built.settings, signature: input.signature, existing: null, rights });
  const { delivererRequestId, ...delivererSign } = await resolveDelivererSignature({
    delivererSignature: input.delivererSignature,
    remote: order ? { vendorId: vendor.id, orderId: order.id, fingerprint: contentFingerprint(input.items, input.adjustments) } : null,
  });
  const { remoteRequestId, ...clientSign } = await resolveClientSignature({
    settings: built.settings, clientSignature: input.clientSignature,
    remote: order ? { vendorId: vendor.id, orderId: order.id, fingerprint: contentFingerprint(input.items, input.adjustments) } : null,
    saved: { vendorId: vendor.id, clientIdNumber: input.client.idNumber },
  });
  // Un pedido ya descontó sus unidades al confirmarse: su factura nunca vuelve a descontar.
  const deduct = !order && !!input.deductStock;
  const extraPoint = point && !point.isMain ? point : null;
  return prisma.$transaction(
    async (tx) => {
      await lockVendor(tx, vendor.id);
      if (order) await assertOrderFree(tx, vendor.id, order.id);
      await assertSerialsFree(tx, vendor.id, built.items);
      const number = await nextNumber(tx, vendor.id, built.data.issueDate);
      const items = [];
      for (const item of built.items) items.push({ ...item, stockTaken: deduct ? await takeStock(tx, vendor.id, extraPoint, item) : 0 });
      const invoice = await tx.invoice.create({
        data: { ...built.data, ...sign, ...clientSign, ...delivererSign, vendorId: vendor.id, number, stockDeducted: deduct, createdByUserId: userId, items: { create: items } },
        include: { items: { orderBy: { position: "asc" } } },
      });
      if (remoteRequestId) await tx.invoiceSignatureRequest.updateMany({ where: { id: remoteRequestId, invoiceId: null }, data: { invoiceId: invoice.id } });
      if (delivererRequestId) await tx.invoiceSignatureRequest.updateMany({ where: { id: delivererRequestId, invoiceId: null }, data: { invoiceId: invoice.id } });
      await keepDrawnClientSignature(tx, { vendor, input, invoice, orderId: order?.id ?? null });
      // "Guardar esta firma": queda para las próximas.
      if (input.signature?.mode === "DRAWN" && input.signature.save && rights.owner) {
        await tx.vendorInvoiceSettings.update({ where: { vendorId: vendor.id }, data: { signature: sign.signature, signatureUpdatedAt: new Date(), signerName: sign.signerName, signerRole: sign.signerRole } });
      }
      return invoice;
    },
    { timeout: 30000 }
  );
}

const snapshotOf = (invoice) => ({
  issueDate: invoice.issueDate,
  client: invoice.client,
  items: invoice.items.map(({ id: _id, invoiceId: _i, stockTaken: _s, ...item }) => ({ ...item, quantity: Number(item.quantity), price: Number(item.price) })),
  adjustments: invoice.adjustments,
  totals: invoice.totals,
  payment: invoice.payment,
  delivery: invoice.delivery,
  signerName: invoice.signerName,
  signed: !!invoice.signature,
});

export async function updateInvoice({ vendor, invoiceId, input, point, rights, actorName }) {
  const existing = await prisma.invoice.findFirst({ where: { id: invoiceId, vendorId: vendor.id }, include: { items: { orderBy: { position: "asc" } } } });
  if (!existing) throw new AppError("Factura no encontrada.", 404);
  if (existing.deletionRequestedAt) throw new AppError("Esta factura está suspendida. Restáurala para poder cambiarla.", 409);
  // Cambiada por otra persona mientras se editaba: no se pisa.
  if (input.version !== undefined && input.version !== existing.version) throw new AppError("Alguien cambió esta factura mientras la editabas. Ábrela de nuevo.", 409);
  const keepPoint = existing.pointId ? { id: existing.pointId, name: existing.pointName } : null;
  const order = existing.orderId ? { id: existing.orderId, code: existing.orderCode } : null;
  await assertMatchesOrder({ vendor, orderId: existing.orderId, input, rights });
  // El punto solo se puede cambiar en una factura sin pedido.
  const usedPoint = order ? keepPoint : point ?? keepPoint;
  const built = await buildInvoice({ vendor, input, order, point: usedPoint, existing });
  const sign = await resolveSignature({ settings: built.settings, signature: input.signature, existing, rights });
  const { delivererRequestId, ...delivererSign } = await resolveDelivererSignature({
    delivererSignature: input.delivererSignature, existing, changed: contentChanged(existing, built),
    remote: existing.orderId ? { vendorId: vendor.id, orderId: existing.orderId, fingerprint: contentFingerprint(input.items, input.adjustments) } : null,
  });
  const { remoteRequestId, ...clientSign } = await resolveClientSignature({
    settings: built.settings, clientSignature: input.clientSignature, existing, changed: contentChanged(existing, built),
    remote: existing.orderId ? { vendorId: vendor.id, orderId: existing.orderId, fingerprint: contentFingerprint(input.items, input.adjustments) } : null,
    saved: { vendorId: vendor.id, clientIdNumber: input.client.idNumber },
  });
  const deduct = !order && !!input.deductStock;
  const extraPoint = usedPoint && !usedPoint.isMain ? await prisma.salePoint.findFirst({ where: { id: usedPoint.id, vendorId: vendor.id, isMain: false }, select: { id: true, name: true } }) : null;

  return prisma.$transaction(
    async (tx) => {
      await lockVendor(tx, vendor.id);
      const claimed = await tx.invoice.updateMany({ where: { id: existing.id, version: existing.version, deletionRequestedAt: null }, data: { version: { increment: 1 } } });
      if (!claimed.count) throw new AppError("Alguien cambió esta factura mientras la editabas. Ábrela de nuevo.", 409);
      await assertSerialsFree(tx, vendor.id, built.items, existing.id);
      await returnStock(tx, existing, existing.items);
      await tx.invoiceRevision.create({ data: { invoiceId: existing.id, version: existing.version, actorName, snapshot: snapshotOf(existing) } });
      await tx.invoiceItem.deleteMany({ where: { invoiceId: existing.id } });
      const items = [];
      for (const item of built.items) items.push({ ...item, stockTaken: deduct ? await takeStock(tx, vendor.id, extraPoint, item) : 0 });
      const invoice = await tx.invoice.update({
        where: { id: existing.id },
        data: { ...built.data, ...sign, ...clientSign, ...delivererSign, stockDeducted: deduct, items: { create: items } },
        include: { items: { orderBy: { position: "asc" } } },
      });
      if (remoteRequestId) await tx.invoiceSignatureRequest.updateMany({ where: { id: remoteRequestId, invoiceId: null }, data: { invoiceId: invoice.id } });
      if (delivererRequestId) await tx.invoiceSignatureRequest.updateMany({ where: { id: delivererRequestId, invoiceId: null }, data: { invoiceId: invoice.id } });
      await keepDrawnClientSignature(tx, { vendor, input, invoice, orderId: existing.orderId });
      if (input.signature?.mode === "DRAWN" && input.signature.save && rights.owner) {
        await tx.vendorInvoiceSettings.upsert({ where: { vendorId: vendor.id }, create: { vendorId: vendor.id, signature: sign.signature, signatureUpdatedAt: new Date(), signerName: sign.signerName, signerRole: sign.signerRole }, update: { signature: sign.signature, signatureUpdatedAt: new Date(), signerName: sign.signerName, signerRole: sign.signerRole } });
      }
      return invoice;
    },
    { timeout: 30000 }
  );
}

// Pide eliminar: queda suspendida (no se edita ni se envía, su enlace deja de abrir) y lo descontado vuelve al inventario.
export async function requestDeletion(vendorId, invoiceId) {
  return prisma.$transaction(async (tx) => {
    await lockVendor(tx, vendorId);
    const claimed = await tx.invoice.updateMany({ where: { id: invoiceId, vendorId, deletionRequestedAt: null }, data: { deletionRequestedAt: new Date() } });
    if (!claimed.count) throw new AppError("Esa factura no existe o ya está pendiente de eliminarse.", 409);
    const invoice = await tx.invoice.findUnique({ where: { id: invoiceId }, include: { items: true } });
    await returnStock(tx, invoice, invoice.items);
    await tx.invoiceItem.updateMany({ where: { invoiceId }, data: { stockTaken: 0 } });
    return invoice;
  });
}

export async function restoreInvoice(vendorId, invoiceId) {
  return prisma.$transaction(async (tx) => {
    await lockVendor(tx, vendorId);
    const invoice = await tx.invoice.findFirst({ where: { id: invoiceId, vendorId }, include: { items: { orderBy: { position: "asc" } } } });
    if (!invoice?.deletionRequestedAt || purgeDate(invoice) <= new Date()) throw new AppError("Esa factura ya no se puede restaurar.", 409);
    if (invoice.orderId) await assertOrderFree(tx, vendorId, invoice.orderId, invoice.id);
    await assertSerialsFree(tx, vendorId, invoice.items, invoice.id);
    if (invoice.stockDeducted) {
      const point = await extraPointOf(tx, invoice.pointId);
      for (const item of invoice.items) {
        const taken = await takeStock(tx, vendorId, point, { ...item, quantity: Number(item.quantity) });
        await tx.invoiceItem.update({ where: { id: item.id }, data: { stockTaken: taken } });
      }
    }
    return tx.invoice.update({ where: { id: invoice.id }, data: { deletionRequestedAt: null }, include: { items: { orderBy: { position: "asc" } } } });
  });
}

// Borrado definitivo de las que cumplieron el plazo. Las líneas y los cambios guardados se van con ellas.
export async function purgeDueInvoices(now = new Date(), { onlyIds = null } = {}) {
  const due = { deletionRequestedAt: { lte: new Date(now.getTime() - PURGE_DAYS * DAY_MS) }, ...(onlyIds ? { id: { in: onlyIds } } : {}) };
  const result = await prisma.invoice.deleteMany({ where: due });
  return result.count;
}

// Enlace privado de la factura para mandarlo por WhatsApp: imposible de adivinar y deja de abrir si se suspende.
export async function shareTokenFor(invoice) {
  if (invoice.shareToken) return invoice.shareToken;
  const token = crypto.randomBytes(24).toString("base64url");
  await prisma.invoice.updateMany({ where: { id: invoice.id, shareToken: null }, data: { shareToken: token } });
  return (await prisma.invoice.findUnique({ where: { id: invoice.id }, select: { shareToken: true } })).shareToken;
}

export const publicInvoiceUrl = (token) => `${env.backendUrl.replace(/\/+$/, "")}/factura/${token}`;

// "factura_Nombre de la tienda.pdf", sin los caracteres que un nombre de archivo no admite.
export function invoiceFileName(storeName, number = null) {
  const safe = String(storeName ?? "tienda").replace(/[\\/:*?"<>|\x00-\x1f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 80) || "tienda";
  return `factura_${safe}${number ? `_${number}` : ""}.pdf`;
}
