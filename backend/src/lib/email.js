import { Resend } from "resend";
import { storeSetupReminderEmail } from "../templates/storeSetupReminder.js";
import { moderationNoticeEmail } from "../templates/moderationNotice.js";
import { restockEmail, priceDropEmail, cartOfferEmail } from "../templates/customerInterest.js";
import { randomUUID } from "node:crypto";
import { prisma } from "./prisma.js";
import { env } from "../config/env.js";
import { getIntegrationConfig } from "../controllers/integrations.controller.js";
import { getBrandSettings } from "../controllers/settings.controller.js";
import { logError } from "./errorLog.js";
import { planAllows, planDisplayName, getDefaultPlanKey, getTrialPlanKey } from "./planConfig.js";
import { orderConfirmationEmail } from "../templates/orderConfirmation.js";
import { newOrderVendorEmail } from "../templates/newOrderVendor.js";
import { partnerApplicationReceivedEmail, partnerApprovedEmail, partnerKeyChangedEmail, partnerRejectedEmail } from "../templates/partnerNotices.js";
import { statusUpdateEmail } from "../templates/statusUpdate.js";
import { reviewInvitationEmail } from "../templates/reviewInvitation.js";
import { orderCancelledVendorEmail } from "../templates/orderCancelledVendor.js";
import { orderOverdueVendorEmail } from "../templates/orderOverdueVendor.js";
import { orderCancelHelpEmail } from "../templates/orderCancelHelp.js";
import { orderFollowUpVendorEmail, orderAutoCancelledCustomerEmail, orderReactivatedCustomerEmail } from "../templates/orderFollowUp.js";
import { orderDelayVendorEmail, orderDelayCustomerEmail } from "../templates/orderDelay.js";
import { loyaltyPointsEmail } from "../templates/loyaltyPoints.js";
import { vendorMessageEmail } from "../templates/vendorMessage.js";
import { passwordResetEmail } from "../templates/passwordReset.js";
import { verificationUpdateEmail, PLAN_BILLING_BADGE } from "../templates/verificationUpdate.js";
import { tableOrderStatusEmail } from "../templates/tableOrderStatus.js";
import { twoFactorCodeEmail } from "../templates/twoFactorCode.js";
import { emailChangeCodeEmail, emailChangeNoticeEmail } from "../templates/emailChangeCode.js";
import { registrationCodeEmail } from "../templates/registrationCode.js";
import { adminDirectEmail } from "../templates/adminDirectEmail.js";
import { supportTicketAdminEmail, supportTicketReceiptEmail, supportTicketUpdateEmail } from "../templates/supportTicket.js";
import { contactMessageEmail } from "../templates/contactMessage.js";
import { vendorInactivityReminderEmail } from "../templates/vendorInactivityReminder.js";
import { vendorAccessGuideEmail, storeAccessUrl } from "../templates/vendorAccess.js";
import { esc } from "../templates/_shared.js";
import { vendorWeeklySummaryEmail } from "../templates/vendorWeeklySummary.js";
import { vendorSuspendedEmail } from "../templates/vendorSuspended.js";
import { vendorReactivatedEmail } from "../templates/vendorReactivated.js";
import { vendorWinbackEmail } from "../templates/vendorWinback.js";
import { fraudReportEvidenceRequestedEmail } from "../templates/fraudReportEvidenceRequested.js";
import { fraudReportDismissedEmail } from "../templates/fraudReportDismissed.js";
import { fraudReportSuspendedEmail } from "../templates/fraudReportSuspended.js";
import { invoiceSignatureRequestEmail } from "../templates/invoiceSignatureRequest.js";
import { agentRequestEmail, agentMembershipEmail, agentPayoutRequestEmail, agentPayoutResolvedEmail } from "../templates/agentProgram.js";
import { agentOrderEmail, vendorStaffInviteEmail, vendorStaffReviewResolvedEmail, staffPayoutRequestEmail, staffPayoutResolvedEmail } from "../templates/vendorStaffInvite.js";
import { lowStockAlertEmail } from "../templates/lowStockAlert.js";
import { cashCloseReminderEmail } from "../templates/cashCloseReminder.js";
import { accountDeletionEmail } from "../templates/accountDeletion.js";
import { reviewReplyEmail } from "../templates/reviewReply.js";
import { cartReminderEmail, storeReminderEmail } from "../templates/customerReminders.js";

// Dirección de fallback de Resend que funciona sin dominio propio verificado
// — así el sistema manda correos de verdad desde el día 1, y pasa a usar el
// dominio real en cuanto AdminIntegrations tenga un fromEmail cargado y
// verificado en el dashboard de Resend (sin tocar código).
const RESEND_SANDBOX_FROM = "onboarding@resend.dev";

// Envío real vía Resend — nunca simulado, nunca marcado como enviado si
// Resend devuelve error (el SDK resuelve {data,error} sin lanzar excepción
// por errores de API; ver el bug encontrado y corregido en Bloque 5).
// Lee la integración fresca de la DB en cada llamada — sin caché en memoria,
// así que guardar una key/fromEmail nuevo en AdminIntegrations se usa en el
// próximo envío sin reiniciar el backend.
// Versión en texto plano del mismo correo. Gmail y otros clientes clasifican mejor (bandeja Principal y no Promociones ni
// spam) un correo con su alternativa de texto, como haría una persona, que uno que es solo HTML.
export function htmlToText(html) {
  return String(html ?? "")
    .replace(/<head[\s\S]*?<\/head>/gi, "")
    .replace(/<style[\s\S]*?<\/style>/gi, "")
    .replace(/<div[^>]*display:\s*none[^>]*>[\s\S]*?<\/div>/gi, "")
    .replace(/<a [^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi, (_m, href, label) => {
      const text = label.replace(/<[^>]+>/g, "").trim();
      return text && !href.startsWith("mailto:") && text !== href ? `${text} (${href})` : text;
    })
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|tr|h[1-6]|li|table)>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#(\d+);/g, (_m, n) => (Number(n) === 8202 || Number(n) === 847 ? "" : String.fromCodePoint(Number(n))))
    .replace(/[ \t]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

async function sendViaResend({ to, subject, html, fromName, attachments, replyTo, text }) {
  const config = await getIntegrationConfig("resend");
  if (!config) return { ok: false, error: "No hay una integración de Resend activa." };

  const fromAddress = config.fromEmail || RESEND_SANDBOX_FROM;
  const { siteName } = await getBrandSettings();
  const displayName = fromName ? `${fromName} vía ${siteName}` : siteName;
  // El nombre de la tienda es texto libre: con una coma ("Hermanos Pérez, S.R.L."), comillas o < > el campo From se leía
  // como varias direcciones y el envío podía fallar sin que la tienda se enterara. Va entre comillas (RFC 5322), con las
  // comillas y barras internas escapadas; los saltos de línea pasan a espacio y < > se quitan, porque no tienen arreglo
  // dentro de un nombre.
  const safeName = String(displayName ?? "").replace(/[\r\n]+/g, " ").replace(/[<>]/g, "").replace(/["\\]/g, "\\$&").trim();

  try {
    const resend = new Resend(config.apiKey);
    const result = await resend.emails.send({
      from: safeName ? `"${safeName}" <${fromAddress}>` : fromAddress,
      to,
      subject,
      html,
      text: text ?? htmlToText(html),
      ...(replyTo ? { replyTo } : {}),
      // Cada correo es único (Gmail no lo agrupa con otros parecidos en el mismo hilo).
      headers: { "X-Entity-Ref-ID": randomUUID() },
      // Bloque 29: factura/garantía en PDF — Resend acepta el contenido
      // como Buffer directo, sin re-codificar a base64 a mano.
      ...(attachments?.length ? { attachments } : {}),
    });
    if (result.error) return { ok: false, error: result.error.message ?? "Resend rechazó el envío." };
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

async function logEmail({ vendorId, orderId, type, to, subject, result }) {
  await prisma.emailLog.create({
    data: {
      vendorId: vendorId ?? null,
      orderId: orderId ?? null,
      type,
      to,
      subject,
      status: result.ok ? "SENT" : "FAILED",
      error: result.ok ? null : result.error,
    },
  });
  // Bloque 33: sendViaResend atrapa sus propios errores y nunca lanza (ver
  // arriba) — así que un fallo de envío NUNCA llega al errorHandler
  // central, ya se registraba en EmailLog (auditoría propia de correos, sin
  // cambios) pero no en el panel unificado de Admin > Errores. Se agrega
  // acá, sin tocar el flujo de EmailLog existente.
  if (!result.ok) {
    await logError({ origin: "EMAIL_RESEND", message: result.error, context: { vendorId, orderId, type, to, subject } });
  }
}

// Correos con el nombre de la tienda (a sus clientes) y correos automáticos de gestión: son del plan de pago
// (PlanConfig.allowCustomerEmails). Sin el plan no se envían; los de seguridad, cuenta y verificación no pasan por aquí.
const PLAN_SKIPPED = { ok: false, skipped: true, reason: "plan" };
export async function storeEmailsAllowed(vendorId) {
  if (!vendorId) return false;
  const vendor = await prisma.vendor.findUnique({ where: { id: vendorId }, select: { planType: true } });
  return !!vendor && (await planAllows(vendor.planType, "allowCustomerEmails"));
}

// Best-effort: se llama después de crear el pedido, nunca bloquea la
// respuesta al cliente ni revierte el pedido si el email falla.
export async function sendOrderConfirmationEmail(order) {
  if (!order.customerEmail) return;
  if (!(await storeEmailsAllowed(order.vendorId))) return PLAN_SKIPPED;
  const { subject, html } = await orderConfirmationEmail(order);
  const result = await sendViaResend({ to: order.customerEmail, subject, html, fromName: order.vendor.companyName });
  await logEmail({ vendorId: order.vendorId, orderId: order.id, type: "ORDER_CONFIRMATION", to: order.customerEmail, subject, result });
  return result;
}

// Aviso a la tienda de un pedido nuevo. Va al correo de la tienda (Vendor.email) y, si no lo tiene, al de la
// cuenta del dueño; nunca al administrador. Best-effort: no cuenta contra el límite mensual de correos manuales.
export async function sendNewOrderVendorEmail(order, { partnerName } = {}) {
  const vendor = await prisma.vendor.findUnique({ where: { id: order.vendorId }, select: { email: true, notifyNewOrderEmail: true, user: { select: { email: true } } } });
  if (!vendor?.notifyNewOrderEmail) return { ok: false, skipped: true };
  const to = vendor.email || vendor.user?.email;
  if (!to) return { ok: false, error: "La tienda no tiene correo" };
  const { subject, html } = await newOrderVendorEmail({ order, partnerName });
  const result = await sendViaResend({ to, subject, html, fromName: order.vendor.companyName });
  await logEmail({ vendorId: order.vendorId, orderId: order.id, type: "NEW_ORDER_VENDOR", to, subject, result });
  return result;
}

// Aviso a la tienda de un pedido que lleva `waited` sin confirmar. Mismo destinatario e interruptor que el de pedido nuevo.
// `order` trae items (con la foto del producto) y vendor.companyName. Best-effort.
export async function sendOrderOverdueVendorEmail(order, { waited }) {
  const vendor = await prisma.vendor.findUnique({ where: { id: order.vendorId }, select: { email: true, notifyNewOrderEmail: true, user: { select: { email: true } } } });
  if (!vendor?.notifyNewOrderEmail) return { ok: false, skipped: true };
  const to = vendor.email || vendor.user?.email;
  if (!to) return { ok: false, error: "La tienda no tiene correo" };
  const { subject, html } = await orderOverdueVendorEmail({ order, waited });
  const result = await sendViaResend({ to, subject, html, fromName: order.vendor.companyName });
  await logEmail({ vendorId: order.vendorId, orderId: order.id, type: "ORDER_OVERDUE_VENDOR", to, subject, result });
  return result;
}

// Pedido sin respuesta (services/orderFollowUp.service.js): recordatorio, aviso de cierre y cierre. A diferencia del aviso de
// pedido nuevo, sale siempre, aunque la tienda haya apagado ese correo: hay un cliente esperando. Best-effort.
export async function sendOrderFollowUpVendorEmail(order, { stage, hours, closesAt }) {
  const vendor = await prisma.vendor.findUnique({ where: { id: order.vendorId }, select: { email: true, user: { select: { email: true } } } });
  const to = vendor?.email || vendor?.user?.email;
  if (!to) return { ok: false, error: "La tienda no tiene correo" };
  const { subject, html } = await orderFollowUpVendorEmail({ stage, order, hours, closesAt });
  const result = await sendViaResend({ to, subject, html });
  await logEmail({ vendorId: order.vendorId, orderId: order.id, type: "ORDER_OVERDUE_VENDOR", to, subject, result });
  return result;
}

// Avisos de la plataforma al cliente sobre un pedido cerrado sin confirmar o reactivado por la tienda. No dependen del plan
// de la tienda (no son correos de la tienda a sus clientes, son de la plataforma), y la respuesta le llega a la tienda.
// `order.vendor` trae companyName, logoUrl, slug, whatsapp, email y companyAddress. Best-effort.
export async function sendOrderAutoCancelledCustomerEmail(order, { hours }) {
  if (!order.customerEmail) return { ok: false, skipped: true };
  const { subject, html } = await orderAutoCancelledCustomerEmail({ order, hours });
  const result = await sendViaResend({ to: order.customerEmail, subject, html, replyTo: order.vendor.email || undefined });
  await logEmail({ vendorId: order.vendorId, orderId: order.id, type: "STATUS_UPDATE", to: order.customerEmail, subject, result });
  return result;
}

// Pedido detenido (services/orderDelay.service.js). A la tienda le llega siempre, como los demás avisos de seguimiento; al
// cliente es un aviso de la plataforma (no depende del plan de la tienda) y su respuesta le llega a la tienda. Best-effort.
export async function sendOrderDelayVendorEmail(order, { hours }) {
  const vendor = await prisma.vendor.findUnique({ where: { id: order.vendorId }, select: { email: true, user: { select: { email: true } } } });
  const to = vendor?.email || vendor?.user?.email;
  if (!to) return { ok: false, error: "La tienda no tiene correo" };
  const { subject, html } = await orderDelayVendorEmail({ order, hours });
  const result = await sendViaResend({ to, subject, html });
  await logEmail({ vendorId: order.vendorId, orderId: order.id, type: "ORDER_OVERDUE_VENDOR", to, subject, result });
  return result;
}

export async function sendOrderDelayCustomerEmail(order, { hours }) {
  if (!order.customerEmail) return { ok: false, skipped: true };
  const { subject, html } = await orderDelayCustomerEmail({ order, hours });
  const result = await sendViaResend({ to: order.customerEmail, subject, html, replyTo: order.vendor.email || undefined });
  await logEmail({ vendorId: order.vendorId, orderId: order.id, type: "STATUS_UPDATE", to: order.customerEmail, subject, result });
  return result;
}

// Aviso al cliente de un movimiento de sus puntos (services/loyaltyNotify.service.js). Es sobre su saldo, no publicidad: no
// depende de marketingEmails ni del plan de la tienda. La respuesta le llega a la tienda. Best-effort.
export async function sendLoyaltyPointsEmail({ to, vendor, orderId = null, ...data }) {
  if (!to) return { ok: false, skipped: true };
  const { subject, html } = await loyaltyPointsEmail({ vendor, ...data });
  const result = await sendViaResend({ to, subject, html, fromName: vendor.companyName, replyTo: vendor.email || undefined });
  await logEmail({ vendorId: vendor.id, orderId, type: "LOYALTY_POINTS", to, subject, result });
  return result;
}

export async function sendOrderReactivatedCustomerEmail(order) {
  if (!order.customerEmail) return { ok: false, skipped: true };
  const { subject, html } = await orderReactivatedCustomerEmail({ order });
  const result = await sendViaResend({ to: order.customerEmail, subject, html, fromName: order.vendor.companyName, replyTo: order.vendor.email || undefined });
  await logEmail({ vendorId: order.vendorId, orderId: order.id, type: "STATUS_UPDATE", to: order.customerEmail, subject, result });
  return result;
}

// Aviso a la tienda de que se canceló un pedido (por el cliente o desde su panel), con el motivo. Mismo destinatario y
// mismo interruptor de avisos que el de pedido nuevo. Best-effort.
export async function sendOrderCancelledVendorEmail(order, { by, reason }) {
  const vendor = await prisma.vendor.findUnique({ where: { id: order.vendorId }, select: { email: true, notifyNewOrderEmail: true, user: { select: { email: true } } } });
  if (!vendor?.notifyNewOrderEmail) return { ok: false, skipped: true };
  const to = vendor.email || vendor.user?.email;
  if (!to) return { ok: false, error: "La tienda no tiene correo" };
  const { subject, html } = await orderCancelledVendorEmail({ order, by, reason });
  const result = await sendViaResend({ to, subject, html, fromName: order.vendor.companyName });
  await logEmail({ vendorId: order.vendorId, orderId: order.id, type: "STATUS_UPDATE", to, subject, result });
  return result;
}

// Avisos del ciclo de socios de la API. kind: received | approved | key | rejected. Siempre al correo del socio.
const PARTNER_TEMPLATES = { received: partnerApplicationReceivedEmail, approved: partnerApprovedEmail, key: partnerKeyChangedEmail, rejected: partnerRejectedEmail };
export async function sendPartnerNoticeEmail(kind, to, data) {
  if (!to) return { ok: false, error: "Sin correo" };
  const { subject, html } = await PARTNER_TEMPLATES[kind](data);
  const result = await sendViaResend({ to, subject, html });
  await logEmail({ vendorId: null, orderId: null, type: "PARTNER_NOTICE", to, subject, result });
  return result;
}

// Best-effort: disparado inmediatamente al cambiar el estado (no batch/cron).
export async function sendOrderStatusEmail(order) {
  if (!order.customerEmail) return;
  if (!(await storeEmailsAllowed(order.vendorId))) return PLAN_SKIPPED;
  const { subject, html } = await statusUpdateEmail(order);
  const result = await sendViaResend({ to: order.customerEmail, subject, html, fromName: order.vendor.companyName });
  await logEmail({ vendorId: order.vendorId, orderId: order.id, type: "STATUS_UPDATE", to: order.customerEmail, subject, result });
  return result;
}

// Correo al cliente que intentó cancelar un pedido que la tienda ya empezó a atender: le dice qué pedido es y cómo contactar a la
// tienda. Devuelve true si salió. Tipo STATUS_UPDATE (informativo, no cuenta contra el límite de correos manuales de la tienda).
export async function sendOrderCancelHelpEmail(order) {
  if (!order.customerEmail) return false;
  if (!(await storeEmailsAllowed(order.vendorId))) return false;
  const { subject, html } = await orderCancelHelpEmail(order);
  const result = await sendViaResend({ to: order.customerEmail, subject, html, fromName: order.vendor.companyName });
  await logEmail({ vendorId: order.vendorId, orderId: order.id, type: "STATUS_UPDATE", to: order.customerEmail, subject, result });
  return result?.ok !== false;
}

// Agradecimiento por la compra con el enlace para reseñar (services/reviewInvitations.service.js). Devuelve el resultado: el caller
// decide si el envío salió. Va en nombre de la tienda y respeta el plan (correos a clientes).
export async function sendReviewInvitationEmail({ to, vendorId, orderId, vendorName, ...data }) {
  const { subject, html } = await reviewInvitationEmail({ vendorName, ...data });
  const result = await sendViaResend({ to, subject, html, fromName: vendorName });
  await logEmail({ vendorId, orderId, type: "REVIEW_INVITATION", to, subject, result });
  return result;
}

// Envío manual: acá SÍ importa el resultado — el caller (controller) decide
// si contarlo contra el límite mensual y qué responder al vendedor.
export async function sendManualOrderEmail({ order, vendorName, subject, message }) {
  if (!(await storeEmailsAllowed(order.vendorId))) return PLAN_SKIPPED;
  const { subject: finalSubject, html } = await vendorMessageEmail({ order, subject, message });
  const result = await sendViaResend({ to: order.customerEmail, subject: finalSubject, html, fromName: vendorName });
  await logEmail({ vendorId: order.vendorId, orderId: order.id, type: "MANUAL", to: order.customerEmail, subject: finalSubject, result });
  return result;
}

// Best-effort (Bloque 183) — el usuario de sistema igual puede entrar sin
// haber leído este correo (la propia pantalla de login lo guía si hace
// falta crear la contraseña), así que un fallo acá nunca debe bloquear la
// creación del usuario en createMyStaff.
export async function sendVendorStaffInviteEmail(user, vendorName, extra = {}) {
  const { subject, html } = await vendorStaffInviteEmail(user, vendorName, extra);
  const result = await sendViaResend({ to: user.email, subject, html });
  await logEmail({ vendorId: null, orderId: null, type: "VENDOR_STAFF_INVITE", to: user.email, subject, result });
  return result;
}

// Pedido con el código de un agente que no se pudo avisar por WhatsApp (o no llegó en horas).
export async function sendAgentOrderEmail(user, vendorName, data) {
  const { subject, html } = await agentOrderEmail(user, vendorName, data);
  const result = await sendViaResend({ to: user.email, subject, html });
  await logEmail({ vendorId: null, orderId: null, type: "VENDOR_STAFF_INVITE", to: user.email, subject, result });
  return result;
}

// Firma a distancia: el cliente recibe el enlace para firmar el documento de su compra.
export async function sendInvoiceSignatureRequestEmail({ to, vendorId, ...data }) {
  const { subject, html } = await invoiceSignatureRequestEmail(data);
  const result = await sendViaResend({ to, subject, html, fromName: data.vendorName });
  await logEmail({ vendorId, orderId: null, type: "INVOICE_SIGNATURE_REQUEST", to, subject, result });
  return result;
}

// Programa de agentes de ventas: un agente pidió trabajar con la tienda (al correo de la tienda) y la tienda respondió (al agente).
export async function sendAgentRequestEmail({ vendorId, agentName, agentCode, message }) {
  const vendor = await prisma.vendor.findUnique({ where: { id: vendorId }, select: { companyName: true, email: true, user: { select: { email: true } } } });
  const to = vendor?.email || vendor?.user?.email;
  if (!to) return { ok: false, error: "La tienda no tiene correo" };
  const { subject, html } = await agentRequestEmail({ vendorName: vendor.companyName, agentName, agentCode, message });
  const result = await sendViaResend({ to, subject, html });
  await logEmail({ vendorId, orderId: null, type: "AGENT_PROGRAM", to, subject, result });
  return result;
}

export async function sendAgentPayoutRequestEmail({ vendorId, ...data }) {
  const vendor = await prisma.vendor.findUnique({ where: { id: vendorId }, select: { companyName: true, email: true, user: { select: { email: true } } } });
  const to = vendor?.email || vendor?.user?.email;
  if (!to) return { ok: false, error: "La tienda no tiene correo" };
  const { subject, html } = await agentPayoutRequestEmail({ vendorName: vendor.companyName, ...data });
  const result = await sendViaResend({ to, subject, html });
  await logEmail({ vendorId, orderId: null, type: "AGENT_PROGRAM", to, subject, result });
  return result;
}

export async function sendAgentPayoutResolvedEmail(user, data) {
  const { subject, html } = await agentPayoutResolvedEmail(user, data);
  const result = await sendViaResend({ to: user.email, subject, html });
  await logEmail({ vendorId: null, orderId: null, type: "AGENT_PROGRAM", to: user.email, subject, result });
  return result;
}

export async function sendAgentMembershipEmail(user, data) {
  const { subject, html } = await agentMembershipEmail(user, data);
  const result = await sendViaResend({ to: user.email, subject, html });
  await logEmail({ vendorId: null, orderId: null, type: "AGENT_PROGRAM", to: user.email, subject, result });
  return result;
}

// Solicitud de pago de un usuario del equipo: va al correo de la tienda, siempre (es dinero, no se puede apagar).
export async function sendStaffPayoutRequestEmail({ vendorId, staffName, amountLabel }) {
  const vendor = await prisma.vendor.findUnique({ where: { id: vendorId }, select: { companyName: true, email: true, user: { select: { email: true } } } });
  const to = vendor?.email || vendor?.user?.email;
  if (!to) return { ok: false, error: "La tienda no tiene correo" };
  const { subject, html } = await staffPayoutRequestEmail({ vendorName: vendor.companyName, staffName, amountLabel });
  const result = await sendViaResend({ to, subject, html });
  await logEmail({ vendorId, orderId: null, type: "VENDOR_STAFF_INVITE", to, subject, result });
  return result;
}

// La tienda pagó o rechazó la solicitud: se le avisa a la persona.
export async function sendStaffPayoutResolvedEmail(user, vendorName, outcome) {
  const { subject, html } = await staffPayoutResolvedEmail(user, vendorName, outcome);
  const result = await sendViaResend({ to: user.email, subject, html });
  await logEmail({ vendorId: null, orderId: null, type: "VENDOR_STAFF_INVITE", to: user.email, subject, result });
  return result;
}

// La tienda respondió a la solicitud de revisión de datos de un usuario de su equipo.
export async function sendVendorStaffReviewResolvedEmail(user, vendorName, outcome) {
  const { subject, html } = await vendorStaffReviewResolvedEmail(user, vendorName, outcome);
  const result = await sendViaResend({ to: user.email, subject, html });
  await logEmail({ vendorId: null, orderId: null, type: "VENDOR_STAFF_INVITE", to: user.email, subject, result });
  return result;
}

// Aviso al cliente de que su comentario tiene respuesta (de la tienda o del equipo de la plataforma). Best-effort: un fallo de envío
// nunca debe impedir que la respuesta quede publicada.
// `fromStore`: la respuesta la escribió la tienda (correo del plan de pago); la del equipo de la plataforma sale siempre.
export async function sendReviewReplyEmail({ to, vendorId, fromStore = false, ...data }) {
  if (fromStore && !(await storeEmailsAllowed(vendorId))) return PLAN_SKIPPED;
  const { subject, html } = await reviewReplyEmail(data);
  const result = await sendViaResend({ to, subject, html });
  await logEmail({ vendorId: vendorId ?? null, orderId: null, type: "REVIEW_REPLY", to, subject, result });
  return result;
}

// El resultado SÍ importa acá: forgot-password no debe fingir éxito si el
// código nunca pudo salir (el usuario quedaría trabado sin poder resetear).
export async function sendPasswordResetEmail(user, code) {
  const { subject, html } = await passwordResetEmail({ fullName: user.fullName, code });
  const result = await sendViaResend({ to: user.email, subject, html });
  await logEmail({ vendorId: null, orderId: null, type: "PASSWORD_RESET", to: user.email, subject, result });
  return result;
}

// Best-effort (Bloque 16) — un evento del ciclo de verificación/cobro nunca
// debe bloquear la acción del admin que lo disparó (aprobar, generar link,
// confirmar pago) si Resend falla; el estado en DB ya cambió igual.
// Bloque 64 (bug real encontrado al extender esto): mandaba a `vendor.email`
// (contacto público OPCIONAL de la tienda, nunca cargado en esta base —
// confirmado en vivo que las 12 tiendas lo tienen null) en vez de
// `vendor.user.email` (el correo de LOGIN de la cuenta, mismo criterio que ya
// usa todo el ciclo de vida del vendedor en Bloque 62) — ningún correo de
// este ciclo se entregó nunca de verdad, silenciosamente. Los callers ahora
// incluyen `user` al pedir el vendor.
export async function sendVerificationUpdateEmail({ vendor, type, title, message, ctaHref }) {
  if (!vendor.user?.email) return;
  const { subject, html } = await verificationUpdateEmail({ type, vendorName: vendor.companyName, title, message, ctaHref });
  const result = await sendViaResend({ to: vendor.user.email, subject, html });
  await logEmail({ vendorId: vendor.id, orderId: null, type: "VERIFICATION_UPDATE", to: vendor.user.email, subject, result });
  return result;
}

// Bloque 64: aviso proactivo (no es un cambio de estado, por eso no pasa por
// notifyVerificationEvent ni deja rastro en la campanita) — mismo criterio
// que sendVendorInactivityReminderEmail (Bloque 62): email-only, best-effort,
// se re-envía siempre desde verificationPayment.job.js cuando corresponda.
export async function sendVerificationPaymentReminderEmail(vendor, daysUntilDue) {
  if (!vendor.user?.email) return { ok: false, error: "Sin correo de cuenta" };
  // Bloque 150: el CTA ya no apunta directo a /vendedor/pago-manual (esa
  // página es solo para CUP) — ahora el recordatorio también cubre CARD
  // (pago único de N meses, sin renovación automática) — "Verificación y
  // plan" (VendorVerification.jsx) es la pantalla correcta para los 2, ya
  // muestra lo que corresponda según el método que la tienda tenga elegido.
  const { subject, html } = await verificationUpdateEmail({
    type: "VERIFICATION_PAYMENT_REMINDER",
    vendorName: vendor.companyName,
    title: "Tu pago de suscripción vence pronto",
    // El nombre del plan sale de la base (antes decía "Plan Business" fijo).
    message: `Tu suscripción del plan ${await planDisplayName(vendor.planType ?? (await getTrialPlanKey()))} vence en ${daysUntilDue} días. Renueva desde tu panel para no perder la insignia de verificación.`,
    ctaHref: `${env.frontendUrl}/vendedor/verificacion`,
  });
  const result = await sendViaResend({ to: vendor.user.email, subject, html });
  await logEmail({ vendorId: vendor.id, orderId: null, type: "VERIFICATION_PAYMENT_REMINDER", to: vendor.user.email, subject, result });
  return result;
}

// Avisos del cobro de un plan sin insignia (planBilling.service.js): fecha de cobro, vencimiento, pedidos pausados y
// suspensión por falta de pago. Llevan a Suscripción, donde se paga.
// stage (start, before, due, after, suspended) elige el sello: antes los cinco pasos llegaban con el mismo asunto
// "Pago de tu plan: Tienda" y el mismo sello ámbar, y en la bandeja no se distinguía un recordatorio de una suspensión.
// El asunto es el propio título del paso. Sin stage queda el sello genérico de PLAN_BILLING_NOTICE.
export async function sendPlanBillingEmail(vendor, { title, message, stage, badge, ctaHref, ctaLabel = "Pagar mi plan" }) {
  if (!vendor.user?.email) return { ok: false, error: "Sin correo de cuenta" };
  const { subject, html } = await verificationUpdateEmail({
    type: "PLAN_BILLING_NOTICE",
    vendorName: vendor.companyName,
    title,
    message,
    subject: title ? `${title}: ${vendor.companyName}` : undefined,
    badge: badge ?? PLAN_BILLING_BADGE[stage],
    ctaLabel,
    ctaHref: ctaHref ?? `${env.frontendUrl}/vendedor/verificacion`,
  });
  const result = await sendViaResend({ to: vendor.user.email, subject, html });
  await logEmail({ vendorId: vendor.id, orderId: null, type: "PLAN_BILLING_NOTICE", to: vendor.user.email, subject, result });
  return result;
}

// Bloque 235 (prueba gratis del Plan Premium): mismo criterio
// EXACTO que sendVerificationPaymentReminderEmail de arriba — aviso
// proactivo, no un cambio de estado, así que email-only, sin pasar por
// notifyVerificationEvent ni dejar rastro en la campanita. Re-enviado desde
// trialExpiry.job.js a los 7/3/1 días antes del vencimiento.
export async function sendTrialExpiringSoonEmail(vendor, daysLeft) {
  if (!vendor.user?.email) return { ok: false, error: "Sin correo de cuenta" };
  // Plan de la prueba (isTrialPlan) y plan al que vuelve (isDefault) desde la base: antes decía "Premium" y "Regular" fijos.
  // Durante la prueba la tienda está en su plan de prueba: se nombra ese, no el que hoy tenga la bandera isTrialPlan (si
  // el admin la movió a otro plan, el correo nombraría uno que la tienda no tiene). La bandera queda de respaldo.
  const defaultKey = await getDefaultPlanKey();
  const trialKey = vendor.planType && vendor.planType !== defaultKey ? vendor.planType : await getTrialPlanKey();
  const trialName = await planDisplayName(trialKey);
  const defaultName = await planDisplayName(defaultKey);
  const { subject, html } = await verificationUpdateEmail({
    type: "TRIAL_EXPIRING_SOON",
    vendorName: vendor.companyName,
    title: `Tu prueba gratis del plan ${trialName} termina pronto`,
    message: `Te quedan ${daysLeft} día${daysLeft === 1 ? "" : "s"} del plan ${trialName} gratis. Si te gustó, activa una suscripción desde tu panel antes de que termine. Si no, tu tienda vuelve al plan ${defaultName} y pierde la insignia de verificación y las funciones del plan ${trialName}.`,
    ctaHref: `${env.frontendUrl}/vendedor/verificacion`,
  });
  const result = await sendViaResend({ to: vendor.user.email, subject, html });
  await logEmail({ vendorId: vendor.id, orderId: null, type: "TRIAL_EXPIRING_SOON", to: vendor.user.email, subject, result });
  return result;
}

// Bloque 29: factura/garantía en PDF — el resultado SÍ importa (el
// controller responde 502 al vendedor si Resend falla, mismo criterio que
// sendManualOrderEmail). Tipo DOCUMENT propio: no cuenta contra el límite
// mensual de emails manuales del Plan Regular, es una necesidad operativa
// básica (mandar el comprobante de una venta ya confirmada), no un extra.
export async function sendDocumentEmail({ to, vendorId, orderId, vendorName, subject, html, filename, pdfBuffer }) {
  if (!(await storeEmailsAllowed(vendorId))) return PLAN_SKIPPED;
  const result = await sendViaResend({ to, subject, html, fromName: vendorName, attachments: [{ filename, content: pdfBuffer }] });
  await logEmail({ vendorId, orderId, type: "DOCUMENT", to, subject, result });
  return result;
}

// Best-effort — igual que sendOrderStatusEmail, disparado inmediatamente al
// cambiar kitchenStatus (ver tables.controller.js), nunca bloquea la
// respuesta al mesero/cocina si el email falla.
export async function sendTableOrderStatusEmail({ to, vendorId, vendorName, tableNumber, kitchenStatus }) {
  if (!to) return;
  if (!(await storeEmailsAllowed(vendorId))) return PLAN_SKIPPED;
  const { subject, html } = await tableOrderStatusEmail({ vendorName, tableNumber, kitchenStatus });
  const result = await sendViaResend({ to, subject, html, fromName: vendorName });
  await logEmail({ vendorId, orderId: null, type: "TABLE_ORDER_STATUS", to, subject, result });
  return result;
}

// El resultado SÍ importa (mismo criterio que sendPasswordResetEmail): sin
// el código en el correo, el segundo paso del login queda trabado.
export async function sendTwoFactorCodeEmail(user, code) {
  const { subject, html } = await twoFactorCodeEmail({ fullName: user.fullName, code });
  const result = await sendViaResend({ to: user.email, subject, html });
  await logEmail({ vendorId: null, orderId: null, type: "TWO_FACTOR_CODE", to: user.email, subject, result });
  return result;
}

// El resultado SÍ importa: sin el código el cambio queda trabado. El código va al correo NUEVO (prueba de que
// se controla esa dirección) y el correo actual recibe un aviso sin código para reconocer un cambio que no pidió.
export async function sendEmailChangeCodeEmail(user, code, newEmail) {
  const { subject, html } = await emailChangeCodeEmail({ fullName: user.fullName, code, newEmail });
  const result = await sendViaResend({ to: newEmail, subject, html });
  await logEmail({ vendorId: null, orderId: null, type: "EMAIL_CHANGE_CODE", to: newEmail, subject, result });
  try {
    const notice = await emailChangeNoticeEmail({ fullName: user.fullName, newEmail });
    const noticeResult = await sendViaResend({ to: user.email, subject: notice.subject, html: notice.html });
    await logEmail({ vendorId: null, orderId: null, type: "EMAIL_CHANGE_CODE", to: user.email, subject: notice.subject, result: noticeResult });
  } catch (err) {
    console.error("[email] aviso de cambio de correo:", err.message);
  }
  return result;
}

// El resultado SÍ importa (mismo criterio que sendPasswordResetEmail/
// sendTwoFactorCodeEmail): sin el código en el correo, el registro queda
// trabado — `user` acá es un objeto plano { fullName, email }, no
// necesariamente un User real (ver PendingRegistration, todavía no existe
// ninguno cuando se manda este correo).
export async function sendRegistrationCodeEmail(user, code) {
  const { subject, html } = await registrationCodeEmail({ fullName: user.fullName, code });
  const result = await sendViaResend({ to: user.email, subject, html });
  await logEmail({ vendorId: null, orderId: null, type: "REGISTRATION_CODE", to: user.email, subject, result });
  return result;
}

// Bloque 47: correo puntual admin -> cliente/tienda (AdminChat.jsx, pestaña
// "Correo directo") — vendorId solo si el destinatario es una tienda, mismo
// EmailLog type MANUAL que sendManualOrderEmail (pedido explícito del bloque).
export async function sendAdminDirectEmail({ to, subject, message, recipientName, vendorId, cta }) {
  const { subject: finalSubject, html } = await adminDirectEmail({ subject, message, recipientName, cta });
  const result = await sendViaResend({ to, subject: finalSubject, html });
  await logEmail({ vendorId: vendorId ?? null, orderId: null, type: "MANUAL", to, subject: finalSubject, result });
  return result;
}

// Correos al admin ya armados (services/adminReports.service.js): aviso de tienda nueva y resumen semanal de la plataforma.
export async function sendAdminReportEmail({ to, subject, html, type, vendorId = null }) {
  const result = await sendViaResend({ to, subject, html });
  await logEmail({ vendorId, orderId: null, type, to, subject, result });
  return result;
}

// --- Tickets de errores visuales -------------------------------------------------------------------------------------------
// Al admin: con la captura adjunta (la ve aunque no abra el panel). "Responder" le escribe directo a quien reportó.
export async function sendSupportTicketAdminEmail({ ticket, code, vendorName, screenshot }) {
  const admin = await prisma.user.findFirst({ where: { role: "ADMIN" }, orderBy: { createdAt: "asc" }, select: { email: true } });
  if (!admin?.email) return { ok: false, error: "Sin admin" };
  const { subject, html } = await supportTicketAdminEmail({ ticket, code, vendorName, hasScreenshot: !!screenshot });
  const attachments = screenshot ? [{ filename: `${code}-captura.webp`, content: screenshot }] : undefined;
  const result = await sendViaResend({ to: admin.email, subject, html, attachments, replyTo: ticket.reporterEmail, fromName: "Reportes de errores" });
  await logEmail({ vendorId: ticket.vendorId, orderId: null, type: "SUPPORT_TICKET", to: admin.email, subject, result });
  return result;
}

async function adminReplyTo() {
  const admin = await prisma.user.findFirst({ where: { role: "ADMIN" }, orderBy: { createdAt: "asc" }, select: { email: true } });
  return admin?.email ?? undefined;
}

// A quien reportó: acuse con el número del ticket.
export async function sendSupportTicketReceiptEmail({ ticket, code, vendorName }) {
  const { subject, html } = await supportTicketReceiptEmail({ ticket, code, vendorName });
  const result = await sendViaResend({ to: ticket.reporterEmail, subject, html, replyTo: await adminReplyTo() });
  await logEmail({ vendorId: ticket.vendorId, orderId: null, type: "SUPPORT_TICKET", to: ticket.reporterEmail, subject, result });
  return result;
}

// A quien reportó: cada respuesta o cambio de estado del admin.
export async function sendSupportTicketUpdateEmail({ ticket, code, body, statusLabel, resolution, closed }) {
  const { subject, html } = await supportTicketUpdateEmail({ ticket, code, body, statusLabel, resolution, closed });
  const result = await sendViaResend({ to: ticket.reporterEmail, subject, html, replyTo: await adminReplyTo() });
  await logEmail({ vendorId: ticket.vendorId, orderId: null, type: "SUPPORT_TICKET", to: ticket.reporterEmail, subject, result });
  return result;
}

// Bloque 48: formulario público de /contacto — el resultado SÍ importa (el
// controller responde error al visitante si Resend falla, mismo criterio
// que sendManualOrderEmail), porque a diferencia de un email best-effort
// disparado después de una acción ya completada, acá el envío ES la acción
// completa: si falla, el mensaje del visitante se pierde sin que nadie del
// equipo se entere.
export async function sendContactMessageEmail({ to, name, email, message }) {
  const { subject, html } = await contactMessageEmail({ name, email, message });
  // "Responder" en el correo le contesta directo a la persona que escribió.
  const result = await sendViaResend({ to, subject, html, fromName: "Formulario de contacto", replyTo: email });
  await logEmail({ vendorId: null, orderId: null, type: "CONTACT_MESSAGE", to, subject, result });
  return result;
}

// --- Bloque 62: ciclo de vida de inactividad de tienda + re-enganche de
// clientes (vendorLifecycle.job.js) — best-effort en los 4, ninguno bloquea
// el job si Resend falla (ya se logueó en EmailLog para verlo en Admin >
// Errores). `vendor` acá siempre viene con `user` incluido (ver el job) —
// el destinatario es el correo de LOGIN de la cuenta (User.email), no
// Vendor.email (contacto público de la tienda): lo que importa es avisarle
// a quien de verdad entra al panel.
// Resumen semanal de la tienda (jobs/weeklyVendorSummary.job.js y el botón del admin): va al correo de la tienda, o al de
// su cuenta si la tienda no tiene uno.
export async function sendVendorWeeklySummaryEmail({ vendor, to, stats, pending, insight, panelPath }) {
  if (!to) return { ok: false, error: "Sin correo de tienda" };
  const { subject, html } = await vendorWeeklySummaryEmail({ vendor, stats, pending, insight, panelPath });
  const result = await sendViaResend({ to, subject, html });
  await logEmail({ vendorId: vendor.id, orderId: null, type: "VENDOR_WEEKLY_SUMMARY", to, subject, result });
  return result;
}

// Bloque 160: último aviso antes de pausar la tienda por inactividad (jobs/vendorLifecycle.job.js). `paragraphs` ya escapados.
export async function sendVendorFinalInactivityEmail(vendor, { subject, title, paragraphs, ctaUrl }) {
  if (!vendor.user?.email) return { ok: false, error: "Sin correo de cuenta" };
  const access = `Para entrar: abre <a href="${storeAccessUrl()}">${esc(storeAccessUrl())}</a> con tu correo <strong>${esc(vendor.user.email)}</strong> y tu contraseña. Si no la recuerdas, la cambias en esa misma pantalla.`;
  const { html } = await moderationNoticeEmail({ fullName: vendor.user.fullName, subject, title, badge: { label: "Último aviso", color: "#8a5a00" }, paragraphs: [...paragraphs, access], cta: { label: "Entrar a mi panel", href: ctaUrl } });
  const result = await sendViaResend({ to: vendor.user.email, subject, html });
  await logEmail({ vendorId: vendor.id, orderId: null, type: "VENDOR_INACTIVITY_REMINDER", to: vendor.user.email, subject, result });
  return result;
}

export async function sendVendorInactivityReminderEmail(vendor, daysInactive) {
  if (!vendor.user?.email) return { ok: false, error: "Sin correo de cuenta" };
  const { subject, html } = await vendorInactivityReminderEmail({ vendor, daysInactive });
  const result = await sendViaResend({ to: vendor.user.email, subject, html });
  await logEmail({ vendorId: vendor.id, orderId: null, type: "VENDOR_INACTIVITY_REMINDER", to: vendor.user.email, subject, result });
  return result;
}

// Cómo entrar a la tienda: al crearla (`welcome`) y a quien no ha vuelto (jobs/vendorAccessGuide.job.js).
export async function sendVendorAccessGuideEmail({ vendor, email, welcome = false, hasProducts = true }) {
  if (!email) return { ok: false, error: "Sin correo de cuenta" };
  const { subject, html } = await vendorAccessGuideEmail({ vendor, email, welcome, hasProducts });
  const result = await sendViaResend({ to: email, subject, html });
  await logEmail({ vendorId: vendor.id, orderId: null, type: "VENDOR_ACCESS_GUIDE", to: email, subject, result });
  return result;
}

// Registro de vendedor sin terminar (jobs/storeSetupReminder.job.js). Sin tienda todavía: vendorId null.
export async function sendStoreSetupReminderEmail(user) {
  const { subject, html } = await storeSetupReminderEmail({ user });
  const result = await sendViaResend({ to: user.email, subject, html });
  await logEmail({ vendorId: null, orderId: null, type: "STORE_SETUP_REMINDER", to: user.email, subject, result });
  return result;
}

// Bloque 194 (pedido explícito — "notificación por correo... sobre bajo
// stock en productos antes que se agoten"): best-effort, disparado por
// lowStock.job.js — mismo criterio que el resto de este archivo, nunca
// bloquea ni revierte nada si el envío falla.
export async function sendLowStockAlertEmail(vendor, products) {
  if (!vendor.user?.email) return { ok: false, error: "Sin correo de cuenta" };
  if (!(await storeEmailsAllowed(vendor.id))) return PLAN_SKIPPED;
  const { subject, html } = await lowStockAlertEmail({ vendor, products });
  const result = await sendViaResend({ to: vendor.user.email, subject, html });
  await logEmail({ vendorId: vendor.id, orderId: null, type: "LOW_STOCK_ALERT", to: vendor.user.email, subject, result });
  return result;
}

// Bloque 198 (pedido explícito — "se enviará un correo a los usuarios que
// ese día tienen que ir y reportar todas las ventas"): un correo por
// usuario de sistema (no por vendedor, a diferencia de sendLowStockAlertEmail)
// — cada quien recibe SU propio total, disparado por
// cashCloseReminder.job.js.
export async function sendCashCloseReminderEmail({ vendor, staffUser, totalSales, currency, frequencyLabel }) {
  if (!staffUser?.email) return { ok: false, error: "Sin correo de cuenta" };
  if (!(await storeEmailsAllowed(vendor.id))) return PLAN_SKIPPED;
  const { subject, html } = await cashCloseReminderEmail({ vendor, staffFullName: staffUser.fullName, totalSales, currency, frequencyLabel });
  const result = await sendViaResend({ to: staffUser.email, subject, html });
  await logEmail({ vendorId: vendor.id, orderId: null, type: "CASH_CLOSE_REMINDER", to: staffUser.email, subject, result });
  return result;
}

export async function sendVendorSuspendedEmail(vendor, reason) {
  if (!vendor.user?.email) return { ok: false, error: "Sin correo de cuenta" };
  const { subject, html } = await vendorSuspendedEmail({ vendor, reason });
  const result = await sendViaResend({ to: vendor.user.email, subject, html });
  await logEmail({ vendorId: vendor.id, orderId: null, type: "VENDOR_SUSPENDED", to: vendor.user.email, subject, result });
  return result;
}

// Feature B — a diferencia del resto de sendVendorXEmail de arriba, estas 3
// no reciben un Vendor (el objetivo puede ser un dueño de venta rápida sin
// tienda) — reciben el User real (vendor.user o CustomerListing.owner) y
// vendorId aparte, solo para el log (null si no hay tienda de por medio).
// Ver fraudReportNotify.service.js para quién llama a cuál.
export async function sendFraudReportEvidenceRequestedEmail(user, vendorId, { targetLabel, message, deadlineDays, ctaUrl, isLastReminder }) {
  const { subject, html } = await fraudReportEvidenceRequestedEmail({ fullName: user.fullName, targetLabel, message, deadlineDays, ctaUrl, isLastReminder });
  const result = await sendViaResend({ to: user.email, subject, html });
  await logEmail({ vendorId, orderId: null, type: "FRAUD_REPORT_EVIDENCE_REQUESTED", to: user.email, subject, result });
  return result;
}

export async function sendFraudReportDismissedEmail(user, vendorId, { targetLabel, ctaUrl }) {
  const { subject, html } = await fraudReportDismissedEmail({ fullName: user.fullName, targetLabel, ctaUrl });
  const result = await sendViaResend({ to: user.email, subject, html });
  await logEmail({ vendorId, orderId: null, type: "FRAUD_REPORT_DISMISSED", to: user.email, subject, result });
  return result;
}

export async function sendFraudReportSuspendedEmail(user, vendorId, { targetLabel, reason }) {
  const { subject, html } = await fraudReportSuspendedEmail({ fullName: user.fullName, targetLabel, reason });
  const result = await sendViaResend({ to: user.email, subject, html });
  await logEmail({ vendorId, orderId: null, type: "FRAUD_REPORT_SUSPENDED", to: user.email, subject, result });
  return result;
}

// Avisos de moderación (ver templates/moderationNotice.js y lib/moderation.js).
export async function sendModerationEmail({ to, fullName, vendorId = null, subject, title, badge, paragraphs, note, cta }) {
  if (!to) return { ok: false, error: "Sin correo" };
  const { html } = await moderationNoticeEmail({ fullName, subject, title, badge, paragraphs, note, cta });
  const result = await sendViaResend({ to, subject, html });
  await logEmail({ vendorId, orderId: null, type: "FRAUD_MODERATION", to, subject, result });
  return result;
}

export async function sendVendorReactivatedEmail(vendor, reason) {
  if (!vendor.user?.email) return { ok: false, error: "Sin correo de cuenta" };
  const { subject, html } = await vendorReactivatedEmail({ vendor, reason });
  const result = await sendViaResend({ to: vendor.user.email, subject, html });
  await logEmail({ vendorId: vendor.id, orderId: null, type: "VENDOR_REACTIVATED", to: vendor.user.email, subject, result });
  return result;
}

// A diferencia de los 3 de arriba, el destinatario es el CLIENTE (no el
// vendedor) — `fromName` firma el correo como la tienda, mismo criterio que
// sendOrderConfirmationEmail/sendManualOrderEmail.
export async function sendVendorWinbackEmail({ customer, vendor, offers, unsubscribeUrl }) {
  if (!customer.email) return { ok: false, error: "Cliente sin correo" };
  if (!(await storeEmailsAllowed(vendor.id))) return PLAN_SKIPPED;
  const { subject, html } = await vendorWinbackEmail({ customer, vendor, offers, unsubscribeUrl });
  const result = await sendViaResend({ to: customer.email, subject, html, fromName: vendor.companyName });
  await logEmail({ vendorId: vendor.id, orderId: null, type: "VENDOR_WINBACK", to: customer.email, subject, result });
  return result;
}

// Bloque 211 (auto-eliminación de cuenta, 30 días de gracia) — los 4
// destinos de "a dónde volver a entrar" según el rol de la cuenta, mismo
// criterio que loginPathFor en el frontend (Header.jsx/Account.jsx).
function accountUrlFor(role) {
  if (role === "VENDOR" || role === "VENDOR_STAFF") return `${env.frontendUrl}/vendedor`;
  return `${env.frontendUrl}/cuenta`;
}

export async function sendAccountDeletionRequestedEmail(user, scheduledFor) {
  if (!user.email) return { ok: false, error: "Sin correo de cuenta" };
  const { subject, html } = await accountDeletionEmail({
    type: "REQUESTED",
    fullName: user.fullName,
    scheduledFor,
    accountUrl: accountUrlFor(user.role),
  });
  const result = await sendViaResend({ to: user.email, subject, html });
  await logEmail({ vendorId: null, orderId: null, type: "ACCOUNT_DELETION_REQUESTED", to: user.email, subject, result });
  return result;
}

export async function sendAccountDeletionReminderEmail(user, scheduledFor) {
  if (!user.email) return { ok: false, error: "Sin correo de cuenta" };
  const { subject, html } = await accountDeletionEmail({
    type: "REMINDER_7_DAYS",
    fullName: user.fullName,
    scheduledFor,
    accountUrl: accountUrlFor(user.role),
  });
  const result = await sendViaResend({ to: user.email, subject, html });
  await logEmail({ vendorId: null, orderId: null, type: "ACCOUNT_DELETION_REMINDER", to: user.email, subject, result });
  return result;
}

export async function sendAccountDeletionReactivatedEmail(user) {
  if (!user.email) return { ok: false, error: "Sin correo de cuenta" };
  const { subject, html } = await accountDeletionEmail({
    type: "REACTIVATED",
    fullName: user.fullName,
    accountUrl: accountUrlFor(user.role),
  });
  const result = await sendViaResend({ to: user.email, subject, html });
  await logEmail({ vendorId: null, orderId: null, type: "ACCOUNT_DELETION_REACTIVATED", to: user.email, subject, result });
  return result;
}

// Se manda a la dirección REAL antes de que finalizeUserDeletion() la
// reescriba por la anonimizada — el llamador (accountDeletion.job.js) tiene
// que invocar esto ANTES, nunca después.
export async function sendAccountDeletionCompletedEmail(user) {
  if (!user.email) return { ok: false, error: "Sin correo de cuenta" };
  const { subject, html } = await accountDeletionEmail({ type: "COMPLETED", fullName: user.fullName });
  const result = await sendViaResend({ to: user.email, subject, html });
  await logEmail({ vendorId: null, orderId: null, type: "ACCOUNT_DELETION_COMPLETED", to: user.email, subject, result });
  return result;
}

// Recordatorios automáticos al cliente (jobs/customerReminders.job.js). Salen con el nombre de la tienda.
// Bloque 160: lo que le interesa al cliente (lib/growthNotices.js y jobs/customerReminders.job.js). La reposición la pidió él;
// la bajada de precio de un favorito es una promoción: quien las llama mira User.marketingEmails y el tope de 3 días.
export async function sendRestockEmail({ customer, vendor, product, url }) {
  if (!customer.email) return { ok: false, error: "Cliente sin correo" };
  const { subject, html } = await restockEmail({ customer, vendor, product, url });
  const result = await sendViaResend({ to: customer.email, subject, html, fromName: vendor.companyName });
  await logEmail({ vendorId: vendor.id, orderId: null, type: "STORE_REMINDER", to: customer.email, subject, result });
  return result;
}

export async function sendPriceDropEmail({ customer, vendor, product, url, unsubscribeUrl }) {
  if (!customer.email) return { ok: false, error: "Cliente sin correo" };
  const { subject, html } = await priceDropEmail({ customer, vendor, product, url, unsubscribeUrl });
  const result = await sendViaResend({ to: customer.email, subject, html, fromName: vendor.companyName });
  await logEmail({ vendorId: vendor.id, orderId: null, type: "STORE_REMINDER", to: customer.email, subject, result });
  return result;
}

export async function sendCartOfferEmail({ customer, vendor, product, percent, code, expiresAt, unsubscribeUrl }) {
  if (!customer.email) return { ok: false, error: "Cliente sin correo" };
  if (!(await storeEmailsAllowed(vendor.id))) return PLAN_SKIPPED;
  const { subject, html } = await cartOfferEmail({ customer, vendor, product, percent, code, expiresAt, unsubscribeUrl });
  const result = await sendViaResend({ to: customer.email, subject, html, fromName: vendor.companyName });
  await logEmail({ vendorId: vendor.id, orderId: null, type: "CART_REMINDER", to: customer.email, subject, result });
  return result;
}

export async function sendCartReminderEmail({ customer, vendor, items, points, unsubscribeUrl }) {
  if (!customer.email) return { ok: false, error: "Cliente sin correo" };
  if (!(await storeEmailsAllowed(vendor.id))) return PLAN_SKIPPED;
  const { subject, html } = await cartReminderEmail({ customer, vendor, items, points, unsubscribeUrl });
  const result = await sendViaResend({ to: customer.email, subject, html, fromName: vendor.companyName });
  await logEmail({ vendorId: vendor.id, orderId: null, type: "CART_REMINDER", to: customer.email, subject, result });
  return result;
}

export async function sendStoreReminderEmail({ customer, vendor, points, offer, unsubscribeUrl }) {
  if (!customer.email) return { ok: false, error: "Cliente sin correo" };
  if (!(await storeEmailsAllowed(vendor.id))) return PLAN_SKIPPED;
  const { subject, html } = await storeReminderEmail({ customer, vendor, points, offer, unsubscribeUrl });
  const result = await sendViaResend({ to: customer.email, subject, html, fromName: vendor.companyName });
  await logEmail({ vendorId: vendor.id, orderId: null, type: "STORE_REMINDER", to: customer.email, subject, result });
  return result;
}
