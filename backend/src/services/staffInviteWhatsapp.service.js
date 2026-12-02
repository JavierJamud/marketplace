import { prisma } from "../lib/prisma.js";
import { enqueueDirect, PRIORITY_CODE } from "../whatsapp/outbox.js";
import { normalizePhone, sameWhatsappPhone } from "../whatsapp/phone.js";
import { staffInviteDeclinedText, staffInviteUnclearText, verifiedReplyText } from "../whatsapp/templates.js";
import { understandSupportReply } from "../lib/supportReplyIntent.js";

// Confirmar el WhatsApp de un usuario nuevo: la tienda pide el mensaje, la plataforma le escribe a ese número UNA vez y la
// persona solo responde ACEPTAR o RECHAZAR (en palabras sueltas, con tildes o errores de escritura, como en soporte).
// Si acepta, el número queda comprobado para crear al usuario. Todo lo demás que alguien escriba no es asunto de este servicio.
const MAX_UNCLEAR_PER_HOUR = 3;

const reply = (phone, row, body, kind = "verify") =>
  enqueueDirect({ phone, kind, audience: "VENDOR", userId: row.userId, vendorId: row.vendorId, body, priority: PRIORITY_CODE, ttlMs: 15 * 60 * 1000 });

// Devuelve true si el mensaje era la respuesta a una de estas confirmaciones pendientes.
export async function handleStaffInviteReply({ text, phone: raw = null, lid = null, isContact = null, now = new Date() }) {
  const phone = normalizePhone(raw);
  if (!phone && !lid) return false;
  const pending = await prisma.whatsappVerification.findMany({
    where: { target: "STAFF_INVITE", mode: "ASK", consumedAt: null, declinedAt: null, verifiedAt: null, expiresAt: { gt: now } },
    orderBy: { createdAt: "desc" },
    take: 20,
  });
  let row = null;
  for (const r of pending) {
    let same = !!phone && sameWhatsappPhone(phone, r.phone);
    if (!same && !phone && lid && isContact) same = await isContact(r.phone, lid).catch(() => false);
    if (same) {
      row = r;
      break;
    }
  }
  if (!row) return false;
  const to = phone ?? normalizePhone(row.phone);
  const intent = understandSupportReply(text);

  if (!intent) {
    const recent = await prisma.whatsappMessage.count({ where: { phone: to, kind: "verify-unclear", createdAt: { gt: new Date(now.getTime() - 3_600_000) } } });
    if (recent < MAX_UNCLEAR_PER_HOUR) await reply(to, row, staffInviteUnclearText(), "verify-unclear");
    return true;
  }
  // updateMany con consumedAt nulo: si la respuesta llega dos veces, solo una cuenta.
  const claimed = await prisma.whatsappVerification.updateMany({
    where: { id: row.id, consumedAt: null },
    data: intent === "confirm" ? { consumedAt: now, verifiedAt: now, fromPhone: null } : { consumedAt: now, declinedAt: now },
  });
  if (!claimed.count) return true;
  if (intent === "confirm") {
    const vendor = row.vendorId ? await prisma.vendor.findUnique({ where: { id: row.vendorId }, select: { companyName: true } }) : null;
    await reply(to, row, verifiedReplyText({ target: "STAFF_INVITE", storeName: vendor?.companyName }));
  } else {
    await reply(to, row, staffInviteDeclinedText());
  }
  return true;
}
