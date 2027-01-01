import { prisma } from "./prisma.js";
import { decryptSecret } from "./crypto.js";
import { env } from "../config/env.js";
import { ZEUDIN_URLS, REQUEST_TIMEOUT_MS, ZeudinError, listModels } from "./zeudin.js";

// La conexión con ZeuDin IA: clave (cifrada en Integration), dirección y último estado conocido. El chat del sitio se
// muestra u oculta según ese estado, sin consultar a la IA en cada visita.

export const AI_INTEGRATION = "zeudin";
// Proveedores anteriores: sus filas siguen guardadas, pero ya no se listan ni se pueden cambiar.
export const RETIRED_INTEGRATIONS = ["gemini", "groq", "nvidia"];

// En el servidor ZeuDin corre al lado: por dentro no se sale a internet.
export const DEFAULT_BASE_URL = env.nodeEnv === "production" ? ZEUDIN_URLS.local : ZEUDIN_URLS.public;
// También se comprueba al usarla: una dirección cambiada a mano en la base no puede llevarse la clave.
export const safeBaseUrl = (url) => (Object.values(ZEUDIN_URLS).includes(url) ? url : DEFAULT_BASE_URL);

export const getAiRow = () => prisma.integration.findUnique({ where: { name: AI_INTEGRATION } });

export function readKey(row) {
  if (!row?.credentialsCiphertext) return null;
  try {
    return decryptSecret({ ciphertext: row.credentialsCiphertext, iv: row.credentialsIv, authTag: row.credentialsAuthTag });
  } catch {
    return null;
  }
}

// null = sin clave, apagada o ilegible.
export async function getAiConnection() {
  const row = await getAiRow();
  const apiKey = row?.isActive ? readKey(row) : null;
  return apiKey ? { apiKey, baseUrl: safeBaseUrl(row.baseUrl) } : null;
}

export async function isAIAvailable() {
  const row = await getAiRow();
  return !!row?.isActive && !["invalid_key", "no_response"].includes(row.checkStatus) && readKey(row) !== null;
}

const FAILURES_TO_HIDE = { live: 3, check: 2 };
let failures = 0;

async function setStatus(checkStatus, data = {}) {
  const { count } = await prisma.integration.updateMany({
    where: { name: AI_INTEGRATION, OR: [{ checkStatus: null }, { checkStatus: { not: checkStatus } }] },
    data: { checkStatus, checkedAt: new Date(), ...data },
  });
  return count > 0;
}

async function keyRejected({ notify }) {
  const changed = await setStatus("invalid_key");
  if (!changed || !notify) return;
  // Import tardío: los avisos cargan el correo y la mitad del backend.
  const { notifyAdminActionNeeded } = await import("./adminNotify.js");
  await notifyAdminActionNeeded("ZeuDin IA rechazó la clave", "La clave de ZeuDin IA no es válida o fue eliminada, así que el chat y las herramientas de IA están ocultos. El resto del sitio funciona con normalidad.\n\nPega una clave nueva en Admin → Configuración → Integraciones.");
}

// Cada pedido real informa cómo le fue: así el estado se entera sin gastar consultas de prueba.
export async function noteSuccess() {
  failures = 0;
  await setStatus("connected");
}

export async function noteFailure(err, { timeoutMs = REQUEST_TIMEOUT_MS } = {}) {
  if (!(err instanceof ZeudinError)) return;
  if (err.kind === "invalid_key") return keyRejected({ notify: true });
  if (!["unavailable", "network", "timeout"].includes(err.kind)) return;
  // Un pedido con un límite más corto que el normal no demuestra que ZeuDin esté caída.
  if (err.kind === "timeout" && timeoutMs < REQUEST_TIMEOUT_MS) return;
  if (++failures >= FAILURES_TO_HIDE.live) await setStatus("no_response");
}

// Si la API acepta o rechaza el audio se aprende con el primer audio real: /models no siempre lo dice.
export async function noteAudio(allowed) {
  const row = await getAiRow();
  if (!row || row.checkInfo?.audio === allowed) return;
  await prisma.integration.update({ where: { id: row.id }, data: { checkInfo: { ...(row.checkInfo ?? {}), audio: allowed } } });
}

// Lee /models (no gasta cupo) y guarda el resultado. `manual`: lo pidió el admin, el estado cambia al primer fallo.
export async function checkConnection({ manual = false } = {}) {
  const connection = await getAiConnection();
  if (!connection) return null;
  try {
    const models = await listModels(connection);
    failures = 0;
    const row = await getAiRow();
    await prisma.integration.update({ where: { id: row.id }, data: { checkStatus: "connected", checkedAt: new Date(), checkInfo: { ...(row.checkInfo ?? {}), models } } });
    return { status: "connected", models };
  } catch (err) {
    console.error("[ia] no respondió /models:", JSON.stringify(err.internal ?? { detail: err.message }));
    if (err.kind === "invalid_key") await keyRejected({ notify: !manual });
    else if (manual || ++failures >= FAILURES_TO_HIDE.check) await setStatus("no_response");
    await prisma.integration.updateMany({ where: { name: AI_INTEGRATION }, data: { checkedAt: new Date() } });
    return { status: err.kind === "invalid_key" ? "invalid_key" : "no_response", error: err };
  }
}
