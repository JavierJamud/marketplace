import makeWASocket, {
  Browsers, DisconnectReason, fetchLatestWaWebVersion, isJidBroadcast, isJidGroup, isJidNewsletter, isJidStatusBroadcast,
  isLidUser, isPnUser, jidDecode,
} from "baileys";
import { dbAuthState } from "../authStore.js";
import { digitsOf } from "../phone.js";
import { codeInText } from "../../services/whatsappVerify.service.js";

// Conexión real con WhatsApp como "dispositivo vinculado" (lo mismo que WhatsApp Web), sin navegador.
// Solo envía texto a personas y lee respuestas de texto: nada de grupos, estados ni historial.
// Un mensaje recibido mientras se reconectaba se atiende si trae un código de verificación y es de hace poco.
const LATE_CODE_MS = 15 * 60 * 1000;

// Baileys escribe mucho en su registro; aquí no se guarda nada de eso.
const silent = { level: "silent", child: () => silent, trace() {}, debug() {}, info() {}, warn() {}, error() {}, fatal() {} };

function ignoredJid(jid) {
  return isJidGroup(jid) || isJidBroadcast(jid) || isJidStatusBroadcast(jid) || isJidNewsletter(jid);
}

function textOf(message) {
  return message?.conversation ?? message?.extendedTextMessage?.text ?? "";
}

export function createBaileysDriver({ onQr, onCode, onOpen, onClose, onText }) {
  let sock = null;
  // Cada conexión tiene su número: los eventos de una conexión ya cerrada se ignoran.
  let generation = 0;

  // WhatsApp identifica a algunos contactos con un id interno (LID) en vez del teléfono.
  async function phoneOfSender(key) {
    const candidates = [key.remoteJid, key.remoteJidAlt, key.participant, key.participantAlt].filter(Boolean);
    const direct = candidates.find((jid) => isPnUser(jid));
    if (direct) return `+${jidDecode(direct)?.user}`;
    const lid = candidates.find((jid) => isLidUser(jid));
    if (!lid) return null;
    const pn = await sock?.signalRepository?.lidMapping?.getPNForLID(lid).catch(() => null);
    return pn ? `+${jidDecode(pn)?.user}` : null;
  }

  // Con `pairPhone`, WhatsApp da un código para escribir en el teléfono en vez del QR. Solo cuenta si no hay sesión guardada.
  async function start({ pairPhone = null } = {}) {
    const mine = ++generation;
    let codeAsked = false;
    const { state, saveCreds } = await dbAuthState(silent);
    // La versión de WhatsApp Web cambia seguido; si no se puede consultar, Baileys usa la que trae.
    const latest = await fetchLatestWaWebVersion().catch(() => null);
    sock = makeWASocket({
      auth: state,
      ...(latest?.version ? { version: latest.version } : {}),
      logger: silent,
      browser: Browsers.ubuntu("Chrome"),
      // Si la sesión se marca "en línea", el teléfono de la empresa deja de sonar con los mensajes que entran.
      markOnlineOnConnect: false,
      syncFullHistory: false,
      shouldSyncHistoryMessage: () => false,
      generateHighQualityLinkPreview: false,
      shouldIgnoreJid: ignoredJid,
      getMessage: async () => undefined,
    });
    const current = sock;

    current.ev.on("creds.update", saveCreds);

    current.ev.on("connection.update", (update) => {
      if (mine !== generation) return;
      if (update.qr && !pairPhone) onQr(update.qr);
      // El primer QR indica que WhatsApp ya espera un enlace: ahí se pide el código, uno por conexión. Si falla se cierra y
      // el proceso reintenta.
      if (update.qr && pairPhone && !codeAsked) {
        codeAsked = true;
        current.requestPairingCode(digitsOf(pairPhone))
          .then((code) => { if (mine === generation) onCode(code); })
          .catch((err) => current.end(err));
      }
      if (update.connection === "open") {
        onOpen({ phone: `+${jidDecode(current.user?.id)?.user ?? ""}`, pushName: current.user?.name ?? null });
      }
      if (update.connection === "close") {
        const code = update.lastDisconnect?.error?.output?.statusCode ?? null;
        onClose({ code, loggedOut: code === DisconnectReason.loggedOut });
      }
    });

    current.ev.on("messages.upsert", async ({ type, messages }) => {
      if (mine !== generation) return;
      for (const item of messages) {
        if (item.key?.fromMe || ignoredJid(item.key?.remoteJid)) continue;
        const text = textOf(item.message).trim();
        if (!text) continue;
        const late = type !== "notify";
        if (late && !(codeInText(text) && Date.now() - Number(item.messageTimestamp ?? 0) * 1000 < LATE_CODE_MS)) continue;
        const phone = await phoneOfSender(item.key).catch(() => null);
        // Sin teléfono visible se pasa el id interno: para verificar un número se le pregunta a WhatsApp si es el mismo.
        const lid = [item.key.remoteJid, item.key.remoteJidAlt].find((jid) => jid && isLidUser(jid)) ?? null;
        if (phone || lid) onText({ phone, lid, text });
      }
    });
  }

  // Cierra la conexión sin desvincular: la sesión guardada sigue sirviendo.
  async function stop() {
    generation += 1;
    const current = sock;
    sock = null;
    if (current) await Promise.resolve(current.end(undefined)).catch(() => {});
  }

  // Desvincula: el dispositivo desaparece de "Dispositivos vinculados" en el teléfono.
  async function logout() {
    generation += 1;
    const current = sock;
    sock = null;
    if (current) await current.logout().catch(() => {});
  }

  // El identificador de WhatsApp de un número, o null si ese número no tiene WhatsApp.
  async function resolveJid(phone) {
    const found = await sock.onWhatsApp(phone);
    const hit = found?.find((entry) => entry.exists);
    return hit?.jid ?? null;
  }

  // Antes de cada mensaje se muestra "escribiendo..." un momento, según el largo del texto, como lo haría una persona.
  // Un número que manda textos al instante y sin pausa es lo que WhatsApp toma por un robot de spam.
  async function sendText(jid, text) {
    try {
      await sock.sendPresenceUpdate("composing", jid);
      await new Promise((resolve) => setTimeout(resolve, Math.min(4000, 1000 + String(text).length * 8)));
      await sock.sendPresenceUpdate("paused", jid);
    } catch {
      /* el "escribiendo" es un detalle: si falla, el mensaje sale igual */
    }
    const sent = await sock.sendMessage(jid, { text });
    return sent?.key?.id ?? null;
  }

  // ¿El id interno `lid` es el de ese teléfono?
  async function isContact(phone, lid) {
    const jid = await resolveJid(phone);
    if (!jid) return false;
    const own = isLidUser(jid) ? jid : await sock?.signalRepository?.lidMapping?.getLIDForPN(jid);
    return !!own && jidDecode(own)?.user === jidDecode(lid)?.user;
  }

  return { start, stop, logout, resolveJid, sendText, isContact };
}
