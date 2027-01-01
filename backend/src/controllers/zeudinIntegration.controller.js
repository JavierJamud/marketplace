import { z } from "zod";
import { prisma } from "../lib/prisma.js";
import { AppError } from "../utils/AppError.js";
import { encryptSecret } from "../lib/crypto.js";
import { AI_INTEGRATION, checkConnection, getAiConnection, getAiRow, readKey, safeBaseUrl } from "../lib/aiConnection.js";
import { ZEUDIN_URLS, chatCompletion } from "../lib/zeudin.js";

const PERMISSIONS = [
  { id: "text", label: "Texto", model: "zeudin-ai" },
  { id: "images", label: "Imágenes", model: "zeudin-vision" },
  { id: "code", label: "Código", model: "zeudin-code" },
];

// true = lo tiene, false = no, null = no se sabe todavía. El audio solo se confirma con un audio real si /models no lo dice.
function permissionsOf(info) {
  const models = info?.models;
  if (!models) return [];
  const audio = models.some((id) => /audio|transcri/i.test(id)) ? true : info.audio ?? null;
  return [...PERMISSIONS.map(({ id, label, model }) => ({ id, label, allowed: models.includes(model) })), { id: "audio", label: "Audio a texto", allowed: audio }];
}

// La clave nunca sale completa: solo sus últimos 4 caracteres.
function view(row) {
  const key = readKey(row);
  return {
    id: row?.id ?? null,
    isActive: row?.isActive ?? false,
    keyEnding: key ? key.slice(-4) : null,
    unreadable: !!row?.credentialsCiphertext && !key,
    baseUrl: safeBaseUrl(row?.baseUrl),
    urls: Object.values(ZEUDIN_URLS),
    status: row?.checkStatus ?? null,
    checkedAt: row?.checkedAt ?? null,
    permissions: permissionsOf(row?.checkInfo),
  };
}

export async function getZeudin(_req, res) {
  res.json({ zeudin: view(await getAiRow()) });
}

const saveSchema = z.object({
  apiKey: z.string().trim().regex(/^zdn_[\w-]{8,200}$/, "La clave de ZeuDin IA empieza por zdn_. Cópiala completa.").optional(),
  baseUrl: z.enum(Object.values(ZEUDIN_URLS), { errorMap: () => ({ message: "Esa dirección no es de ZeuDin IA." }) }).optional(),
});

export async function saveZeudin(req, res) {
  const { apiKey, baseUrl } = saveSchema.parse(req.body);
  const existing = await getAiRow();
  if (!apiKey && !existing) throw new AppError("Pega la clave de ZeuDin IA.", 400);

  // Lo que se sabía de la clave o dirección anterior ya no vale.
  const data = { checkStatus: null, checkedAt: null, ...(baseUrl ? { baseUrl } : {}) };
  if (apiKey) {
    const { ciphertext, iv, authTag } = encryptSecret(apiKey);
    Object.assign(data, { credentialsCiphertext: ciphertext, credentialsIv: iv, credentialsAuthTag: authTag });
  }
  if (existing) await prisma.integration.update({ where: { id: existing.id }, data: { ...data, ...(apiKey ? { checkInfo: {} } : {}) } });
  else await prisma.integration.create({ data: { name: AI_INTEGRATION, isActive: true, ...data } });

  await checkConnection({ manual: true });
  res.status(201).json({ zeudin: view(await getAiRow()) });
}

// Prueba en dos pasos: /models (clave y permisos) y un mensaje corto de verdad.
export async function testZeudin(_req, res) {
  const connection = await getAiConnection();
  if (!connection) throw new AppError("Guarda la clave y enciende ZeuDin IA primero.", 400);
  const result = await checkConnection({ manual: true });
  let answered = false;
  if (result?.status === "connected") {
    const start = Date.now();
    try {
      const { meta } = await chatCompletion({ ...connection, messages: [{ role: "user", content: "Responde solo con la palabra: listo" }], temperature: 0, maxTokens: 300 });
      answered = true;
      console.log(`[ia] prueba bien modelo=${meta.model ?? "?"} intentos=${meta.attempts ?? "?"} ${Date.now() - start}ms`);
    } catch (err) {
      console.error("[ia] prueba falló", JSON.stringify(err.internal ?? { detail: err.message }));
      await prisma.integration.updateMany({ where: { name: AI_INTEGRATION }, data: { checkStatus: err.kind === "invalid_key" ? "invalid_key" : "no_response" } });
    }
  }
  res.json({ ok: answered, zeudin: view(await getAiRow()) });
}
