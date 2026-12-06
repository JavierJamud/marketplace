import bcrypt from "bcryptjs";
import { prisma } from "./prisma.js";
import { sendAdminDirectEmail } from "./email.js";
import { esc } from "../templates/_shared.js";
import { AppError } from "../utils/AppError.js";
import { CODE_TTL_MINUTES, CODE_TTL_MS } from "./codeTtl.js";
import { consumeTotpCode } from "../controllers/twoFactorApp.controller.js";

// Bloque 272 (pedido explícito): las acciones sensibles del admin (eliminar una tienda
// o un cliente de forma definitiva, cambiar claves de integraciones o ajustes de
// seguridad) piden un código de un solo uso enviado al correo del propio admin.
// El código es de UNA acción concreta: uno pedido para borrar una tienda no sirve para
// cambiar una clave. Dura lo mismo que los demás códigos (ver codeTtl.js), se guarda solo su hash y se bloquea tras 5 intentos.

export const ACTION_LABELS = {
  // Empresas (tiendas)
  VENDOR_DELETE: "eliminar una tienda (pasa a eliminación pendiente)",
  DELETE_VENDOR_PERMANENT: "eliminar una tienda de forma definitiva",
  VENDOR_CHANGE: "modificar una tienda",
  // Entrar al panel de una tienda que dio permiso (lib/supportAccess.js).
  SUPPORT_ACCESS: "entrar al panel de una tienda con su permiso",
  // Bloque 276 (pedido explícito — "se debe pedir autenticación al suspender o desbloquear una
  // tienda, para que otra persona no la active"): acciones propias con su texto claro.
  VENDOR_BLOCK: "suspender o bloquear una tienda",
  VENDOR_UNBLOCK: "reactivar o desbloquear una tienda",
  VENDOR_RESTORE: "restaurar una tienda que estaba en eliminación pendiente",
  ACCOUNT_ACCESS_CHANGE: "cambiar el acceso de una cuenta (contraseña o correo de inicio de sesión)",
  PLAN_CHANGE: "cambiar el plan de una tienda",
  VERIFICATION_CHANGE: "decidir sobre la verificación de una tienda",
  PAYMENT_CONFIRM: "confirmar un pago de suscripción",
  // Devolver dinero de un plan pagado (política de reembolso): solo el administrador completo.
  PAYMENT_REFUND: "registrar el reembolso de un pago de suscripción",
  // Crear, suspender o eliminar un agente de soporte: le da o le quita el acceso al panel.
  SUPPORT_AGENT_MANAGE: "crear, suspender o eliminar a un agente de soporte",
  FRAUD_DECISION: "resolver un reporte de fraude",
  CONTENT_MODERATION: "moderar o eliminar una reseña",
  // Pedidos de una tienda gestionados desde el admin (confirmar, cambiar de estado, anular o reactivar).
  ORDER_CHANGE: "cambiar el estado de un pedido",
  // Clientes
  CUSTOMER_CHANGE: "modificar un cliente",
  DELETE_CUSTOMER: "eliminar un cliente",
  // Reglas y configuración de la plataforma
  PLAN_CONFIG_CHANGE: "cambiar la configuración de los planes",
  // Archivar un plan mueve todas sus tiendas a otro plan en bloque: va aparte para no heredar la gracia de una edición de precio.
  PLAN_ARCHIVE: "archivar un plan y mover sus tiendas a otro",
  PLATFORM_SETTINGS: "cambiar una regla de la plataforma",
  CATALOG_DELETE: "eliminar un país, provincia, municipio o categoría",
  CHANGE_INTEGRATION_KEY: "cambiar una integración o su clave",
  CHANGE_SECURITY_SETTINGS: "cambiar los ajustes de seguridad",
  DISABLE_ADMIN_2FA: "desactivar la verificación en dos pasos",
  // Cuenta del propio admin y datos de la plataforma
  ADMIN_PASSWORD_CHANGE: "cambiar tu contraseña",
  ADMIN_EMAIL_CHANGE: "cambiar el correo de tu cuenta",
  PLATFORM_BRANDING: "cambiar los datos de la plataforma (nombre, redes, soporte o zona horaria)",
  // Campañas y ofertas dirigidas: un correo a miles de personas no se puede deshacer, por eso pide código.
  MASS_EMAIL: "enviar un correo masivo (campaña u oferta dirigida)",
  // Bloque 303: credenciales y acceso de los socios de la API (aprobar solicitudes, regenerar o revocar llaves).
  PARTNER_MANAGE: "gestionar la credencial o el acceso de un socio de la API",
  // El WhatsApp de la plataforma escribe a clientes y tiendas en nombre de Baznova: vincularlo o soltarlo pide código.
  WHATSAPP_LINK: "vincular o desvincular el WhatsApp de la plataforma",
  // Un mensaje por WhatsApp a muchas tiendas no se puede deshacer, igual que un correo masivo.
  MASS_WHATSAPP: "enviar un mensaje masivo por WhatsApp a las tiendas",
};

const CODE_LENGTH = 6;
const TTL_MS = CODE_TTL_MS;
const RESEND_COOLDOWN_MS = 30 * 1000;
const MAX_ATTEMPTS = 5;

// Bloque 279 (pedido explícito — "si la acción se repite en 30 minutos no se pide autenticación de
// nuevo: al eliminar varias imágenes o cuentas se valida una vez y se puede seguir 30 minutos"):
// una confirmación válida deja abierta la MISMA acción (mismo tipo, misma persona) durante 30 minutos.
// Quedan fuera las que protegen el acceso a la propia cuenta: siempre piden código nuevo.
const GRACE_MS = 30 * 60 * 1000;
// Bloque 303: la credencial de un socio también pide código nuevo cada vez (regenerar o aprobar no se encadenan).
// Archivar un plan tampoco se encadena: cada archivo mueve tiendas de plan y se confirma por separado.
const NO_GRACE = new Set(["ADMIN_PASSWORD_CHANGE", "ADMIN_EMAIL_CHANGE", "DISABLE_ADMIN_2FA", "PARTNER_MANAGE", "PLAN_ARCHIVE"]);
async function inGrace(userId, action) {
  if (NO_GRACE.has(action)) return false;
  const recent = await prisma.adminActionCode.findFirst({ where: { userId, action, usedAt: { gte: new Date(Date.now() - GRACE_MS) } }, select: { id: true } });
  return !!recent;
}

// Bloque 276 (pedido explícito — "al enviar el aviso al administrador debe aparecer el nombre
// real de la tienda, nunca un id"): nombre de a quién afecta la acción, para mostrarlo en el
// modal y en el correo. Los ids son únicos entre tablas, así que un id de la URL que coincide
// con una tienda, un usuario de sistema o una persona identifica a ese registro con certeza.
export async function describeActionTarget(req) {
  const ids = [req.params?.id, req.params?.vendorId, req.params?.userId, req.body?.vendorId].filter((x) => typeof x === "string" && x.length > 5 && x.length < 40);
  for (const id of ids) {
    const vendor = await prisma.vendor.findUnique({ where: { id }, select: { companyName: true } });
    if (vendor) return `la tienda "${vendor.companyName}"`;
    const staff = await prisma.vendorStaff.findUnique({ where: { id }, select: { user: { select: { fullName: true } }, vendor: { select: { companyName: true } } } });
    if (staff) return `${staff.user?.fullName ? `el usuario "${staff.user.fullName}" de ` : ""}la tienda "${staff.vendor?.companyName}"`;
    const person = await prisma.user.findUnique({ where: { id }, select: { fullName: true, role: true } });
    if (person && person.role !== "ADMIN") return `${person.role === "CUSTOMER" ? "el cliente" : "la persona"} "${person.fullName}"`;
  }
  return null;
}

export async function sendActionCode(user, action, target = null) {
  if (!ACTION_LABELS[action]) throw new AppError("Acción no reconocida.", 400);
  const last = await prisma.adminActionCode.findFirst({ where: { userId: user.id, action }, orderBy: { createdAt: "desc" } });
  if (last && Date.now() - last.createdAt.getTime() < RESEND_COOLDOWN_MS) {
    throw new AppError("Espera unos segundos antes de pedir otro código.", 429);
  }
  const code = String(Math.floor(Math.random() * 10 ** CODE_LENGTH)).padStart(CODE_LENGTH, "0");
  await prisma.adminActionCode.create({ data: { userId: user.id, action, codeHash: await bcrypt.hash(code, 10), expiresAt: new Date(Date.now() + TTL_MS) } });
  const result = await sendAdminDirectEmail({
    to: user.email,
    // Saludo neutro: el nombre del admin es privado y nunca va en correos.
    recipientName: "Administrador",
    subject: `Código de confirmación: ${ACTION_LABELS[action]}${target ? ` (${target})` : ""}`,
    // El mensaje del correo admite HTML: el objetivo (nombre de una tienda o de una persona) se escapa. El asunto lo escapa emailShell.
    message:
      `Tu código para confirmar la acción "${ACTION_LABELS[action]}"${target ? ` sobre ${esc(target)}` : ""} es:\n\n${code}\n\n` +
      `Vence en ${CODE_TTL_MINUTES} minutos y sirve una sola vez. Si no fuiste tú, ignora este mensaje y cambia tu contraseña.`,
  });
  if (!result?.ok) {
    // Mismo criterio que el código de login: si el correo no pudo salir, el código queda
    // en el registro del servidor para que el dueño de la infraestructura pueda leerlo.
    console.warn(`[adminActionCode] No se pudo enviar el correo (${result?.error}) — código para ${user.email} (${action}): ${code}`);
  }
  return { expiresAt: new Date(Date.now() + TTL_MS) };
}

// Comprueba el código SIN gastarlo: devuelve la fila si es válido. Se gasta recién cuando la
// acción termina bien (ver requireActionCode); así una acción que falla por un dato mal puesto
// no obliga a pedir otro código.
async function checkActionCode(userId, action, code) {
  const row = await prisma.adminActionCode.findFirst({ where: { userId, action, usedAt: null, expiresAt: { gt: new Date() } }, orderBy: { createdAt: "desc" } });
  if (!row || row.attempts >= MAX_ATTEMPTS) return null;
  const ok = await bcrypt.compare(String(code ?? "").trim(), row.codeHash);
  if (!ok) {
    await prisma.adminActionCode.update({ where: { id: row.id }, data: { attempts: { increment: 1 } } });
    return null;
  }
  return row;
}

export async function verifyActionCode(userId, action, code) {
  const row = await checkActionCode(userId, action, code);
  if (!row) return false;
  await prisma.adminActionCode.update({ where: { id: row.id }, data: { usedAt: new Date() } });
  return true;
}

// Comprueba el código de la petición. Si es válido devuelve true (y lo gasta cuando la acción
// responde con éxito); si no, ya respondió 403 ACTION_CODE_REQUIRED y devuelve false: el
// controlador debe hacer `return`. Sirve para pedir el código DESPUÉS de validar el formulario
// (p. ej. contraseña actual y nuevas) en vez de antes, como hace el middleware.
export async function confirmActionCode(req, res, action) {
  const code = req.get("x-action-code");
  if (await inGrace(req.user.id, action)) return true;
  // Bloque 275 (pedido explícito): si el admin tiene la app autenticadora, el código que se pide
  // primero es el de la app; el del correo sigue valiendo para quien no tiene el teléfono a mano.
  const me = await prisma.user.findUnique({ where: { id: req.user.id } });
  const hasApp = !!me?.totpEnabledAt;
  if (code && hasApp && /^\d{6}$/.test(String(code).trim()) && (await consumeTotpCode(me, String(code).trim()))) {
    // El código de la app no deja fila propia: se registra para abrir los 30 minutos.
    await prisma.adminActionCode.create({ data: { userId: me.id, action, codeHash: "totp", usedAt: new Date(), expiresAt: new Date() } });
    return true;
  }
  const row = code ? await checkActionCode(req.user.id, action, code) : null;
  if (row) {
    res.on("finish", () => {
      if (res.statusCode < 400) prisma.adminActionCode.update({ where: { id: row.id }, data: { usedAt: new Date() } }).catch(() => {});
    });
    return true;
  }
  res.status(403).json({
    error: code ? "El código es incorrecto o venció." : hasApp ? `Confirma con el código de tu aplicación para ${ACTION_LABELS[action]}.` : `Confirma con el código enviado a tu correo para ${ACTION_LABELS[action]}.`,
    totp: hasApp,
    target: await describeActionTarget(req),
    code: "ACTION_CODE_REQUIRED",
    action,
    label: ACTION_LABELS[action],
    wrong: !!code,
  });
  return false;
}

// Middleware: exige el código (cabecera X-Action-Code) para ESTA acción. Sin código o con uno
// malo responde 403 con `code: "ACTION_CODE_REQUIRED"`, que el panel usa para pedirlo.
// `action` puede ser un texto fijo o una función (req) => acción, para rutas cuya acción depende
// de lo que se pide (p. ej. editar una tienda es "bloquear", "desbloquear" o "modificar" según el cuerpo).
export function requireActionCode(action) {
  return async (req, res, next) => {
    if (await confirmActionCode(req, res, typeof action === "function" ? action(req) : action)) next();
  };
}

// Editar una tienda: si el cambio bloquea o desbloquea, la acción es esa; si no, "modificar".
export const vendorChangeAction = (req) => (req.body?.isBlocked === true ? "VENDOR_BLOCK" : req.body?.isBlocked === false ? "VENDOR_UNBLOCK" : "VENDOR_CHANGE");
