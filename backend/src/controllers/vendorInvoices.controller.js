// Facturas de la tienda (panel). Quién puede qué:
//  - dueño: todo, incluidos los datos de facturación y la firma;
//  - personal con la sección "Facturas": las facturas (según su permiso de ver o modificar);
//  - personal solo con "Pedidos": las facturas de pedidos, nada suelto;
//  - personal asignado a un punto de venta: solo las de su punto.
import { z } from "zod";
import { prisma } from "../lib/prisma.js";
import { AppError } from "../utils/AppError.js";
import * as signatures from "../services/invoiceSignatureRequests.service.js";
import { resolveMyVendor } from "../utils/resolveVendor.js";
import { staffSectionLevel } from "../middleware/requireVendorAccess.js";
import { ownOrdersAgentId, staffPointOfRequest } from "../lib/staffPoint.js";
import { registerPoint, registerPoints } from "../lib/posPoint.js";
import { allCodes } from "../lib/catalog.js";
import { assertPlanAllowsWithUpsell } from "../lib/planUpsell.js";
import { storeEmailsAllowed, sendDocumentEmail } from "../lib/email.js";
import { vendorInvoiceEmail } from "../templates/documentEmail.js";
import { recordOrderEvent } from "../lib/orderEvents.js";
import { logActivity, actorRoleForVendorAction } from "../lib/activityLog.js";
import { generateInvoiceDocument } from "../lib/invoicePdf.js";
import * as service from "../services/invoices.service.js";
import { deleteSaved, findForClient, listSaved, present as presentSignature, dataUrlOf } from "../lib/clientSignatures.js";

const text = (max) => z.string().trim().max(max).nullish();
const STAFF_ROLE_LABEL = { SALES_AGENT: "Agente de ventas", WAITER: "Mesero" };
const required = (max, message) => z.string({ required_error: message }).trim().min(1, message).max(max);

const itemSchema = z.object({
  productId: z.string().max(40).nullish(),
  code: text(60),
  description: required(600, "Cada línea necesita su descripción."),
  unit: text(12),
  quantity: z.coerce.number().positive("La cantidad debe ser mayor que cero.").max(1_000_000),
  price: z.coerce.number().min(0, "El precio no puede ser negativo.").max(9_999_999_999),
  currency: z.string().regex(/^[A-Z]{3,10}$/, "Elige la moneda."),
  size: text(100),
  serials: z.array(z.string().trim().max(80)).max(2000).default([]),
});

const adjustmentSchema = z
  .object({
    kind: z.enum(["DISCOUNT", "CHARGE"]),
    label: required(80, "Cada cargo o descuento necesita un nombre."),
    mode: z.enum(["FIXED", "PERCENT"]),
    value: z.coerce.number().positive("El valor de un cargo o descuento debe ser mayor que cero.").max(9_999_999_999),
    currency: z.string().regex(/^[A-Z]{3,10}$/).nullish(),
  })
  .refine((a) => a.mode !== "FIXED" || a.currency, { message: "Elige la moneda del cargo o descuento." })
  .refine((a) => a.mode !== "PERCENT" || a.value <= (a.kind === "DISCOUNT" ? 100 : 1000), { message: "El porcentaje es demasiado alto." });

const invoiceSchema = z.object({
  orderId: z.string().max(40).nullish(),
  pointId: z.string().max(40).nullish(),
  issueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Fecha no válida.").nullish(),
  version: z.number().int().positive().optional(),
  client: z.object({
    name: required(120, "Falta el nombre o razón social del cliente."),
    idNumber: required(40, "Falta la identificación del cliente (carné, pasaporte o NIT)."),
    kind: text(80),
    address: text(300),
    phone: text(30),
    email: z.union([z.string().trim().email("El correo del cliente no es válido.").max(254), z.literal("")]).nullish(),
    contractNumber: text(60),
  }),
  items: z.array(itemSchema).min(1, "La factura necesita al menos un producto.").max(200, "Una factura puede tener hasta 200 líneas."),
  adjustments: z.array(adjustmentSchema).max(20, "Hasta 20 cargos o descuentos.").default([]),
  payment: z.object({ method: text(80), terms: text(600), bankDetails: text(1000), notes: text(1000) }).default({}),
  delivery: z.object({ deliveredByName: text(100), deliveredById: text(40), deliveredByPhone: text(30), deliveredByRole: text(60), receivedByName: text(100), receivedById: text(40), receivedByPhone: text(30), receivedByRole: text(60) }).default({}),
  signature: z.object({ mode: z.enum(["NONE", "SAVED", "DRAWN", "KEEP"]), data: z.string().max(500_000).optional(), save: z.boolean().optional(), signerName: text(100), signerRole: text(60) }).default({ mode: "NONE" }),
  // Firma del cliente en el teléfono (solo de esta factura). KEEP: la que ya tenía, si no cambió nada.
  clientSignature: z.object({ mode: z.enum(["NONE", "DRAWN", "KEEP", "REMOTE", "SAVED"]), data: z.string().max(500_000).optional(), requestId: z.string().max(40).optional() }).default({ mode: "NONE" }),
  deductStock: z.boolean().default(false),
  // Firma de quien entrega (pedida por correo): REMOTE la usa, KEEP conserva la que ya tenía la factura.
  delivererSignature: z.object({ mode: z.enum(["NONE", "KEEP", "REMOTE", "DRAWN"]), requestId: z.string().max(40).optional(), data: z.string().max(500_000).optional() }).default({ mode: "NONE" }),
  // Datos personales del responsable en esta factura (si no viene, lo que decide la tienda).
  showOwnerData: z.boolean().optional(),
});

const settingsSchema = z.object({
  legalName: text(160),
  taxId: text(40),
  companyCode: text(60),
  license: text(60),
  contractNumber: text(60),
  entityType: text(60),
  showOwnerData: z.boolean().optional(),
  bankDetails: text(1000),
  paymentTerms: text(600),
  notes: text(1000),
  prefix: z.string().trim().regex(/^[A-Za-z0-9-]{1,8}$/, "El prefijo admite hasta 8 letras o números.").optional(),
  nextNumber: z.coerce.number().int().min(1).max(999_999_999).optional(),
  signerName: text(100),
  signerRole: text(60),
  staffCanUseSignature: z.boolean().optional(),
  requireClientSignature: z.boolean().optional(),
});

// Qué puede hacer quien hace la petición.
async function context(req) {
  const vendor = await resolveMyVendor(req.user.id);
  const owner = req.user.role !== "VENDOR_STAFF";
  const staff = req.vendorStaff ?? null;
  const sections = staff?.allowedSections ?? [];
  const manage = (s) => sections.includes(s) && staffSectionLevel(staff, s) === "manage";
  const point = await staffPointOfRequest(req);
  const ownAgentId = await ownOrdersAgentId(req.user);
  const settings = await service.getSettingsRow(vendor.id);
  const ordersOnly = !owner && !sections.includes("facturas");
  // Un usuario del equipo con su propia firma registrada: firma las facturas con ella y con su nombre y cargo.
  const me = staff ? await prisma.user.findUnique({ where: { id: req.user.id }, select: { fullName: true } }) : null;
  const own = staff?.signature ? { signature: Buffer.from(staff.signature), name: me?.fullName ?? "Usuario del equipo", role: STAFF_ROLE_LABEL[staff.staffType] ?? "Usuario del equipo" } : null;
  return {
    vendor,
    owner,
    point,
    settings,
    ordersOnly,
    // Facturas sueltas (sin pedido) y facturas de pedido.
    canManual: !ownAgentId && (owner || manage("facturas")),
    canOrder: owner || manage("facturas") || manage("pedidos"),
    own,
    ownAgentId,
    rights: { owner, userId: req.user.id, own, staffCanUseOwner: !!settings.staffCanUseSignature, useSaved: owner || !!settings.staffCanUseSignature || !!own },
    // Filtro de lo que puede ver.
    where: {
      vendorId: vendor.id,
      ...(ordersOnly || ownAgentId ? { orderId: { not: null } } : {}),
      ...(ownAgentId ? { order: { agentId: ownAgentId } } : {}),
      ...(point ? (point.isMain ? { OR: [{ pointId: null }, { pointId: point.id }] } : { pointId: point.id }) : {}),
    },
  };
}

const assertCan = (ctx, orderId) => {
  if (orderId ? !ctx.canOrder : !ctx.canManual) {
    throw new AppError(orderId ? "Tienes acceso de solo lectura: no puedes crear ni cambiar facturas." : "Para facturar sin pedido necesitas permiso de modificar en Facturas.", 403);
  }
};

async function findInvoice(ctx, id) {
  const invoice = await prisma.invoice.findFirst({
    where: { AND: [ctx.where, { id }] },
    include: { items: { orderBy: { position: "asc" } }, revisions: { orderBy: { createdAt: "desc" }, take: 30, select: { version: true, actorName: true, createdAt: true, snapshot: true } }, order: { select: { status: true } } },
  });
  if (!invoice) throw new AppError("Factura no encontrada.", 404);
  return invoice;
}

async function assertCurrencies(data) {
  const codes = new Set(await allCodes("CURRENCY"));
  const used = [...data.items.map((i) => i.currency), ...data.adjustments.map((a) => a.currency).filter(Boolean)];
  if (used.some((c) => !codes.has(c))) throw new AppError("Esa moneda no está disponible.", 400);
}

// El punto de venta de una factura sin pedido: el del empleado asignado o el elegido.
async function pointFor(ctx, wanted) {
  if (ctx.point) {
    if (!ctx.point.usable) throw new AppError(`Tu punto de venta, ${ctx.point.name}, está en pausa. Avisa al dueño de la tienda.`, 409);
    return { id: ctx.point.id, name: ctx.point.name, isMain: ctx.point.isMain };
  }
  const { current } = await registerPoint(ctx.vendor.id, wanted);
  return current;
}

const row = (i) => ({
  id: i.id,
  number: i.number,
  issueDate: i.issueDate,
  clientName: i.clientName,
  clientIdNumber: i.clientIdNumber,
  clientEmail: i.clientEmail,
  clientPhone: i.client?.phone ?? null,
  totals: i.totals.map((t) => ({ currency: t.currency, total: t.total })),
  orderId: i.orderId,
  orderCode: i.orderCode,
  orderCancelled: i.order?.status === "CANCELLED",
  pointName: i.pointName,
  version: i.version,
  signed: !!i.signature,
  clientSigned: !!i.clientSignature,
  delivererSigned: !!i.delivererSignature,
  delivererSignedAt: i.delivererSignedAt,
  clientSignedAt: i.clientSignedAt,
  lastSentAt: i.lastSentAt,
  lastSentTo: i.lastSentTo,
  lastSharedAt: i.lastSharedAt,
  deletionRequestedAt: i.deletionRequestedAt,
  purgeAt: service.purgeDate(i),
});

const detail = (ctx, i) => ({
  ...row(i),
  client: i.client,
  items: i.items.map((x) => ({ productId: x.productId, code: x.code, description: x.description, unit: x.unit, quantity: Number(x.quantity), price: Number(x.price), currency: x.currency, size: x.size, serials: x.serials })),
  adjustments: i.adjustments,
  fullTotals: i.totals,
  payment: i.payment,
  delivery: i.delivery,
  pointId: i.pointId,
  stockDeducted: i.stockDeducted,
  signerName: i.signerName,
  signerRole: i.signerRole,
  showOwnerData: i.issuer?.showOwner ?? null,
  signature: ctx.rights.useSaved ? service.signatureDataUrl(i.signature) : null,
  history: (i.revisions ?? []).map((r) => ({ version: r.version, actorName: r.actorName, createdAt: r.createdAt, totals: (r.snapshot?.totals ?? []).map((t) => ({ currency: t.currency, total: t.total })) })),
});

const actorName = async (req) => (await prisma.user.findUnique({ where: { id: req.user.id }, select: { fullName: true, email: true } }))?.fullName ?? req.user.email ?? "Equipo de la tienda";

function log(req, ctx, action, invoice, description) {
  logActivity({ actorId: req.user.id, actorRole: actorRoleForVendorAction(req), vendorId: ctx.vendor.id, action, description: `${description} ${invoice.number}`, meta: { invoiceId: invoice.id, number: invoice.number } });
}

// Lo que se dibuja de una factura guardada: las de pedido llevan además su registro de movimientos.
async function pdfOf(invoice, options = {}) {
  const events = invoice.orderId ? await prisma.orderEvent.findMany({ where: { orderId: invoice.orderId }, orderBy: { createdAt: "asc" } }) : null;
  return generateInvoiceDocument(invoice, { events, ...options });
}

function sendPdf(res, buffer, filename, disposition = "attachment") {
  const ascii = filename.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^\x20-\x7e]/g, "_").replace(/["\\]/g, "_");
  res.set({
    "Content-Type": "application/pdf",
    "Content-Disposition": `${disposition}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(filename)}`,
    "Cache-Control": "private, no-store",
  });
  res.send(buffer);
}

// ---------------------------------------------------------------- rutas
export async function getSettings(req, res) {
  const ctx = await context(req);
  const { signature, vendorId: _v, ...settings } = ctx.settings;
  const [points, emailAllowed] = await Promise.all([registerPoints(ctx.vendor.id), storeEmailsAllowed(ctx.vendor.id)]);
  // Quién puede entregar: el dueño y las personas activas del equipo (su correo sirve para pedirles la firma). Solo lo ve quien
  // maneja facturas: es la lista de correos del equipo.
  let team = [];
  if (ctx.owner || ctx.canManual || ctx.canOrder) {
    const [boss, staff] = await Promise.all([
      prisma.user.findUnique({ where: { id: ctx.vendor.userId }, select: { fullName: true, email: true } }),
      prisma.vendorStaff.findMany({ where: { vendorId: ctx.vendor.id, isActive: true }, select: { staffType: true, user: { select: { fullName: true, email: true } } }, orderBy: { createdAt: "asc" } }),
    ]);
    team = [
      ...(boss?.email ? [{ name: boss.fullName || ctx.vendor.companyName, email: boss.email, role: "Dueño" }] : []),
      ...staff.filter((s) => s.user?.email).map((s) => ({ name: s.user.fullName, email: s.user.email, role: STAFF_ROLE_LABEL[s.staffType] ?? "Equipo" })),
    ];
  }
  res.json({
    team,
    settings,
    store: { companyName: ctx.vendor.companyName, address: ctx.vendor.companyAddress, taxId: ctx.vendor.companyTaxId, phone: ctx.vendor.whatsapp, email: ctx.vendor.email, currency: ctx.vendor.currency },
    // Quien tiene su propia firma ve esa; el resto, la del dueño si puede usarla.
    hasSignature: ctx.own ? true : !!signature,
    signature: ctx.own ? service.signatureDataUrl(ctx.own.signature) : ctx.rights.useSaved ? service.signatureDataUrl(signature) : null,
    signer: ctx.own ? { name: ctx.own.name, role: ctx.own.role } : null,
    permissions: { owner: ctx.owner, manual: ctx.canManual, order: ctx.canOrder, useSignature: ctx.rights.useSaved, ownSignature: !!ctx.own, requireClientSignature: !!ctx.settings.requireClientSignature },
    emailAllowed,
    points: ctx.point ? [] : points,
    staffPoint: ctx.point ? { id: ctx.point.id, name: ctx.point.name } : null,
    purgeDays: service.PURGE_DAYS,
  });
}

export async function updateSettings(req, res) {
  const ctx = await context(req);
  if (!ctx.owner) throw new AppError("Solo el dueño de la tienda cambia los datos de facturación.", 403);
  await service.saveSettings(ctx.vendor.id, settingsSchema.parse(req.body));
  await getSettings(req, res);
}

export async function saveSignature(req, res) {
  const ctx = await context(req);
  if (!ctx.owner) throw new AppError("Solo el dueño de la tienda guarda su firma.", 403);
  const { data } = z.object({ data: z.string().max(500_000) }).parse(req.body);
  await service.saveSignature(ctx.vendor.id, data);
  logActivity({ actorId: req.user.id, actorRole: actorRoleForVendorAction(req), vendorId: ctx.vendor.id, action: "invoice_signature_saved", description: "Guardó la firma digital de las facturas" });
  await getSettings(req, res);
}

export async function deleteSignature(req, res) {
  const ctx = await context(req);
  if (!ctx.owner) throw new AppError("Solo el dueño de la tienda borra su firma.", 403);
  await service.removeSignature(ctx.vendor.id);
  logActivity({ actorId: req.user.id, actorRole: actorRoleForVendorAction(req), vendorId: ctx.vendor.id, action: "invoice_signature_removed", description: "Borró la firma digital de las facturas" });
  await getSettings(req, res);
}

export async function searchProducts(req, res) {
  const ctx = await context(req);
  assertCan(ctx, null);
  res.json(await service.searchProducts(ctx.vendor.id, { q: req.query.q, pointId: ctx.point?.id ?? req.query.punto }));
}

export async function searchClients(req, res) {
  const ctx = await context(req);
  res.json({ clients: await service.pastClients(ctx.where, req.query.q) });
}

const PAGE = 20;
export async function listInvoices(req, res) {
  const ctx = await context(req);
  const status = req.query.status === "suspended" ? "suspended" : "active";
  const page = Math.max(1, Math.min(500, Number.parseInt(req.query.page, 10) || 1));
  const q = String(req.query.q ?? "").trim().slice(0, 80);
  const where = {
    AND: [
      ctx.where,
      { deletionRequestedAt: status === "suspended" ? { not: null } : null },
      q ? { OR: ["number", "clientName", "clientIdNumber", "orderCode"].map((f) => ({ [f]: { contains: q, mode: "insensitive" } })) } : {},
    ],
  };
  const [invoices, total, suspended] = await Promise.all([
    prisma.invoice.findMany({ where, orderBy: [{ createdAt: "desc" }], skip: (page - 1) * PAGE, take: PAGE, include: { order: { select: { status: true } } } }),
    prisma.invoice.count({ where }),
    prisma.invoice.count({ where: { AND: [ctx.where, { deletionRequestedAt: { not: null } }] } }),
  ]);
  res.json({ invoices: invoices.map(row), total, page, pageSize: PAGE, hasMore: page * PAGE < total, suspended });
}

export async function getInvoice(req, res) {
  const ctx = await context(req);
  res.json({ invoice: detail(ctx, await findInvoice(ctx, req.params.id)) });
}

// Para el botón "Factura" de un pedido: la que ya tiene o el borrador para emitirla.
export async function getOrderInvoice(req, res) {
  const ctx = await context(req);
  const existing = await prisma.invoice.findFirst({ where: { AND: [ctx.where, { orderId: req.params.orderId, deletionRequestedAt: null }] }, select: { id: true } });
  if (existing) return res.json({ invoice: detail(ctx, await findInvoice(ctx, existing.id)), draft: null });
  const order = await service.loadOrder(ctx.vendor.id, req.params.orderId, ctx.point, ctx.ownAgentId);
  assertCan(ctx, order.id);
  res.json({ invoice: null, draft: await service.draftFromOrder(order) });
}

// Vista previa en PDF de lo que se va a emitir o a cambiar. No guarda nada ni toca números ni inventario.
export async function previewInvoice(req, res) {
  const ctx = await context(req);
  const { invoiceId, ...body } = req.body ?? {};
  const data = invoiceSchema.parse(body);
  await assertCurrencies(data);
  const existing = invoiceId ? await findInvoice(ctx, String(invoiceId)) : null;
  const orderId = existing ? existing.orderId : data.orderId;
  assertCan(ctx, orderId);
  const order = !existing && orderId ? await service.loadOrder(ctx.vendor.id, orderId, ctx.point, ctx.ownAgentId) : existing?.orderId ? { id: existing.orderId, code: existing.orderCode } : null;
  const point = order
    ? existing
      ? existing.pointId ? { id: existing.pointId, name: existing.pointName } : null
      : order.pointId ? { id: order.pointId, name: order.pointName } : null
    : await pointFor(ctx, data.pointId ?? existing?.pointId);
  const built = await service.buildInvoice({ vendor: ctx.vendor, input: data, order, point, existing });
  const sign = await service.resolveSignature({ settings: built.settings, signature: data.signature, existing, rights: ctx.rights });
  const draft = {
    ...built.data,
    ...sign,
    items: built.items,
    id: existing?.id ?? null,
    number: existing?.number ?? service.formatNumber(built.settings.prefix ?? "F", built.data.issueDate, built.settings.nextNumber ?? 1),
    version: existing ? existing.version + 1 : 1,
    updatedAt: new Date(),
  };
  sendPdf(res, await generateInvoiceDocument(draft, { preview: true }), service.invoiceFileName(ctx.vendor.companyName, "vista-previa"), "inline");
}

export async function createInvoice(req, res) {
  const ctx = await context(req);
  const data = invoiceSchema.parse(req.body);
  await assertCurrencies(data);
  // Toda factura nace de un pedido: sin número de pedido no se emite.
  if (!data.orderId) throw new AppError("Toda factura necesita un pedido confirmado. Emítela desde el botón Factura del pedido.", 400);
  assertCan(ctx, data.orderId);
  const order = await service.loadOrder(ctx.vendor.id, data.orderId, ctx.point, ctx.ownAgentId);
  const point = order ? (order.pointId ? { id: order.pointId, name: order.pointName } : null) : await pointFor(ctx, data.pointId);
  const invoice = await service.createInvoice({ vendor: ctx.vendor, input: data, order, point, rights: ctx.rights, userId: req.user.id });
  log(req, ctx, "invoice_generated", invoice, "Emitió la factura");
  res.status(201).json({ invoice: detail(ctx, invoice) });
}

export async function updateInvoice(req, res) {
  const ctx = await context(req);
  const data = invoiceSchema.parse(req.body);
  await assertCurrencies(data);
  const existing = await findInvoice(ctx, req.params.id);
  assertCan(ctx, existing.orderId);
  const point = existing.orderId ? null : await pointFor(ctx, data.pointId ?? existing.pointId);
  const invoice = await service.updateInvoice({ vendor: ctx.vendor, invoiceId: existing.id, input: data, point, rights: ctx.rights, actorName: await actorName(req) });
  log(req, ctx, "invoice_updated", invoice, "Modificó la factura");
  res.json({ invoice: detail(ctx, await findInvoice(ctx, invoice.id)) });
}

export async function deleteInvoice(req, res) {
  const ctx = await context(req);
  const existing = await findInvoice(ctx, req.params.id);
  assertCan(ctx, existing.orderId);
  await service.requestDeletion(ctx.vendor.id, existing.id);
  log(req, ctx, "invoice_deletion_requested", existing, "Pidió eliminar la factura");
  res.json({ invoice: detail(ctx, await findInvoice(ctx, existing.id)) });
}

export async function restoreInvoice(req, res) {
  const ctx = await context(req);
  const existing = await findInvoice(ctx, req.params.id);
  assertCan(ctx, existing.orderId);
  await service.restoreInvoice(ctx.vendor.id, existing.id);
  log(req, ctx, "invoice_restored", existing, "Restauró la factura");
  res.json({ invoice: detail(ctx, await findInvoice(ctx, existing.id)) });
}

export async function downloadInvoice(req, res) {
  const ctx = await context(req);
  const invoice = await findInvoice(ctx, req.params.id);
  const buffer = await pdfOf(invoice);
  if (invoice.orderId && req.query.ver !== "1") await recordOrderEvent(invoice.orderId, "INVOICE_DOWNLOADED", invoice.number);
  sendPdf(res, buffer, service.invoiceFileName(ctx.vendor.companyName, invoice.number), req.query.ver === "1" ? "inline" : "attachment");
}

export async function emailInvoice(req, res) {
  const ctx = await context(req);
  const { to, cc } = z
    .object({
      to: z.string().trim().email("Ingresa un correo válido.").max(254),
      // Copias para que otras personas la tengan también (el cliente y alguien más, por ejemplo).
      cc: z.array(z.string().trim().email("Uno de los correos de copia no es válido.").max(254)).max(3, "Hasta 3 correos de copia.").default([]),
    })
    .parse(req.body);
  const recipients = [...new Set([to, ...cc].map((e) => e.toLowerCase()))];
  const invoice = await findInvoice(ctx, req.params.id);
  assertCan(ctx, invoice.orderId);
  if (invoice.deletionRequestedAt) throw new AppError("Esta factura está suspendida: no se puede enviar.", 409);
  await assertPlanAllowsWithUpsell(ctx.vendor, "allowCustomerEmails", { lead: "Enviar la factura por correo no está en tu plan.", action: "Mientras tanto, envíala por WhatsApp o descárgala.", fallback: "Envíala por WhatsApp o descárgala." });
  const { subject, html } = await vendorInvoiceEmail({ vendor: ctx.vendor, invoice });
  const pdfBuffer = await pdfOf(invoice);
  const sent = [];
  const failed = [];
  for (const address of recipients) {
    const result = await sendDocumentEmail({
      to: address,
      vendorId: ctx.vendor.id,
      orderId: invoice.orderId,
      vendorName: ctx.vendor.companyName,
      subject,
      html,
      // El nombre que pidió la plataforma: factura_nombre de la tienda.pdf
      filename: service.invoiceFileName(ctx.vendor.companyName),
      pdfBuffer,
    });
    (result.ok ? sent : failed).push(result.ok ? address : `${address} (${result.error})`);
  }
  if (!sent.length) throw new AppError(`No se pudo enviar el correo: ${failed.join("; ")}`, 502);
  const sentTo = sent.join(", ");
  await prisma.invoice.update({ where: { id: invoice.id }, data: { lastSentAt: new Date(), lastSentTo: sentTo.slice(0, 250) } });
  if (invoice.orderId) await recordOrderEvent(invoice.orderId, "INVOICE_SENT", sentTo);
  log(req, ctx, "invoice_sent", invoice, `Envió a ${sentTo} la factura`);
  res.status(201).json({ invoice: detail(ctx, await findInvoice(ctx, invoice.id)), sent, failed });
}

// Enlace privado para WhatsApp. Lo manda la tienda desde su propio WhatsApp.
export async function shareInvoice(req, res) {
  const ctx = await context(req);
  const invoice = await findInvoice(ctx, req.params.id);
  assertCan(ctx, invoice.orderId);
  if (invoice.deletionRequestedAt) throw new AppError("Esta factura está suspendida: no se puede enviar.", 409);
  const url = service.publicInvoiceUrl(await service.shareTokenFor(invoice));
  await prisma.invoice.update({ where: { id: invoice.id }, data: { lastSharedAt: new Date() } });
  res.json({ url });
}

// Pública (sin sesión): quien tiene el enlace ve esa factura. Suspendida o borrada, no abre.
export async function publicInvoice(req, res) {
  const token = String(req.params.token ?? "");
  const invoice = /^[A-Za-z0-9_-]{32}$/.test(token)
    ? await prisma.invoice.findUnique({ where: { shareToken: token }, include: { items: { orderBy: { position: "asc" } }, vendor: { select: { companyName: true, deletedAt: true, isBlocked: true } } } })
    : null;
  res.set("X-Robots-Tag", "noindex, nofollow");
  if (!invoice || invoice.deletionRequestedAt || invoice.vendor.deletedAt || invoice.vendor.isBlocked) {
    return res.status(404).type("text/plain; charset=utf-8").send("Esta factura no está disponible. Pídele a la tienda un enlace nuevo.");
  }
  sendPdf(res, await pdfOf(invoice), service.invoiceFileName(invoice.vendor.companyName, invoice.number), "inline");
}

// --- Firma del cliente a distancia ---------------------------------------------------------------------------------------
// La tienda manda un enlace al correo del cliente (el suyo, u otro) para que firme sin estar presente. La firma recibida entra a
// la factura de ese pedido al emitirla, siempre que los productos y montos sean los mismos que el cliente vio.
const signatureRequestSchema = invoiceSchema
  .pick({ client: true, items: true, adjustments: true })
  .extend({
    orderId: z.string().min(1).max(40),
    email: z.string().trim().email("Escribe un correo válido.").max(254),
    // Quién va a firmar: quien recibe (por defecto) o quien entrega la mercancía.
    role: z.enum(["CLIENT", "DELIVERER"]).default("CLIENT"),
    signerName: z.string().trim().max(100).nullish(),
  });

// ¿Este cliente ya firmó en la tienda? Si sí, se puede usar su firma guardada en vez de pedírsela otra vez.
export async function getClientSignature(req, res) {
  const ctx = await context(req);
  const idNumber = z.string().trim().min(3).max(40).parse(req.query.idNumber);
  res.json({ signature: presentSignature(await findForClient(ctx.vendor.id, idNumber)) });
}

// Firmas de clientes guardadas en la tienda: solo el dueño las ve y las borra.
export async function listClientSignatures(req, res) {
  const ctx = await context(req);
  if (!ctx.owner) throw new AppError("Solo el dueño de la tienda ve las firmas guardadas de sus clientes.", 403);
  const rows = await listSaved(ctx.vendor.id);
  res.json({ signatures: rows.map((r) => ({ name: r.clientName, idNumber: r.clientIdNumber, signedAt: r.signedAt, count: r.count, image: dataUrlOf(r.signature) })) });
}

// El cliente pide que se quite su firma: se borra la guardada. Las facturas ya emitidas no cambian.
export async function deleteClientSignature(req, res) {
  const ctx = await context(req);
  if (!ctx.owner) throw new AppError("Solo el dueño de la tienda borra la firma guardada de un cliente.", 403);
  const idNumber = z.string().trim().min(3).max(40).parse(req.query.idNumber);
  const removed = await deleteSaved(ctx.vendor.id, idNumber);
  if (!removed) throw new AppError("Ese cliente no tiene una firma guardada.", 404);
  logActivity({ actorId: req.user.id, actorRole: actorRoleForVendorAction(req), vendorId: ctx.vendor.id, action: "client_signature_deleted", description: `Borró la firma guardada del cliente con documento ${idNumber.slice(0, 3)}…`, meta: { removed } });
  res.json({ ok: true, removed });
}

export async function createSignatureRequest(req, res) {
  const ctx = await context(req);
  const data = signatureRequestSchema.parse(req.body);
  await assertCurrencies(data);
  assertCan(ctx, data.orderId);
  const order = await service.loadOrder(ctx.vendor.id, data.orderId, ctx.point, ctx.ownAgentId);
  await service.assertMatchesOrder({ vendor: ctx.vendor, orderId: order.id, input: data, rights: ctx.rights });
  const request = await signatures.createRequest({ vendor: ctx.vendor, order, input: data, email: data.email, userId: req.user.id, role: data.role, person: data.signerName });
  res.status(201).json({ request });
}

export async function getSignatureRequest(req, res) {
  const ctx = await context(req);
  res.json({ request: await signatures.getRequest(ctx.vendor, req.params.id) });
}

export async function resendSignatureRequest(req, res) {
  const ctx = await context(req);
  assertCan(ctx, "order");
  const email = req.body?.email ? z.string().trim().email("Escribe un correo válido.").max(254).parse(req.body.email) : undefined;
  res.json({ request: await signatures.resendRequest(ctx.vendor, req.params.id, email) });
}

export async function cancelSignatureRequest(req, res) {
  const ctx = await context(req);
  assertCan(ctx, "order");
  res.json(await signatures.cancelRequest(ctx.vendor, req.params.id));
}

// Públicas (sin sesión): el cliente abre el enlace del correo.
export async function publicSignatureInfo(req, res) {
  res.setHeader("Cache-Control", "no-store");
  res.json(await signatures.publicInfo(req.params.token));
}

export async function publicSignatureSubmit(req, res) {
  const { signature } = z.object({ signature: z.string().max(500_000) }).parse(req.body ?? {});
  res.json(await signatures.signPublic(req.params.token, signature, { ip: req.ip, userAgent: req.get("user-agent") }));
}
