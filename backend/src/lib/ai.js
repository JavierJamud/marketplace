import { AppError } from "../utils/AppError.js";
import { getBrandSettings } from "../controllers/settings.controller.js";
import { PROMPTS, searchQueryCorrectionPrompt } from "./aiPrompts.js";
import { getAiConnection, noteAudio, noteFailure, noteSuccess } from "./aiConnection.js";
import { redactForAi, redactMessages } from "./aiPrivacy.js";
import { buildChatMessages, createFinalTextStreamer, parseChatJson } from "./aiStream.js";
import { chatCompletion, transcribe } from "./zeudin.js";

// Único punto de entrada de la IA en todo el backend: cada función de Baznova pide aquí lo que necesita y aquí se habla con
// ZeuDin IA. La IA solo devuelve texto; quien la llama lo valida, y ninguna respuesta aprueba pagos ni cambia permisos.

const MAX_TOKENS = 1500;

// `feature` identifica la función en el registro.
async function call(feature, run, { timeoutMs } = {}) {
  const connection = await getAiConnection();
  if (!connection) throw new AppError("La IA no está disponible en este momento. Prueba de nuevo en unos minutos.", 503);
  const start = Date.now();
  try {
    const { text, meta } = await run({ ...connection, timeoutMs });
    console.log(`[ia] ${feature} bien modelo=${meta.model ?? "?"} intentos=${meta.attempts ?? "?"} ${Date.now() - start}ms`);
    void noteSuccess().catch(() => {});
    return text;
  } catch (err) {
    console.error(`[ia] ${feature} falló ${Date.now() - start}ms`, JSON.stringify(err.internal ?? { detail: err.message }));
    void noteFailure(err, { timeoutMs }).catch(() => {});
    throw err;
  }
}

const ask = (feature, prompt, { temperature = 0.8, timeoutMs } = {}) =>
  call(feature, (c) => chatCompletion({ ...c, messages: [{ role: "user", content: redactForAi(prompt) }], temperature, maxTokens: MAX_TOKENS }), { timeoutMs });

export async function generateDescription(kind, context) {
  const { siteName } = await getBrandSettings();
  const text = await ask(`texto:${kind}`, (PROMPTS[kind] ?? PROMPTS.product)({ ...context, siteName }));
  if (kind === "store") return fitToLimit(text, STORE_DESCRIPTION_MAX);
  if (kind === "listing") return fitToLimit(text, LISTING_AI_MAX);
  return text;
}

// La descripción de la tienda tiene un tope de caracteres para que quepa entera en su encabezado: si la IA se pasa, se corta en
// la última oración (o palabra) completa que entre.
export const STORE_DESCRIPTION_MAX = 200;
const LISTING_AI_MAX = 600;
function fitToLimit(text, max) {
  const clean = String(text ?? "").trim();
  if (clean.length <= max) return clean;
  const cut = clean.slice(0, max);
  const sentence = Math.max(cut.lastIndexOf(". "), cut.lastIndexOf("! "), cut.lastIndexOf("? "));
  if (sentence > max * 0.4) return cut.slice(0, sentence + 1).trim();
  return cut.replace(/\s+\S*$/, "").replace(/[,;:\s]+$/, "") + ".";
}

// Texto libre (resúmenes, análisis, borradores): quien lo pide revisa el formato.
export const generateRawText = (prompt) => ask("texto", prompt);

// Igual, pero escribiendo en vivo: `onDelta(trozo)` recibe el texto según llega y `onReset()` avisa que lo ya escrito se
// descarta porque la respuesta se cortó.
export async function streamRawText(prompt, { onDelta, onReset } = {}) {
  let emitted = false;
  try {
    return await call("asistente", (c) =>
      chatCompletion({
        ...c,
        messages: [{ role: "user", content: redactForAi(prompt) }],
        temperature: 0.4,
        maxTokens: MAX_TOKENS,
        onDelta: (piece) => {
          emitted = true;
          onDelta?.(piece);
        },
      })
    );
  } catch (err) {
    if (emitted) onReset?.();
    throw err;
  }
}

// Corrige una búsqueda sin resultados. Nunca lanza: sin IA la búsqueda sigue con la similitud de la base. Espera poco
// porque hay una persona mirando la pantalla, y recuerda cada corrección 24 h (un bot que rastrea no vuelve a consultar).
const SEARCH_TIMEOUT_MS = 8_000;
const SEARCH_CORRECTION_TTL_MS = 24 * 60 * 60 * 1000;
const searchCorrectionCache = new Map();

export async function correctSearchQuery(rawQuery) {
  const key = String(rawQuery || "").trim().toLowerCase();
  if (key.length < 3 || key.length > 60) return null;
  const cached = searchCorrectionCache.get(key);
  if (cached && Date.now() - cached.at < SEARCH_CORRECTION_TTL_MS) return cached.value;
  try {
    const { siteName } = await getBrandSettings();
    const value = await ask("busqueda", searchQueryCorrectionPrompt(rawQuery, siteName), { timeoutMs: SEARCH_TIMEOUT_MS });
    if (searchCorrectionCache.size > 5000) searchCorrectionCache.clear();
    searchCorrectionCache.set(key, { at: Date.now(), value });
    return value;
  } catch {
    return null;
  }
}

// Entender una búsqueda de los chats que no encontró nada (lib/chatSearchRescue.js). Tampoco lanza.
export async function generateSearchHint(prompt) {
  try {
    return await ask("busqueda-chat", prompt, { timeoutMs: SEARCH_TIMEOUT_MS });
  } catch {
    return null;
  }
}

// Chats de tienda y general. Con `onTextDelta` el texto sale por trozos mientras se genera; `onReset` descarta lo escrito.
export async function chatWithStoreAssistant({ systemParts, history, message, onTextDelta, onReset }) {
  const streamer = onTextDelta ? createFinalTextStreamer(onTextDelta, "text") : null;
  const messages = redactMessages(buildChatMessages({ systemParts, history, message }));
  try {
    const raw = await call("chat", (c) =>
      chatCompletion({ ...c, messages, temperature: 0.2, maxTokens: MAX_TOKENS, json: true, onDelta: streamer ? (piece) => streamer.push(piece) : undefined })
    );
    return parseChatJson(raw);
  } catch (err) {
    if (streamer?.started) onReset?.();
    throw err;
  }
}

// Voz a texto de los chats y del asistente. El audio no se guarda.
export async function transcribeAudio({ audioBuffer, mimeType }) {
  try {
    const text = await call("audio", (c) => transcribe({ ...c, audioBuffer, mimeType }));
    void noteAudio(true).catch(() => {});
    return text;
  } catch (err) {
    if (["no_permission", "model_not_found"].includes(err.kind)) void noteAudio(false).catch(() => {});
    err.message = "No se pudo convertir el audio en texto. Escribe tu mensaje.";
    throw err;
  }
}
