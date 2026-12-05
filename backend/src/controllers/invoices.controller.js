import { z } from "zod";
import { prisma } from "../lib/prisma.js";
import { AppError } from "../utils/AppError.js";
import { resolveMyVendor } from "../utils/resolveVendor.js";
import { assertPlanAllowsWithUpsell } from "../lib/planUpsell.js";
import { generateInvoicePdf, generateWarrantyPdf } from "../lib/pdf.js";
import { sendDocumentEmail } from "../lib/email.js";
import { invoiceEmail, warrantyEmail } from "../templates/documentEmail.js";
import { recordOrderEvent } from "../lib/orderEvents.js";
import { logActivity, actorRoleForVendorAction } from "../lib/activityLog.js";
import { canInvoiceStatus, invoiceBlockedMessage } from "../lib/orderStatus.js";
import { findForOrder, present as presentSignature } from "../lib/clientSignatures.js";

// Bloque 29: factura/garantía solo tienen sentido sobre un pedido que
// realmente se vendió (stock ya descontado en confirmOrderSale) — un
// Pendiente todavía puede no concretarse nunca, y uno Cancelado/Rechazado
// no debería tener comprobante de venta. Además exige que el vendedor haya
// completado sus datos de facturación (VendorSettings.jsx) — sin esto el
// PDF saldría con huecos donde debería ir el responsable/identificación/
// dirección de la empresa, así que se bloquea acá con un mensaje claro en
// vez de generar un documento incompleto.
async function loadConfirmedOrderForVendor(userId, orderId, { delivered = false } = {}) {
  const vendor = await resolveMyVendor(userId);
  const order = await prisma.order.findUnique({ where: { id: orderId }, include: { items: true, events: { orderBy: { createdAt: "asc" } }, discountCode: { select: { code: true } } } });
  if (!order || order.vendorId !== vendor.id) throw new AppError("Pedido no encontrado.", 404);
  if (order.status === "NEW") throw new AppError("Este pedido todavía no fue confirmado — confirma la venta antes de generar la factura o garantía.", 400);
  if (order.status === "CANCELLED") throw new AppError("Este pedido fue rechazado/cancelado, no se puede facturar.", 400);
  // La factura solo desde que el pedido salió (Enviado o Recolectado) o ya se entregó; la garantía puede darse antes.
  if (delivered && !canInvoiceStatus(order.status)) throw new AppError(invoiceBlockedMessage(order), 400, { reason: "ORDER_NOT_SENT" });

  // Los documentos llevan solo datos de la empresa (nunca los del titular), así que basta con la dirección de la empresa.
  const missing = [];
  if (!vendor.companyAddress) missing.push("dirección de la empresa");
  if (missing.length > 0) {
    throw new AppError(`Completa los datos de facturación de tu tienda antes de generar documentos (falta: ${missing.join(", ")}). Puedes cargarlos en Configuración.`, 400);
  }

  return { vendor, order };
}

function resolveCustomer(data, order) {
  return {
    name: data.customerName?.trim() || order.customerName || undefined,
    idNumber: data.customerIdNumber,
    phone: data.customerPhone?.trim() || order.customerPhone || undefined,
    email: order.customerEmail || undefined,
  };
}

const customerFields = {
  customerName: z.string().trim().min(1).optional(),
  customerIdNumber: z.string().trim().min(1, "Falta la identificación del cliente."),
  customerPhone: z.string().trim().optional(),
};

const invoiceSchema = z.object(customerFields);
const invoiceEmailSchema = invoiceSchema.extend({ sendTo: z.string().email("Ingresa un correo válido.") });

const warrantyBaseFields = {
  ...customerFields,
  // Se identifica por OrderItem.id (no productId): sigue siendo válido aunque
  // el producto original se haya borrado/desactivado después del pedido.
  orderItemIds: z.array(z.string()).min(1, "Elige al menos un producto para la garantía."),
  warrantyDays: z.number().int().positive("Los días de garantía deben ser un número positivo."),
  // Poner en el certificado la firma que el cliente dio a la tienda (la de este pedido o la de sus compras anteriores).
  useClientSignature: z.boolean().default(true),
};
const warrantySchema = z.object(warrantyBaseFields);
const warrantyEmailSchema = z.object({ ...warrantyBaseFields, sendTo: z.string().email("Ingresa un correo válido.") });

function pdfItemsFrom(orderItems) {
  return orderItems.map((i) => ({ name: i.name, quantity: i.quantity, price: i.price, currency: i.currency, size: i.size, selectedOptions: i.selectedOptions }));
}

async function pdfContext(order) {
  const province = order.shippingProvinceId ? await prisma.province.findUnique({ where: { id: order.shippingProvinceId }, select: { name: true } }) : null;
  return { events: order.events, province };
}

// Deja constancia del movimiento en el pedido y en el historial de la cuenta del vendedor.
async function recordDocumentMovement(req, { vendor, order, type, action, description, detail }) {
  await recordOrderEvent(order.id, type, detail);
  logActivity({
    actorId: req.user.id,
    actorRole: actorRoleForVendorAction(req),
    vendorId: vendor.id,
    action,
    description: `${description} (pedido ${order.code})`,
    meta: { orderId: order.id, orderCode: order.code },
  });
}

export async function downloadInvoice(req, res) {
  const { id } = req.params;
  const data = invoiceSchema.parse(req.body);
  const { vendor, order } = await loadConfirmedOrderForVendor(req.user.id, id, { delivered: true });

  const pdfBuffer = await generateInvoicePdf({ vendor, order, items: pdfItemsFrom(order.items), customer: resolveCustomer(data, order), ...(await pdfContext(order)) });
  await recordDocumentMovement(req, { vendor, order, type: "INVOICE_DOWNLOADED", action: "invoice_generated", description: "Generó la factura" });

  res.setHeader("Content-Type", "application/pdf");
  res.setHeader("Content-Disposition", `attachment; filename="factura-${order.code}.pdf"`);
  res.send(pdfBuffer);
}

export async function emailInvoice(req, res) {
  const { id } = req.params;
  const data = invoiceEmailSchema.parse(req.body);
  const { vendor, order } = await loadConfirmedOrderForVendor(req.user.id, id, { delivered: true });
  // Los planes que permiten correos a clientes salen de la base (antes el texto decía "Plan Premium" fijo).
  await assertPlanAllowsWithUpsell(vendor, "allowCustomerEmails", { lead: "Enviar la factura por correo no está en tu plan.", action: "Mientras tanto, descárgala y envíala por WhatsApp.", fallback: "Descárgala y envíala por WhatsApp." });
  const customer = resolveCustomer(data, order);

  const pdfBuffer = await generateInvoicePdf({ vendor, order, items: pdfItemsFrom(order.items), customer, ...(await pdfContext(order)) });
  const { subject, html } = await invoiceEmail({ vendor, order, customerName: customer.name });

  const result = await sendDocumentEmail({
    to: data.sendTo,
    vendorId: vendor.id,
    orderId: order.id,
    vendorName: vendor.companyName,
    subject,
    html,
    filename: `factura-${order.code}.pdf`,
    pdfBuffer,
  });
  if (!result.ok) throw new AppError(`No se pudo enviar el correo: ${result.error}`, 502);
  await recordDocumentMovement(req, { vendor, order, type: "INVOICE_SENT", action: "invoice_sent", description: `Envió la factura a ${data.sendTo}`, detail: data.sendTo });

  res.status(201).json({ ok: true });
}

// La firma del cliente para el certificado: la que dio en este pedido o, si no, la última suya en la tienda.
async function warrantySignature(vendor, order, wanted) {
  if (!wanted) return null;
  const found = await findForOrder(vendor.id, order);
  return found ? { image: Buffer.from(found.signature), signedAt: found.signedAt, name: found.clientName, idNumber: found.clientIdNumber } : null;
}

// ¿Hay una firma guardada para el pedido? La ventana de la garantía la muestra antes de generarla.
export async function getOrderClientSignature(req, res) {
  const { vendor, order } = await loadConfirmedOrderForVendor(req.user.id, req.params.id);
  res.json({ signature: presentSignature(await findForOrder(vendor.id, order)) });
}

function selectWarrantyItems(order, orderItemIds) {
  const selected = order.items.filter((i) => orderItemIds.includes(i.id));
  if (selected.length === 0) throw new AppError("Ninguno de los productos elegidos pertenece a este pedido.", 400);
  return selected;
}

// Gate específico de garantía, aparte del de facturación que ya corrió
// dentro de loadConfirmedOrderForVendor (ownerName/ownerIdNumber/
// companyAddress). La sección "Garantías" de VendorSettings.jsx es la que
// completa warrantyTerms/warrantyDefaultDays — sin esto el certificado
// saldría sin condiciones reales, así que se bloquea acá con un mensaje que
// apunta puntualmente a esa sección (no a "Configuración" en general).
function assertWarrantySectionComplete(vendor) {
  const missing = [];
  if (!vendor.warrantyTerms) missing.push("términos y condiciones de garantía");
  if (!vendor.warrantyDefaultDays) missing.push("días de garantía por defecto");
  if (missing.length > 0) {
    throw new AppError(
      `Completa primero la sección de Garantías en Configuración antes de generar o enviar una garantía (falta: ${missing.join(", ")}).`,
      400
    );
  }
}

export async function downloadWarranty(req, res) {
  const { id } = req.params;
  const data = warrantySchema.parse(req.body);
  const { vendor, order } = await loadConfirmedOrderForVendor(req.user.id, id);
  assertWarrantySectionComplete(vendor);
  const items = selectWarrantyItems(order, data.orderItemIds);

  const pdfBuffer = await generateWarrantyPdf({ vendor, order, items: pdfItemsFrom(items), warrantyDays: data.warrantyDays, customer: resolveCustomer(data, order), clientSignature: await warrantySignature(vendor, order, data.useClientSignature), ...(await pdfContext(order)) });
  await recordDocumentMovement(req, { vendor, order, type: "WARRANTY_DOWNLOADED", action: "warranty_generated", description: "Generó la garantía", detail: `${data.warrantyDays} días` });

  res.setHeader("Content-Type", "application/pdf");
  res.setHeader("Content-Disposition", `attachment; filename="garantia-${order.code}.pdf"`);
  res.send(pdfBuffer);
}

export async function emailWarranty(req, res) {
  const { id } = req.params;
  const data = warrantyEmailSchema.parse(req.body);
  const { vendor, order } = await loadConfirmedOrderForVendor(req.user.id, id);
  await assertPlanAllowsWithUpsell(vendor, "allowCustomerEmails", { lead: "Enviar la garantía por correo no está en tu plan.", action: "Mientras tanto, descárgala y envíala por WhatsApp.", fallback: "Descárgala y envíala por WhatsApp." });
  assertWarrantySectionComplete(vendor);
  const items = selectWarrantyItems(order, data.orderItemIds);
  const customer = resolveCustomer(data, order);

  const pdfBuffer = await generateWarrantyPdf({ vendor, order, items: pdfItemsFrom(items), warrantyDays: data.warrantyDays, customer, clientSignature: await warrantySignature(vendor, order, data.useClientSignature), ...(await pdfContext(order)) });
  const { subject, html } = await warrantyEmail({ vendor, order, customerName: customer.name, warrantyDays: data.warrantyDays });

  const result = await sendDocumentEmail({
    to: data.sendTo,
    vendorId: vendor.id,
    orderId: order.id,
    vendorName: vendor.companyName,
    subject,
    html,
    filename: `garantia-${order.code}.pdf`,
    pdfBuffer,
  });
  if (!result.ok) throw new AppError(`No se pudo enviar el correo: ${result.error}`, 502);
  await recordDocumentMovement(req, { vendor, order, type: "WARRANTY_SENT", action: "warranty_sent", description: `Envió la garantía a ${data.sendTo}`, detail: `${data.sendTo} · ${data.warrantyDays} días` });

  res.status(201).json({ ok: true });
}
