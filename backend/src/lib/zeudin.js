import { AppError } from "../utils/AppError.js";

// Cliente HTTP de la API de ZeuDin IA (formato OpenAI). Solo lo usan lib/ai.js y la pantalla de Integraciones: ninguna otra
// parte de Baznova habla con un servicio de IA. ZeuDin elige el modelo y ya reintenta con otros hasta 55 segundos, por eso
// aquí hay un límite de 60 y ningún reintento.

export const ZEUDIN_URLS = {
  local: "http://127.0.0.1:4020/api/ai/v1",
  public: "https://www.zeudin.com/api/ai/v1",
};
export const ZEUDIN_MODEL = "zeudin-ai";
export const REQUEST_TIMEOUT_MS = 60_000;

const KIND_BY_STATUS = { 401: "invalid_key", 403: "no_permission", 404: "model_not_found", 413: "too_large", 429: "rate_limited", 502: "interrupted", 503: "unavailable" };

// El mensaje es para la persona; `internal` va solo al registro (errorHandler nunca lo devuelve).
export class ZeudinError extends AppError {
  constructor(kind, internal = {}) {
    super(kind === "too_large" ? "El mensaje es demasiado grande para la IA. Prueba con uno más corto." : "La IA no está disponible en este momento. Prueba de nuevo en unos minutos.", kind === "too_large" ? 413 : 503);
    this.kind = kind;
    this.internal = { kind, ...internal };
  }
}

const hideKey = (text, apiKey) => String(text ?? "").split(apiKey).join("[clave]").replace(/zdn_[\w-]+/g, "[clave]").slice(0, 300);
const metaOf = (res) => ({ model: res.headers.get("x-zeudin-model"), attempts: Number(res.headers.get("x-zeudin-attempts")) || null });

function networkError(err, apiKey, meta) {
  const timedOut = err?.name === "TimeoutError" || err?.name === "AbortError";
  return new ZeudinError(timedOut ? "timeout" : "network", { ...meta, detail: timedOut ? "Se agotó el tiempo de espera." : hideKey(err?.cause?.message || err?.message, apiKey) });
}

async function request({ apiKey, baseUrl, path, method = "POST", json, form, signal }) {
  let res;
  try {
    res = await fetch(`${baseUrl}${path}`, {
      method,
      headers: { Authorization: `Bearer ${apiKey}`, ...(json ? { "Content-Type": "application/json" } : {}) },
      body: json ? JSON.stringify(json) : form,
      // Una redirección llevaría la clave a otra dirección.
      redirect: "error",
      signal,
    });
  } catch (err) {
    throw networkError(err, apiKey);
  }
  if (res.ok) return res;
  const raw = await res.text().catch(() => "");
  let error = null;
  try {
    error = JSON.parse(raw)?.error;
  } catch {
    /* respuesta que no es JSON: queda el texto crudo */
  }
  throw new ZeudinError(KIND_BY_STATUS[res.status] ?? "unavailable", { ...metaOf(res), status: res.status, code: error?.code ?? null, detail: hideKey(error?.message ?? raw, apiKey) });
}

async function readJson(res, apiKey) {
  try {
    return await res.json();
  } catch (err) {
    throw networkError(err, apiKey, metaOf(res));
  }
}

// Algunos modelos escriben su razonamiento entre etiquetas antes de contestar.
const cleanText = (text) => String(text ?? "").replace(/<think>[\s\S]*?<\/think>/gi, "").trim();

export async function listModels({ apiKey, baseUrl, timeoutMs = 15_000 }) {
  const res = await request({ apiKey, baseUrl, path: "/models", method: "GET", signal: AbortSignal.timeout(timeoutMs) });
  const data = await readJson(res, apiKey);
  return (Array.isArray(data?.data) ? data.data : []).map((m) => String(m?.id ?? "")).filter(Boolean);
}

export async function chatCompletion({ apiKey, baseUrl, messages, temperature, maxTokens, json = false, onDelta, timeoutMs = REQUEST_TIMEOUT_MS }) {
  const body = { model: ZEUDIN_MODEL, messages, temperature, max_tokens: maxTokens };
  if (json) body.response_format = { type: "json_object" };
  if (onDelta) body.stream = true;
  const res = await request({ apiKey, baseUrl, path: "/chat/completions", json: body, signal: AbortSignal.timeout(timeoutMs) });
  const meta = metaOf(res);
  const text = cleanText(onDelta ? await readStream(res, { apiKey, meta, onDelta }) : (await readJson(res, apiKey))?.choices?.[0]?.message?.content);
  if (!text) throw new ZeudinError("empty", { ...meta, detail: "La respuesta llegó sin texto." });
  return { text, meta };
}

async function readStream(res, { apiKey, meta, onDelta }) {
  const decoder = new TextDecoder();
  let buffer = "";
  let full = "";
  const handle = (line) => {
    if (!line.startsWith("data:")) return;
    const payload = line.slice(5).trim();
    if (!payload || payload === "[DONE]") return;
    let data;
    try {
      data = JSON.parse(payload);
    } catch {
      return;
    }
    // El error puede llegar como un evento más, con el texto ya empezado.
    if (data.error) throw new ZeudinError("interrupted", { ...meta, code: data.error.code ?? null, detail: hideKey(data.error.message, apiKey) });
    const piece = data.choices?.[0]?.delta?.content ?? "";
    if (!piece) return;
    full += piece;
    onDelta(piece);
  };
  try {
    for await (const chunk of res.body) {
      buffer += decoder.decode(chunk, { stream: true });
      const lines = buffer.split("\n");
      buffer = lines.pop();
      for (const line of lines) handle(line.trim());
    }
    handle(buffer.trim());
  } catch (err) {
    throw err instanceof AppError ? err : networkError(err, apiKey, meta);
  }
  return full;
}

// El navegador siempre manda "audio.webm"; en iPhone el contenido es mp4 y hay servicios que se guían por la extensión.
const AUDIO_EXTENSION = { "audio/webm": "webm", "audio/mp4": "mp4", "audio/x-m4a": "m4a", "audio/m4a": "m4a", "audio/ogg": "ogg", "audio/mpeg": "mp3", "audio/wav": "wav", "audio/x-wav": "wav", "audio/aac": "aac" };

export async function transcribe({ apiKey, baseUrl, audioBuffer, mimeType, timeoutMs = REQUEST_TIMEOUT_MS }) {
  const type = String(mimeType ?? "").split(";")[0].trim().toLowerCase();
  const form = new FormData();
  form.append("file", new Blob([audioBuffer], { type: type || "audio/webm" }), `audio.${AUDIO_EXTENSION[type] ?? "webm"}`);
  form.append("language", "es");
  const res = await request({ apiKey, baseUrl, path: "/audio/transcriptions", form, signal: AbortSignal.timeout(timeoutMs) });
  // Un texto vacío (silencio) es una respuesta válida: la pantalla pide repetir.
  return { text: String((await readJson(res, apiKey))?.text ?? "").trim(), meta: metaOf(res) };
}
