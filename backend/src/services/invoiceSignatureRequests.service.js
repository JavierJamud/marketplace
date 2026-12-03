// Firma del cliente a distancia. Cuando quien recibe los productos no está en la tienda, la tienda le manda un enlace por
// correo: el cliente lee el resumen, firma con el dedo y la firma pasa sola a la factura de ese pedido. El enlace lleva un
// código al azar (solo se guarda su huella) y vence a los 7 días.
import crypto from "node:crypto";
import { prisma } from "../lib/prisma.js";
import { env } from "../config/env.js";
import { AppError } from "../utils/AppError.js";
import { computeInvoice } from "../lib/invoiceMath.js";
import { contentFingerprint } from "../lib/invoiceFingerprint.js";
import { signatureDataUrl, signatureFromDataUrl } from "./invoices.service.js";
import { sendInvoiceSignatureRequestEmail } from "../lib/email.js";
import { saveClientSignature, normalizeId } from "../lib/clientSignatures.js";

const DAY_MS = 24 * 60 * 60 * 1000;
export const REQUEST_DAYS = 7;

const hashOf = (token) => crypto.createHash("sha256").update(token).digest("hex");
const newToken = () => crypto.randomBytes(24).toString("base64url");
const linkFor = (token) => `${env.frontendUrl.split(",")[0].trim().replace(/\/+$/, "")}/firmar/${token}`;

const expired = (r) => r.expiresAt.getTime() <= Date.now();
const effectiveStatus = (r) => (r.status === "PENDING" && expired(r) ? "EXPIRED" : r.status);

function summaryOf({ vendor, order, input }) {
  const { totals } = computeInvoice(input.items, input.adjustments ?? []);
  return {
    vendorName: vendor.companyName,
    orderCode: order.code,
    clientName: input.client.name,
    items: input.items.map((i) => ({ name: String(i.description).trim(), quantity: Number(i.quantity), price: Number(i.price), currency: i.currency, size: i.size ?? null })),
    totals: totals.map((t) => ({ currency: t.currency, subtotal: t.subtotal, discount: t.discount, charges: t.charges, total: t.total })),
  };
}

// La tienda pide la firma. Un pedido tiene una sola petición vigente: la anterior sin usar se cancela.
// `role`: "CLIENT" (quien recibe) o "DELIVERER" (quien entrega; `person` es su nombre). Cada pedido tiene una petición vigente por rol.
export async function createRequest({ vendor, order, input, email, userId, role = "CLIENT", person = null }) {
  const { errors } = computeInvoice(input.items, input.adjustments ?? []);
  if (errors.length) throw new AppError(errors[0], 400);
  await prisma.invoiceSignatureRequest.updateMany({ where: { vendorId: vendor.id, orderId: order.id, role, invoiceId: null, status: { in: ["PENDING", "SIGNED"] } }, data: { status: "CANCELLED" } });
  const token = newToken();
  const request = await prisma.invoiceSignatureRequest.create({
    data: {
      tokenHash: hashOf(token), vendorId: vendor.id, orderId: order.id, requestedByUserId: userId ?? null,
      role, clientName: role === "DELIVERER" ? person || "Quien entrega" : input.client.name, clientIdNumber: role === "DELIVERER" ? null : normalizeId(input.client.idNumber) || null, email: email.toLowerCase(), contentHash: contentFingerprint(input.items, input.adjustments),
      summary: { ...summaryOf({ vendor, order, input }), role }, expiresAt: new Date(Date.now() + REQUEST_DAYS * DAY_MS),
    },
  });
  await deliver(request, token);
  return present(request);
}

async function deliver(request, token) {
  const summary = request.summary;
  const result = await sendInvoiceSignatureRequestEmail({
    to: request.email, vendorId: request.vendorId, vendorName: summary.vendorName, clientName: request.clientName, orderCode: summary.orderCode, role: request.role,
    items: summary.items, totals: summary.totals, url: linkFor(token), expiresAt: request.expiresAt,
  }).catch((err) => ({ ok: false, error: err?.message }));
  await prisma.invoiceSignatureRequest.update({ where: { id: request.id }, data: { emailSentAt: result?.ok ? new Date() : null } });
  request.emailSentAt = result?.ok ? new Date() : null;
}

function present(r, { withSignature = false } = {}) {
  return {
    id: r.id, orderId: r.orderId, role: r.role, email: r.email, status: effectiveStatus(r), expiresAt: r.expiresAt, emailSentAt: r.emailSentAt, signedAt: r.signedAt,
    used: !!r.invoiceId, ...(withSignature && r.signature ? { signature: signatureDataUrl(r.signature) } : {}),
  };
}

export async function getRequest(vendor, id) {
  const r = await prisma.invoiceSignatureRequest.findFirst({ where: { id, vendorId: vendor.id } });
  if (!r) throw new AppError("No se encontró esa petición de firma.", 404);
  return present(r, { withSignature: true });
}

export async function cancelRequest(vendor, id) {
  const r = await prisma.invoiceSignatureRequest.findFirst({ where: { id, vendorId: vendor.id } });
  if (!r) throw new AppError("No se encontró esa petición de firma.", 404);
  if (r.invoiceId) throw new AppError("Esa firma ya se usó en una factura.", 409);
  await prisma.invoiceSignatureRequest.update({ where: { id }, data: { status: "CANCELLED" } });
  return { ok: true };
}

// Reenviar: el código anterior deja de servir y el correo (el mismo u otro) lleva uno nuevo.
export async function resendRequest(vendor, id, email) {
  const r = await prisma.invoiceSignatureRequest.findFirst({ where: { id, vendorId: vendor.id } });
  if (!r) throw new AppError("No se encontró esa petición de firma.", 404);
  if (r.invoiceId || r.status === "SIGNED") throw new AppError("El cliente ya firmó.", 409);
  const token = newToken();
  const updated = await prisma.invoiceSignatureRequest.update({
    where: { id },
    data: { tokenHash: hashOf(token), status: "PENDING", email: (email ?? r.email).toLowerCase(), expiresAt: new Date(Date.now() + REQUEST_DAYS * DAY_MS) },
  });
  await deliver(updated, token);
  return present(updated);
}

// --- Lo que ve y hace el cliente (sin sesión) ------------------------------------------------------------------------------
export async function publicInfo(token) {
  const r = await prisma.invoiceSignatureRequest.findUnique({ where: { tokenHash: hashOf(String(token ?? "")) } });
  if (!r) throw new AppError("Este enlace no existe o ya no sirve.", 404);
  const status = effectiveStatus(r);
  return { status, role: r.role, signerName: r.clientName, summary: r.summary, expiresAt: r.expiresAt, signedAt: r.signedAt };
}

export async function signPublic(token, dataUrl, { ip, userAgent }) {
  const r = await prisma.invoiceSignatureRequest.findUnique({ where: { tokenHash: hashOf(String(token ?? "")) } });
  if (!r) throw new AppError("Este enlace no existe o ya no sirve.", 404);
  const status = effectiveStatus(r);
  if (status === "SIGNED") throw new AppError("Esta firma ya se envió. Gracias.", 409, { status });
  if (status !== "PENDING") throw new AppError(status === "EXPIRED" ? "Este enlace venció. Pídele a la tienda uno nuevo." : "Este enlace ya no sirve. Pídele a la tienda uno nuevo.", 410, { status });
  const signature = await signatureFromDataUrl(dataUrl);
  // Solo una firma por petición, aunque lleguen dos a la vez.
  const claimed = await prisma.invoiceSignatureRequest.updateMany({
    where: { id: r.id, status: "PENDING", expiresAt: { gt: new Date() } },
    data: { status: "SIGNED", signature, signedAt: new Date(), signedIp: ip ?? null, signedUserAgent: String(userAgent ?? "").slice(0, 300) || null },
  });
  if (!claimed.count) throw new AppError("Esta firma ya se envió o el enlace venció.", 409);
  // Al firmar, el cliente autoriza usar su firma en las garantías de este pedido y en sus próximas facturas y garantías con la tienda.
  // La de quien entrega es solo de esta factura.
  if (r.role !== "DELIVERER") await saveClientSignature(prisma, { vendorId: r.vendorId, orderId: r.orderId, clientName: r.clientName, clientIdNumber: r.clientIdNumber, signature, signedAt: new Date(), source: "REMOTE" }).catch(() => {});
  await prisma.vendorNotification
    .create({
      data: {
        vendorId: r.vendorId, type: "INVOICE_CLIENT_SIGNED", refCode: r.summary.orderCode,
        title: r.role === "DELIVERER" ? "Quien entrega firmó el documento" : "Tu cliente firmó el documento",
        body: r.role === "DELIVERER" ? `${r.clientName} firmó como quien entrega el pedido ${r.summary.orderCode}.` : `${r.clientName} firmó el pedido ${r.summary.orderCode}. Ya puedes emitir su factura.`,
      },
    })
    .catch(() => {});
  return { ok: true };
}

// --- Uso al emitir la factura ----------------------------------------------------------------------------------------------
// Devuelve la firma recibida si corresponde a este pedido y a lo que se va a facturar.
export async function takeForInvoice({ vendorId, requestId, orderId, fingerprint, role = "CLIENT" }) {
  const r = requestId ? await prisma.invoiceSignatureRequest.findFirst({ where: { id: String(requestId), vendorId } }) : null;
  const fail = (message, reason = "CLIENT_SIGNATURE_REQUIRED") => new AppError(message, 400, { reason });
  if (!r || r.orderId !== orderId || r.role !== role || r.status !== "SIGNED" || !r.signature) {
    throw fail(role === "DELIVERER" ? "Quien entrega todavía no firmó. Espera su firma o quítala." : "El cliente todavía no firmó. Espera su firma o elige firmar aquí.");
  }
  if (r.invoiceId) throw fail("Esa firma ya se usó en otra factura. Pide una nueva.");
  if (r.contentHash !== fingerprint) throw fail(`Cambiaste productos o montos después de pedir la firma: ${role === "DELIVERER" ? "quien entrega" : "el cliente"} tiene que firmar de nuevo.`, "CLIENT_SIGNATURE_STALE");
  return { clientSignature: Buffer.from(r.signature), clientSignedAt: r.signedAt, requestId: r.id };
}

export async function markUsed(tx, requestId, invoiceId) {
  if (requestId) await tx.invoiceSignatureRequest.updateMany({ where: { id: requestId, invoiceId: null }, data: { invoiceId } });
}
