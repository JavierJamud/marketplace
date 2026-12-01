import { prisma } from "../lib/prisma.js";
import { enqueueDirect, PRIORITY_CODE } from "../whatsapp/outbox.js";
import { normalizePhone, samePhone, sameWhatsappPhone } from "../whatsapp/phone.js";
import { supportAccessAlreadyText, supportApprovedText, supportRejectedText, supportUnclearText } from "../whatsapp/templates.js";
import { SUPPORT_REQUEST_DAYS, supportStatus } from "../lib/supportAccess.js";
import { approvePending, rejectPending } from "../lib/supportDecision.js";
import { understandSupportReply } from "../lib/supportReplyIntent.js";

// La tienda contesta por WhatsApp a la solicitud de soporte (el mensaje sale de lib/notify.js, tipo SUPPORT_ACCESS): CONFIRMAR
// da el acceso y RECHAZAR lo niega, sin entrar al panel. Solo cuenta lo que llega del WhatsApp que la tienda confirmó. Si la
// respuesta no se entiende se le pide que escriba una de las dos palabras; si ya se había decidido (por ejemplo en el panel),
// se le dice cómo quedó. Todo lo demás que alguien escriba al número no es asunto de este servicio: devuelve false.
const RECENT_DAYS = 3; // una respuesta tardía a una solicitud ya resuelta todavía se contesta
const MAX_UNCLEAR_PER_HOUR = 4; // "no entendí": nadie puede usar esto para llenar un chat
const MAX_REPLIES_PER_HOUR = 12;

const reply = (phone, vendor, body, kind = "support") =>
  enqueueDirect({ phone, kind, audience: "VENDOR", vendorId: vendor.id, body, priority: PRIORITY_CODE, ttlMs: 30 * 60 * 1000 });

// Solicitudes recientes de tiendas cuyo WhatsApp confirmado es el de quien escribe.
async function accessesOf({ phone, lid, isContact, now }) {
  const since = new Date(now.getTime() - Math.max(SUPPORT_REQUEST_DAYS, RECENT_DAYS) * 86_400_000);
  const rows = await prisma.supportAccess.findMany({
    where: { requestedAt: { gt: since }, vendor: { deletedAt: null, whatsappVerifiedPhone: { not: null } } },
    orderBy: { requestedAt: "desc" },
    include: { vendor: { select: { id: true, companyName: true, userId: true, whatsapp: true, whatsappVerifiedPhone: true } } },
  });
  const mine = [];
  for (const row of rows) {
    const verified = row.vendor.whatsappVerifiedPhone;
    // El número confirmado tiene que seguir siendo el de la tienda: si lo cambió, el permiso no pasa al número viejo.
    if (!samePhone(verified, row.vendor.whatsapp)) continue;
    let same = !!phone && sameWhatsappPhone(phone, verified);
    if (!same && !phone && lid && isContact) same = await isContact(verified, lid).catch(() => false);
    if (same) mine.push(row);
  }
  return mine;
}

// `phone` es el de quien escribe (null si WhatsApp solo dio su id interno `lid`). Devuelve true si el mensaje era para esto.
export async function handleSupportReply({ text, phone: raw = null, lid = null, isContact = null, now = new Date() }) {
  const phone = normalizePhone(raw);
  if (!phone && !lid) return false;
  const intent = understandSupportReply(text);
  const mine = await accessesOf({ phone, lid, isContact, now });
  if (!mine.length) return false;
  // Para responderle hace falta su número; con solo el id interno no se puede escribir.
  const to = phone ?? normalizePhone(mine[0].vendor.whatsappVerifiedPhone);
  const pending = mine.filter((r) => supportStatus(r, now.getTime()) === "PENDING");

  if (pending.length) {
    if (!intent) {
      const recent = await prisma.whatsappMessage.count({ where: { phone: to, kind: "support-unclear", createdAt: { gt: new Date(now.getTime() - 3_600_000) } } });
      if (recent < MAX_UNCLEAR_PER_HOUR) await reply(to, pending[0].vendor, supportUnclearText(), "support-unclear");
      return true;
    }
    for (const row of pending) {
      const args = { vendor: row.vendor, row, actorId: row.vendor.userId, via: "WHATSAPP" };
      const done = intent === "confirm" ? await approvePending(args) : await rejectPending(args);
      if (done.ok) {
        await reply(to, row.vendor, intent === "confirm" ? supportApprovedText({ expiresAt: done.expiresAt }) : supportRejectedText());
      } else {
        // Se decidió entre medias (en el panel, por ejemplo): se le dice cómo quedó.
        const fresh = await prisma.supportAccess.findUnique({ where: { id: row.id } });
        await reply(to, row.vendor, supportAccessAlreadyText({ row: fresh, now }));
      }
    }
    return true;
  }

  // Sin solicitud pendiente: solo se contesta a quien responde algo claro a una solicitud del equipo de los últimos días.
  if (!intent) return false;
  const recentRequest = mine.find((r) => r.requestedById && now.getTime() - r.requestedAt.getTime() < RECENT_DAYS * 86_400_000);
  if (!recentRequest) return false;
  const recent = await prisma.whatsappMessage.count({ where: { phone: to, kind: "support", createdAt: { gt: new Date(now.getTime() - 3_600_000) } } });
  if (recent < MAX_REPLIES_PER_HOUR) await reply(to, recentRequest.vendor, supportAccessAlreadyText({ row: recentRequest, now }));
  return true;
}
