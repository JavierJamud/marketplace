import { z } from "zod";
import { prisma } from "../lib/prisma.js";
import { AppError } from "../utils/AppError.js";
import { encryptSecret, decryptSecret } from "../lib/crypto.js";
import { sendAdminDirectEmail } from "../lib/email.js";
import { AI_INTEGRATION, RETIRED_INTEGRATIONS } from "../lib/aiConnection.js";

// Bloque 25: mismo patrón para CUALQUIER integración con key (Resend,
// Stripe, lo que se agregue después) — primeros 4 + últimos 4 caracteres a
// la vista, el resto puntos suspensivos. Antes solo mostraba los últimos 4;
// mostrar también el prefijo ayuda a distinguir de un vistazo pk_/sk_/whsec_
// sin arriesgar nada del secreto real (4 caracteres al principio de una key
// tipo pk_live_... no alcanzan para reconstruirla).
function maskSecret(plaintext) {
  if (!plaintext) return "";
  if (plaintext.length <= 8) return "•".repeat(plaintext.length);
  const head = plaintext.slice(0, 4);
  const tail = plaintext.slice(-4);
  return `${head}${"·".repeat(Math.max(3, plaintext.length - 8))}${tail}`;
}

// Si la clave guardada no se puede descifrar (se cifró con otra clave maestra, por ejemplo al restaurar un respaldo en otro
// servidor) se trata como "sin clave": antes una sola fila dañada tiraba un error 500 y dejaba sin abrir toda la página de
// integraciones. El listado la marca como `unreadable` para pedir que se vuelva a pegar.
function decryptIntegration(i) {
  if (!i.credentialsCiphertext) return null;
  try {
    return decryptSecret({ ciphertext: i.credentialsCiphertext, iv: i.credentialsIv, authTag: i.credentialsAuthTag });
  } catch {
    console.warn(`[integrations] No se pudo descifrar la clave de "${i.name}": hay que volver a guardarla.`);
    return null;
  }
}

const isUnreadable = (i) => !!i.credentialsCiphertext && decryptIntegration(i) === null;

// Stripe guarda sus 3 credenciales como un único JSON cifrado en la misma
// columna credentialsCiphertext que el resto de las integraciones usa para
// un string plano — así se reutiliza 100% el mecanismo de cifrado/isActive
// ya existente en vez de armar una tabla aparte solo para esta integración.
function parseStripeBlob(decrypted) {
  if (!decrypted) return {};
  try {
    return JSON.parse(decrypted);
  } catch {
    return {};
  }
}

// La clave NUNCA se devuelve completa al frontend — se descifra en memoria
// solo para mostrar una versión enmascarada.
export async function listIntegrations(_req, res) {
  const integrations = await prisma.integration.findMany({ where: { name: { notIn: [AI_INTEGRATION, ...RETIRED_INTEGRATIONS] } }, orderBy: { name: "asc" } });
  res.json({
    integrations: integrations.map((i) => {
      if (i.name === "stripe") {
        const { publishableKey, secretKey, webhookSecret } = parseStripeBlob(decryptIntegration(i));
        return {
          id: i.id,
          name: i.name,
          isActive: i.isActive,
          updatedAt: i.updatedAt,
          unreadable: isUnreadable(i),
          publishableKeyMask: maskSecret(publishableKey),
          secretKeyMask: maskSecret(secretKey),
          webhookSecretMask: maskSecret(webhookSecret),
        };
      }
      return {
        id: i.id,
        name: i.name,
        isActive: i.isActive,
        keyMask: maskSecret(decryptIntegration(i)),
        unreadable: isUnreadable(i),
        fromEmail: i.fromEmail,
        updatedAt: i.updatedAt,
      };
    }),
  });
}

const saveSchema = z.object({
  name: z.string().min(1),
  // Opcional en el update: permite guardar solo un fromEmail nuevo sin tener
  // que volver a pegar la clave si ya existe una integración cargada.
  credential: z.string().min(1).optional(),
  fromEmail: z.string().email().optional().or(z.literal("")),
  isActive: z.boolean().default(true),
});

// Genérico: cualquier integración de UNA sola clave (Resend).
// Stripe usa upsertStripeIntegration (abajo), nunca este endpoint.
export async function upsertIntegration(req, res) {
  const { name, credential, fromEmail, isActive } = saveSchema.parse(req.body);
  if (name === AI_INTEGRATION || RETIRED_INTEGRATIONS.includes(name)) throw new AppError("La IA se configura en la tarjeta ZeuDin IA.", 400);
  if (name === "stripe") throw new AppError("Stripe se guarda desde su propio formulario (3 campos).", 400);

  const existing = await prisma.integration.findUnique({ where: { name } });
  if (!credential && !existing) throw new AppError("Falta la clave.", 400);

  const credentialFields = credential ? encryptSecret(credential) : null;
  const encData = credentialFields
    ? { credentialsCiphertext: credentialFields.ciphertext, credentialsIv: credentialFields.iv, credentialsAuthTag: credentialFields.authTag }
    : {};

  // Bug real reportado en vivo: "upsert()" valida SIEMPRE los dos ramales
  // (update Y create) aunque en runtime solo corra uno — al guardar solo
  // fromEmail/isActive de una integración YA existente (sin key nueva),
  // "encData" queda {} y el ramal "create" (que Prisma valida igual, nunca
  // se iba a ejecutar) queda sin credentialsCiphertext/Iv/AuthTag
  // (obligatorios en el schema) y tira un PrismaClientValidationError antes
  // de tocar la base — 500 aunque el update en sí era perfectamente válido.
  // Se separa en update()/create() explícitos: el guard de arriba
  // ("!credential && !existing" -> error) ya garantiza que si "existing" es
  // falso, "credential" es verdadero, así que el create() siempre tiene sus
  // campos obligatorios.
  const integration = existing
    ? await prisma.integration.update({
        where: { name },
        data: { ...encData, ...(fromEmail !== undefined ? { fromEmail: fromEmail || null } : {}), isActive },
      })
    : await prisma.integration.create({
        data: { name, ...encData, fromEmail: fromEmail || null, isActive },
      });

  res.status(201).json({ integration: { id: integration.id, name: integration.name, isActive: integration.isActive, fromEmail: integration.fromEmail } });
}

// Bloque 25: Stripe necesita 3 credenciales (pública/secreta/webhook) en vez
// de 1 — formulario y validación de formato propios. Cada campo es
// opcional en el body para poder actualizar uno solo sin tener que
// reenviar los otros dos (mismo criterio que "credential" opcional del
// endpoint genérico de arriba); se combina con lo que ya había guardado
// antes de re-encriptar el blob entero.
const stripeSaveSchema = z.object({
  publishableKey: z.string().regex(/^pk_/, "La API pública de Stripe empieza con pk_.").optional().or(z.literal("")),
  secretKey: z.string().regex(/^sk_/, "La API secreta de Stripe empieza con sk_.").optional().or(z.literal("")),
  webhookSecret: z.string().regex(/^whsec_/, "El webhook secret de Stripe empieza con whsec_.").optional().or(z.literal("")),
  isActive: z.boolean().default(true),
});

export async function upsertStripeIntegration(req, res) {
  const data = stripeSaveSchema.parse(req.body);

  const existing = await prisma.integration.findUnique({ where: { name: "stripe" } });
  const current = existing ? parseStripeBlob(decryptIntegration(existing)) : {};

  const merged = {
    publishableKey: data.publishableKey || current.publishableKey,
    secretKey: data.secretKey || current.secretKey,
    webhookSecret: data.webhookSecret || current.webhookSecret,
  };

  if (!merged.publishableKey && !merged.secretKey && !merged.webhookSecret) {
    throw new AppError("Carga al menos una credencial de Stripe.", 400);
  }

  const { ciphertext, iv, authTag } = encryptSecret(JSON.stringify(merged));

  const integration = await prisma.integration.upsert({
    where: { name: "stripe" },
    update: { credentialsCiphertext: ciphertext, credentialsIv: iv, credentialsAuthTag: authTag, isActive: data.isActive },
    create: { name: "stripe", credentialsCiphertext: ciphertext, credentialsIv: iv, credentialsAuthTag: authTag, isActive: data.isActive },
  });

  res.status(201).json({ integration: { id: integration.id, name: integration.name, isActive: integration.isActive } });
}

export async function toggleIntegration(req, res) {
  const { id } = req.params;
  const { isActive } = z.object({ isActive: z.boolean() }).parse(req.body);

  const integration = await prisma.integration.findUnique({ where: { id } });
  if (!integration || RETIRED_INTEGRATIONS.includes(integration.name)) throw new AppError("Integración no encontrada.", 404);

  const updated = await prisma.integration.update({ where: { id }, data: { isActive } });
  res.json({ integration: { id: updated.id, name: updated.name, isActive: updated.isActive } });
}

// Bloque 86 (pedido explícito, con reporte real en vivo de "el correo no
// salió aunque la key es correcta"): la prueba real es mandar un correo de verdad. Va SIEMPRE al correo del propio
// admin (nunca a un cliente/vendedor real ni a una dirección escrita a
// mano) — mismo destinatario "seguro" que ya usa notifyAdminActionNeeded, y
// reusa sendAdminDirectEmail tal cual (mismo template, mismo registro en
// EmailLog) en vez de armar un envío aparte. El resultado real de Resend
// (nunca un "enviado" optimista) es lo que decide si esto responde 200 o
// error — mismo criterio anti-falso-positivo del Bloque 5.
export async function testResendIntegration(_req, res) {
  const integration = await prisma.integration.findUnique({ where: { name: "resend" } });
  if (!integration || !decryptIntegration(integration)) throw new AppError("Guarda la clave de Resend primero.", 400);

  const admin = await prisma.user.findFirst({ where: { role: "ADMIN" }, orderBy: { createdAt: "asc" } });
  if (!admin?.email) throw new AppError("No hay ninguna cuenta de administrador para mandar el correo de prueba.", 400);

  const result = await sendAdminDirectEmail({
    to: admin.email,
    subject: "✅ Correo de prueba — Resend conectado",
    message:
      "Este es un correo de prueba enviado a mano desde Admin → Integraciones para confirmar que la clave de Resend guardada funciona de verdad.\n\n" +
      "Si estás leyendo esto, la integración está funcionando correctamente.",
    // Saludo neutro: el nombre del admin es privado y nunca va en correos.
    recipientName: "Administrador",
  });

  if (!result.ok) throw new AppError(`Resend rechazó el envío: ${result.error}`, 502, { detail: result.error });
  res.json({ ok: true, to: admin.email });
}

// Uso interno (otros servicios, ej. campaigns.controller.js) — nunca expuesto
// por una ruta HTTP directa. Lee la DB en cada llamada (sin caché en
// memoria), así que guardar una key nueva en AdminIntegrations la usa el
// próximo request sin reiniciar el backend.
export async function getDecryptedCredential(name) {
  const integration = await prisma.integration.findUnique({ where: { name } });
  if (!integration || !integration.isActive) return null;
  return decryptIntegration(integration);
}

// Igual que arriba pero también trae el fromEmail configurado (usado por
// email.js/campaigns.controller.js para armar el header "From").
export async function getIntegrationConfig(name) {
  const integration = await prisma.integration.findUnique({ where: { name } });
  if (!integration || !integration.isActive) return null;
  return {
    apiKey: decryptIntegration(integration),
    fromEmail: integration.fromEmail || null,
  };
}

// Bloque 25: usado por lib/stripe.js (checkout session + verificación de
// webhook) — nunca expuesto por una ruta HTTP directa, igual que las
// funciones de arriba.
export async function getStripeConfig() {
  const integration = await prisma.integration.findUnique({ where: { name: "stripe" } });
  if (!integration || !integration.isActive) return null;
  const { publishableKey, secretKey, webhookSecret } = parseStripeBlob(decryptIntegration(integration));
  if (!secretKey) return null;
  return { publishableKey, secretKey, webhookSecret };
}
