import { logActivity } from "../lib/activityLog.js";
import { logVendorLifecycle, LIFECYCLE_ACTIONS } from "../lib/vendorLifecycle.js";
import { PHONE_TAKEN_MESSAGE, assertPhoneFree, findPhoneOwner } from "../lib/phoneUniqueness.js";
import { CODE_TTL_MINUTES } from "../lib/codeTtl.js";
import { BLACKLISTED_MESSAGE, assertNotBlacklisted, findBlacklisted } from "../lib/blacklist.js";
import { z } from "zod";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { randomBytes, randomInt, randomUUID } from "node:crypto";
import { prisma } from "../lib/prisma.js";
import { getSession } from "../whatsapp/outbox.js";
import { samePhone } from "../whatsapp/phone.js";
import { env } from "../config/env.js";
import { AppError } from "../utils/AppError.js";
import { emailField } from "../utils/emailField.js";
import { hashToken } from "../utils/hashToken.js";
import { consumeTotpCode } from "./twoFactorApp.controller.js";
import { confirmActionCode } from "../lib/adminActionCode.js";
import {
  sendPasswordResetEmail,
  sendTwoFactorCodeEmail,
  sendRegistrationCodeEmail,
  sendEmailChangeCodeEmail,
  sendAccountDeletionRequestedEmail,
  sendAccountDeletionReactivatedEmail,
} from "../lib/email.js";
import { resolvePersonRegistrationLocation } from "../services/registrationLocation.service.js";
import { recordLocationSuggestions } from "../services/locationSuggestions.service.js";
import { TRUSTED_DEVICE_TTL_MS, isSessionIdle, revokeSession, IDLE_MESSAGE } from "../lib/sessionPolicy.js";
import { emailTakenInRealm, findAccountByEmail, realmForContext, realmForRole } from "../lib/accountRealm.js";
import { adminLevelOf, effectiveRole, isStaffRole } from "../lib/roles.js";
import { newSalesAgentCode } from "../lib/agentCode.js";

// Formulario de ingreso que se usó. Cliente y vendedor son cuentas separadas (lib/accountRealm.js): cada formulario busca
// solo en su lado, aunque la misma persona tenga las dos cuentas con el mismo correo. Sin valor = /cuenta (cliente).
const contextField = z.enum(["customer", "admin", "vendor", "partner", "agent"]).nullish();

// Códigos de un solo uso que van por correo (registro, restablecer la contraseña, segundo paso del login, cambio de correo).
// Con crypto.randomInt y no Math.random: Math.random no es un generador criptográfico y su secuencia se puede deducir a
// partir de salidas anteriores.
function numericCode(length) {
  return String(randomInt(0, 10 ** length)).padStart(length, "0");
}

// Tope de intentos por código: cada código admite MAX_CODE_ATTEMPTS pruebas y después hay que pedir otro (el contador vuelve
// a 0 cada vez que se emite uno nuevo). Antes el único freno era el límite por IP (passwordResetRateLimit) y, repartiendo
// IPs, se podía recorrer el millón de combinaciones de un código de 6 dígitos. El intento se reserva ANTES de comparar, con
// un updateMany que solo suma si todavía quedan: dos pruebas a la vez no pueden pasarse del tope. Va en la base y no en
// memoria (como el tope de la app autenticadora en twoFactorApp.controller.js) porque está atado a cada código: sobrevive a
// un reinicio y se libera solo con el código siguiente.
// Contrapartida: quien sepa el correo de alguien puede gastarle los intentos de un código en curso. Lo único que pierde esa
// persona es ese código: pide otro y sigue (el restablecimiento ya lo podía pedir cualquiera, y el del login exige la
// contraseña).
const MAX_CODE_ATTEMPTS = 5;
const CODE_LOCKED_MESSAGE = "Te equivocaste demasiadas veces con este código. Pide uno nuevo.";

// model: "user" o "pendingRegistration"; field: la columna de intentos de ese código.
async function takeCodeAttempt(model, id, field) {
  const { count } = await prisma[model].updateMany({
    where: { id, [field]: { lt: MAX_CODE_ATTEMPTS } },
    data: { [field]: { increment: 1 } },
  });
  if (count === 0) throw new AppError(CODE_LOCKED_MESSAGE, 429, { codeLocked: true });
}

// Tope absoluto de una sesión; en la práctica se cierra antes, a los 30 minutos sin actividad (ver lib/sessionPolicy.js).
const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;

// Bloque 60: reemplaza el viejo signTokens(user) (JWT de refresco sin
// estado, imposible de revocar de verdad) — el refresh token pasa a ser un
// token opaco respaldado por la tabla Session, así que "cerrar sesión" (o
// "cerrar en todos los dispositivos") puede invalidarlo de verdad del lado
// del servidor. `browserId` identifica ESTE navegador (no la sesión
// puntual): un login nuevo revoca cualquier Session previa no revocada de
// ese mismo (userId, browserId) antes de crear la nueva — así nunca quedan
// dos sesiones activas en el mismo navegador. El access token sigue siendo
// un JWT corto (1h), pero ahora lleva `sid` (el id de la Session) para que
// `authenticate` pueda validarlo contra la DB en cada request (ver
// middleware/auth.js) — eso es lo que hace que una revocación tenga efecto
// inmediato en vez de esperar a que el access token expire solo.
// userAgent: navegador y dispositivo de este inicio de sesión, para que el admin vea desde dónde entra cada tienda.
async function createSession(user, browserId, userAgent = null) {
  const resolvedBrowserId = browserId || randomUUID();
  await prisma.session.updateMany({
    // Un solo inicio de sesión por navegador: al entrar una cuenta (aunque sea otra distinta) se cierra la que hubiera abierta
    // en este mismo navegador o dispositivo.
    where: { browserId: resolvedBrowserId, revokedAt: null },
    data: { revokedAt: new Date() },
  });

  const refreshToken = randomBytes(48).toString("hex");
  const session = await prisma.session.create({
    data: {
      userId: user.id,
      browserId: resolvedBrowserId,
      refreshTokenHash: hashToken(refreshToken),
      userAgent: userAgent ? String(userAgent).slice(0, 300) : null,
      expiresAt: new Date(Date.now() + SESSION_TTL_MS),
    },
  });

  const accessToken = jwt.sign({ sub: user.id, role: effectiveRole(user.role), lvl: adminLevelOf(user.role) ?? undefined, sid: session.id }, env.jwtSecret, { expiresIn: "1h" });
  // Cada entrada de un usuario del equipo queda registrada (dónde y cuándo), para que el dueño pueda supervisarla.
  if (user.role === "VENDOR_STAFF") {
    void prisma.vendorStaff.findUnique({ where: { userId: user.id }, select: { vendorId: true } }).then((staff) => {
      if (staff) logActivity({ actorId: user.id, actorRole: "VENDOR_STAFF", vendorId: staff.vendorId, action: "staff_login", description: `${user.fullName ?? "Un usuario"} entró al panel`, meta: { userAgent: userAgent ? String(userAgent).slice(0, 120) : null } });
    }).catch(() => {});
  }
  return { accessToken, refreshToken };
}

// Bloque 60: genera y guarda un nuevo "dispositivo de confianza" para este
// usuario — se llama justo después de que probó ser dueño de la cuenta (2FA
// de login verificado, o registro recién verificado). Devuelve el token en
// texto plano UNA sola vez (el frontend lo guarda en localStorage); nunca
// se puede volver a leer después, solo re-validar su hash.
async function issueTrustedDevice(userId) {
  const deviceToken = randomBytes(32).toString("hex");
  // Bloque 284 (pedido explícito — "solo se guarde la autenticación para UN dispositivo"):
  // la cuenta confía en un único dispositivo. Al autenticarse en otro (con código o
  // 2FA), el anterior pierde la confianza y volverá a pedir verificación. Borrar y crear
  // van juntos en una transacción para no dejar dos dispositivos si hay dos logins a la vez.
  await prisma.$transaction([
    prisma.trustedDevice.deleteMany({ where: { userId } }),
    prisma.trustedDevice.create({
      data: { userId, tokenHash: hashToken(deviceToken), expiresAt: new Date(Date.now() + TRUSTED_DEVICE_TTL_MS) },
    }),
  ]);
  return deviceToken;
}

// Bloque 47: se suman los campos de 2FA a la lista de lo que nunca sale del
// servidor — mismo criterio que passwordHash, pero más sensible todavía
// (twoFactorCodeHash es el hash de un código de solo 6 dígitos, mucho más
// fuerza-bruteable que una contraseña real si se llegara a filtrar).
function publicUser(user) {
  const {
    passwordHash,
    resetCodeHash,
    resetCodeExpiresAt,
    twoFactorCodeHash,
    twoFactorCodeExpiresAt,
    pendingEmail,
    emailChangeCodeHash,
    emailChangeCodeExpiresAt,
    totpSecretEnc,
    totpPendingSecretEnc,
    totpLastStep,
    ...rest
  } = user;
  // Bloque 273: el panel solo necesita saber SI tiene activada la app autenticadora.
  return { ...rest, role: effectiveRole(user.role), adminLevel: adminLevelOf(user.role), totpEnabled: !!user.totpEnabledAt };
}

// Cuenta de vendedor que todavía no creó su tienda (se cortó el registro después de verificar el correo): la pantalla de
// ingreso del vendedor la lleva a terminarla en vez de abrir un panel vacío.
async function accountPayload(user) {
  const needsStore = user.role === "VENDOR" ? !(await prisma.vendor.findUnique({ where: { userId: user.id }, select: { id: true } })) : false;
  return { ...publicUser(user), needsStore };
}

// E.164 laxo (+5355512345) — el frontend siempre arma el string completo con
// PhoneInput/toE164(), esto es solo una validación de forma del lado servidor.
const E164_REGEX = /^\+\d{7,15}$/;

// Bloque 11: todos los campos de creación de cuenta son obligatorios (antes
// phone/country quedaban opcionales) — validado acá y en el frontend.
// Bloque 113 (pedido explícito): registro reforzado — además del código ISO
// del teléfono (`country`, sin tocar, sigue siendo solo para el marcado),
// ahora se pide el país REAL del catálogo del admin (o "otro país" como
// texto libre) y, si es Cuba, provincia+municipio reales donde vive/va a
// operar; si es otro país ya cargado, provincia/estado. Vale tanto para
// cliente como para vendedor — el registro de vendedor es este mismo
// endpoint + un POST /vendors después (ver el comentario más abajo).
const registrationPassword = z.string().min(8, "La contraseña debe tener al menos 8 caracteres.");

const registerSchema = z.object({
  email: emailField(),
  // Opcional: el registro la pide al final, después de confirmar el correo (completeRegistration).
  password: registrationPassword.optional(),
  fullName: z.string().min(2, "Ingresa tu nombre completo."),
  phone: z.string().regex(E164_REGEX, "El teléfono debe incluir código de país (ej. +5355512345)."),
  country: z.string().length(2, "Selecciona tu país."),
  registrationCountryId: z.string().min(1).optional(),
  registrationCountryOther: z.string().trim().min(2).max(80).optional(),
  provinceId: z.string().min(1).optional(),
  municipalityId: z.string().min(1).optional(),
  // Bloque 247: municipio escrito a mano cuando no está en la lista.
  municipalityOther: z.string().trim().min(2).max(80).optional(),
  // Bloque 114: fuera de Cuba, en vez de provinceId/municipalityId reales.
  stateOther: z.string().trim().min(1).max(80).optional(),
  address: z.string().trim().min(1).max(300).optional(),
  // Registro de una cuenta de vendedor (formulario de tienda, /vendedor/ingresar). Es una cuenta aparte de la de cliente
  // aunque use el mismo correo y teléfono: nunca se unen.
  forStore: z.boolean().optional(),
  // Registro de una cuenta de agente de ventas (tercer lado, aparte de cliente y tienda).
  forAgent: z.boolean().optional(),
});

function duplicateMessage(forStore, forAgent = false) {
  if (forAgent) return "Ya existe una cuenta de agente de ventas con ese correo. Inicia sesión como agente.";
  return forStore ? "Ya existe una cuenta de vendedor con ese correo. Inicia sesión como vendedor." : "Ya existe una cuenta de cliente con ese correo. Inicia sesión.";
}

// El lado de cuentas (lib/accountRealm.js) y el alcance del teléfono (lib/phoneUniqueness.js) de cada tipo de registro.
const registrationRealm = (forStore, forAgent) => (forAgent ? "agent" : forStore ? "business" : "customer");
const registrationPhoneScope = (forStore, forAgent) => (forAgent ? "agent" : forStore ? "vendor" : "customer");

// Bloque 59 (pedido explícito): antes de crear la cuenta de verdad (cliente
// o vendedor — el registro de vendedor es este mismo endpoint + un POST
// /vendors después, así que gatearlo acá alcanza para los dos), hay que
// confirmar que el correo es real. Se manda un código de 6 dígitos y la
// cuenta recién se crea cuando ese código se verifica (ver
// verifyRegistration) — mientras tanto los datos del formulario viven en
// PendingRegistration (ver schema.prisma), nunca en un User a medio crear.
const COUNTRY_NOT_ENABLED = "Ese país todavía no está habilitado. Contacta a soporte para pedir que lo activen.";

const checkRegistrationSchema = z.object({
  email: emailField(),
  phone: z.string().regex(E164_REGEX, "El teléfono debe incluir código de país (ej. +5355512345)."),
  country: z.string().length(2, "Selecciona tu país."),
  forStore: z.boolean().optional(),
  forAgent: z.boolean().optional(),
});

// Primer paso del registro: responde qué dato no sirve (por campo) para que la persona lo corrija ahí mismo y no al final.
// Son las mismas reglas que vuelve a aplicar register(); esto no crea nada ni manda códigos.
export async function checkRegistration(req, res) {
  const data = checkRegistrationSchema.parse(req.body);
  const forStore = data.forStore === true;
  const forAgent = data.forAgent === true && !forStore;
  const scope = registrationPhoneScope(forStore, forAgent);
  const [accountExists, blacklisted, phoneOwner, country] = await Promise.all([
    emailTakenInRealm(data.email, registrationRealm(forStore, forAgent)),
    findBlacklisted({ email: data.email, phone: data.phone }),
    findPhoneOwner(data.phone, { scope }),
    prisma.country.findFirst({ where: { code: data.country.toUpperCase(), isActive: true }, select: { id: true } }),
  ]);
  const conflicts = {};
  if (accountExists) conflicts.email = duplicateMessage(forStore, forAgent);
  if (phoneOwner) conflicts.phone = PHONE_TAKEN_MESSAGE[scope];
  else if (!country) conflicts.phone = COUNTRY_NOT_ENABLED;
  if (blacklisted) conflicts.blacklisted = BLACKLISTED_MESSAGE;
  res.json({ ok: Object.keys(conflicts).length === 0, conflicts, accountExists });
}

const REGISTER_CODE_LENGTH = 6;
const REGISTER_CODE_TTL_MINUTES = CODE_TTL_MINUTES;

export async function register(req, res) {
  const data = registerSchema.parse(req.body);

  const forAgent = data.forAgent === true && data.forStore !== true;
  const forStore = data.forStore === true;
  // El correo no se repite dentro del mismo lado: dos clientes, o dos cuentas de negocio (vendedor, personal, socio, admin),
  // nunca. Un cliente y un vendedor sí pueden usar el mismo (lib/accountRealm.js). En vez de un error seco, `duplicate: true`
  // le avisa al frontend que lleve a iniciar sesión (ver Account.jsx).
  if (await emailTakenInRealm(data.email, registrationRealm(forStore, forAgent))) {
    throw new AppError(duplicateMessage(forStore, forAgent), 409, { duplicate: true });
  }
  // Lista negra (personas eliminadas por reportes de fraude confirmados): no pueden volver a registrarse.
  await assertNotBlacklisted({ email: data.email, phone: data.phone });
  // El teléfono no se repite dentro del mismo rol: quien se registra como cliente no puede usar el de otro cliente, y quien
  // abre una tienda no puede usar el de otro vendedor ni el WhatsApp de la tienda de otro. Entre cliente y vendedor sí se
  // puede (lib/phoneUniqueness.js).
  await assertPhoneFree(data.phone, { scope: registrationPhoneScope(forStore, forAgent) });

  // El país del teléfono tiene que estar habilitado en el panel del admin (la pantalla solo ofrece esos; esto cubre llamadas directas).
  const phoneCountry = await prisma.country.findFirst({ where: { code: data.country.toUpperCase(), isActive: true }, select: { id: true } });
  if (!phoneCountry) {
    throw new AppError(COUNTRY_NOT_ENABLED, 400, { countryNotEnabled: true });
  }

  // Bloque 113: valida el país/provincia/municipio ANTES de mandar ningún
  // código — un dato mal armado nunca debe llegar a ocupar un envío de
  // correo real.
  // Registro corto de una tienda (sin plan gratis): no pide ubicación; el país es el del teléfono y el resto se completa después del pago.
  const site = forStore ? await prisma.siteSettings.findFirst({ select: { requirePaymentToActivate: true } }) : null;
  const shortStoreSignup = !!site?.requirePaymentToActivate && !data.registrationCountryId && !data.registrationCountryOther;
  const location = shortStoreSignup
    ? { registrationCountryId: phoneCountry.id, registrationCountryOther: null, provinceId: null, municipalityId: null, municipalityOther: null, stateOther: null, address: null, suggestions: [] }
    : await resolvePersonRegistrationLocation({
    countryId: data.registrationCountryId,
    countryOther: data.registrationCountryOther,
    provinceId: data.provinceId,
    municipalityId: data.municipalityId,
    municipalityOther: data.municipalityOther,
    stateOther: data.stateOther,
    address: data.address,
  });

  const passwordHash = data.password ? await bcrypt.hash(data.password, 10) : null;
  const code = numericCode(REGISTER_CODE_LENGTH);
  const codeHash = await bcrypt.hash(code, 10);
  const codeExpiresAt = new Date(Date.now() + REGISTER_CODE_TTL_MINUTES * 60 * 1000);

  // upsert por correo y tipo: si no recibió el código o se equivocó en algún campo, reenviar el formulario pisa el intento
  // anterior del mismo tipo con datos y código frescos. Un registro de cliente y uno de tienda con el mismo correo no se pisan.
  const pendingLocation = {
    registrationCountryId: location.registrationCountryId,
    registrationCountryOther: location.registrationCountryOther,
    provinceId: location.provinceId,
    municipalityId: location.municipalityId,
    municipalityOther: location.municipalityOther,
    stateOther: location.stateOther,
    address: location.address,
  };
  await prisma.pendingRegistration.upsert({
    where: { email_forStore_forAgent: { email: data.email, forStore, forAgent } },
    update: { passwordHash, fullName: data.fullName, phone: data.phone, country: data.country, ...pendingLocation, codeHash, codeExpiresAt, codeAttempts: 0 },
    create: { email: data.email, passwordHash, fullName: data.fullName, phone: data.phone, country: data.country, ...pendingLocation, codeHash, codeExpiresAt, forStore, forAgent },
  });

  await sendRegistrationCodeEmail({ fullName: data.fullName, email: data.email }, code);
  res.json({ requiresVerification: true, email: data.email, codeExpiresAt });
}

const verifyRegistrationSchema = z.object({
  email: emailField(),
  code: z.string().length(REGISTER_CODE_LENGTH, `El código debe tener ${REGISTER_CODE_LENGTH} dígitos.`),
  browserId: z.string().nullish(),
  // true = el registro de una cuenta de vendedor (el mismo correo puede tener uno de cliente pendiente a la vez).
  forStore: z.boolean().optional(),
  forAgent: z.boolean().optional(),
});

// Permiso para poner la contraseña: lo entrega verifyRegistration al acertar el código. Lleva una huella del código usado, así
// un registro nuevo con el mismo correo (que cambia el código) deja sin efecto el permiso anterior.
const SIGNUP_TOKEN_TTL = "30m";
const signupFingerprint = (pending) => hashToken(pending.codeHash).slice(0, 24);

// Segundo paso del registro: confirma el correo. Si la contraseña ya venía en el formulario crea la cuenta; si no, entrega el
// permiso para el último paso (completeRegistration).
export async function verifyRegistration(req, res) {
  const { email, code, browserId, forStore: forStoreInput, forAgent: forAgentInput } = verifyRegistrationSchema.parse(req.body);
  const forStore = forStoreInput === true;
  const forAgent = forAgentInput === true && !forStore;

  const pending = await prisma.pendingRegistration.findUnique({ where: { email_forStore_forAgent: { email, forStore, forAgent } } });
  const live = !!pending && pending.codeExpiresAt.getTime() > Date.now();
  if (live) await takeCodeAttempt("pendingRegistration", pending.id, "codeAttempts");
  const valid = live ? await bcrypt.compare(code, pending.codeHash) : false;
  if (!valid) throw new AppError("Código inválido o vencido.", 400);

  if (!pending.passwordHash) {
    const signupToken = jwt.sign({ sub: pending.id, purpose: "signup", fp: signupFingerprint(pending) }, env.jwtSecret, { expiresIn: SIGNUP_TOKEN_TTL });
    return res.json({ passwordRequired: true, email, signupToken });
  }
  await createAccountFromPending(req, res, pending, browserId);
}

const completeRegistrationSchema = z.object({
  signupToken: z.string().min(10),
  password: registrationPassword,
  browserId: z.string().nullish(),
});

const SIGNUP_EXPIRED = "Pasó mucho tiempo desde que confirmaste tu correo. Pide un código nuevo para continuar.";

// Último paso del registro: la contraseña, con el correo ya confirmado. Aquí se crea la cuenta.
export async function completeRegistration(req, res) {
  const { signupToken, password, browserId } = completeRegistrationSchema.parse(req.body);
  let payload;
  try {
    payload = jwt.verify(signupToken, env.jwtSecret, { algorithms: ["HS256"] });
  } catch {
    throw new AppError(SIGNUP_EXPIRED, 401, { signupExpired: true });
  }
  if (payload.purpose !== "signup") throw new AppError(SIGNUP_EXPIRED, 401, { signupExpired: true });
  const pending = await prisma.pendingRegistration.findUnique({ where: { id: payload.sub } });
  if (!pending || signupFingerprint(pending) !== payload.fp) throw new AppError(SIGNUP_EXPIRED, 401, { signupExpired: true });
  await createAccountFromPending(req, res, { ...pending, passwordHash: await bcrypt.hash(password, 10) }, browserId);
}

// Crea el User real a partir de lo guardado en PendingRegistration y abre la sesión.
async function createAccountFromPending(req, res, pending, browserId) {
  const { email, forStore, forAgent } = pending;
  // Carrera improbable pero barata de chequear: la cuenta del mismo lado se creó por otro medio mientras este código estaba
  // pendiente.
  if (await emailTakenInRealm(email, registrationRealm(forStore, forAgent))) throw new AppError(duplicateMessage(forStore, forAgent), 409, { duplicate: true });
  // Por si entró en la lista negra mientras el código estaba pendiente.
  await assertNotBlacklisted({ email, phone: pending.phone });
  await assertPhoneFree(pending.phone, { scope: registrationPhoneScope(forStore, forAgent) });

  const { user, linkedOrdersCount } = await prisma.$transaction(async (tx) => {
    // Bloque 62: completar el registro ya es un "login" real (se emite
    // sesión de una) — cuenta como el primer acceso para el cron de
    // inactividad de vendedor.
    // El registro de tienda crea directamente una cuenta de vendedor, todavía sin tienda (la crea POST /vendors justo
    // después). Una cuenta de cliente nunca se convierte en vendedor.
    const created = await tx.user.create({
      data: {
        email: pending.email,
        passwordHash: pending.passwordHash,
        role: forAgent ? "SALES_AGENT" : forStore ? "VENDOR" : "CUSTOMER",
        fullName: pending.fullName,
        phone: pending.phone,
        country: pending.country,
        // Bloque 113: país/provincia/municipio ya validados en register() —
        // acá solo se copian tal cual quedaron en el staging.
        registrationCountryId: pending.registrationCountryId,
        registrationCountryOther: pending.registrationCountryOther,
        provinceId: pending.provinceId,
        municipalityId: pending.municipalityId,
        municipalityOther: pending.municipalityOther,
        stateOther: pending.stateOther,
        address: pending.address,
        lastLoginAt: new Date(),
      },
    });
    await tx.pendingRegistration.delete({ where: { id: pending.id } });

    // Bloque 59 (pedido explícito): si ya había comprado como
    // invitado con este mismo correo (sin cuenta), esos pedidos se vinculan a la cuenta
    // recién creada. getMyOrders ya los mostraba igual por correo (OR de
    // customerId/customerEmail), pero el customerId real es lo que de
    // verdad cuenta para las estadísticas del vendedor ("clientes
    // potenciales", "ya compró", etc. filtran por customerId, no por email).
    // Sin distinguir mayúsculas: el pedido de invitado guarda el correo tal como lo escribieron en el checkout.
    // Solo en cuentas de cliente: las compras nunca pasan a una cuenta de vendedor.
    // La cuenta de agente nace con su perfil y su código único (los documentos los envía después, ver salesAgent.controller.js).
    if (forAgent) await tx.salesAgent.create({ data: { userId: created.id, code: await newSalesAgentCode(tx) } });
    const linked = forStore || forAgent
      ? { count: 0 }
      : await tx.order.updateMany({ where: { customerEmail: { equals: email, mode: "insensitive" }, customerId: null }, data: { customerId: created.id } });

    return { user: created, linkedOrdersCount: linked.count };
  });

  // Bloque 244: un país o provincia escrito a mano pasa a ser una solicitud
  // para el admin. Recién acá (con el correo ya verificado) y no en
  // register(), para que un registro que nunca se confirma no genere
  // solicitudes falsas.
  // Bloque 247: también el municipio escrito a mano (solo con una provincia
  // real; con una provincia escrita a mano el texto queda guardado y la
  // solicitud nace sola cuando el admin apruebe esa provincia).
  const locationRequests = [];
  if (pending.registrationCountryOther) locationRequests.push({ kind: "COUNTRY", name: pending.registrationCountryOther });
  if (pending.stateOther && pending.registrationCountryId) locationRequests.push({ kind: "PROVINCE", name: pending.stateOther, countryId: pending.registrationCountryId });
  if (pending.municipalityOther && pending.provinceId) locationRequests.push({ kind: "MUNICIPALITY", name: pending.municipalityOther, provinceId: pending.provinceId });
  void recordLocationSuggestions(locationRequests);

  // Bloque 60: verificar el registro ya prueba que es dueño del correo —
  // este navegador queda de confianza de una, sin pedirle un segundo código
  // de login inmediatamente después de haber completado el primero.
  const deviceToken = await issueTrustedDevice(user.id);
  const tokens = await createSession(user, browserId, req.get("user-agent"));
  res.status(201).json({ user: await accountPayload(user), ...tokens, deviceToken, linkedOrdersCount });
}

const loginSchema = z.object({
  email: emailField(),
  // Bloque 183 (pedido explícito — "el usuario podrá solo ingresar su
  // correo... el sistema detecta que ese usuario no tiene una contraseña
  // válida aún"): un usuario de sistema recién creado todavía no tiene
  // ninguna contraseña que escribir — el formulario manda el campo vacío,
  // y login() de abajo corta ANTES de pedir una (chequea mustSetPassword
  // primero) — nunca llega a exigirla acá.
  password: z.string().nullish(),
  // .nullish() (no solo .optional()) — bug real encontrado en vivo: cuando
  // el navegador nunca guardó nada, localStorage.getItem() devuelve `null`,
  // no `undefined`, y .optional() por sí solo rechaza null ("Expected
  // string, received null"). Como es literalmente el caso de TODO el mundo
  // la primera vez que este navegador ve este cambio, todos los logins
  // devolvían 400 hasta este fix.
  browserId: z.string().nullish(),
  // Bloque 60: token de "dispositivo de confianza" (ver TrustedDevice) — si
  // este navegador ya verificó un código de login para ESTA cuenta en los
  // últimos 15 días con actividad, se salta el paso de 2FA.
  deviceToken: z.string().nullish(),
  // Bloque 76 (bug real reportado en vivo): qué formulario de login se usó
  // ("admin"/"vendor", ausente = /cuenta, acepta cualquier rol como
  // siempre) — antes esto solo se validaba en el FRONTEND, y encima recién
  // DESPUÉS de completar el 2FA entero: una cuenta admin podía arrancar el
  // login desde /vendedor/ingresar, recibir un código de verdad por correo,
  // confirmarlo, y recién ahí el frontend deshacía la sesión con
  // "Credenciales inválidas" — mandaba un código innecesario y emitía
  // tokens reales por un instante para una cuenta que nunca debía poder
  // entrar por ahí. Ahora se corta acá, antes de mandar ningún código.
  context: contextField,
});

// Bloque 88 (pedido explícito, con el trade-off de seguridad ya explicado
// al usuario: esto habilita enumeración de correos — se probó primero, se
// entendió el riesgo, y aun así se prefirió el detalle): antes tiraba el
// mismo "Correo o contraseña incorrectos." que un login mal — ahora cada
// causa tiene su propio mensaje para que el que se equivoca sepa exactamente
// qué corregir.
// Bloque 183: un usuario de sistema (VENDOR_STAFF) entra por la MISMA
// puerta que el dueño — /vendedor/ingresar, context "vendor" — nunca un
// login separado. Ambos roles son "de vendedor" a los ojos de este check.
// Cada formulario ya busca solo en su lado (findAccountByEmail); esto separa los roles dentro del lado de negocio.
function assertRoleMatchesContext(user, context) {
  if (context === "admin" && !isStaffRole(user.role)) throw new AppError("Esta cuenta no tiene permisos de administrador.", 401);
  if (context === "partner" && user.role !== "PARTNER") throw new AppError("Esta cuenta no es de un socio de la API.", 401);
  if (context === "vendor" && user.role !== "VENDOR" && user.role !== "VENDOR_STAFF") throw new AppError("Esta cuenta no es de vendedor.", 401);
  if (context === "agent" && user.role !== "SALES_AGENT") throw new AppError("Esta cuenta no es de agente de ventas.", 401);
  if (realmForContext(context) === "customer" && user.role !== "CUSTOMER") throw new AppError("Esta cuenta no es de cliente.", 401);
}

// Mensaje cuando el correo no tiene cuenta del lado que se usó.
function noAccountMessage(context) {
  if (context === "admin") return "No existe ninguna cuenta de administrador con ese correo.";
  if (context === "partner") return "No existe ninguna cuenta de socio con ese correo.";
  if (context === "vendor") return "No existe ninguna cuenta de vendedor con ese correo.";
  if (context === "agent") return "No existe ninguna cuenta de agente de ventas con ese correo.";
  return "No existe ninguna cuenta de cliente con ese correo.";
}

// Bloque 47/60: mismo largo/TTL que el reset de contraseña, pero en campos
// propios (twoFactorCodeHash/twoFactorCodeExpiresAt) — un reset en curso y
// un código de login en curso nunca se pisan entre sí.
const TWO_FACTOR_CODE_LENGTH = 6;
// Bloque 46 (pedido explícito — "la espera de vencimiento del código de 10
// minutos la bajaremos a 5 minutos"): mostrado como cuenta regresiva real
// en el frontend (Account.jsx) — al llegar a cero, se habilita un botón de
// reenviar (vuelve a pegarle a este mismo endpoint de login, que siempre
// genera un código nuevo).
const TWO_FACTOR_CODE_TTL_MINUTES = CODE_TTL_MINUTES;

// Bloque 60/183: mismo código de 6 dígitos que usa el reset de contraseña
// (forgotPassword más abajo) — login() lo reusa tal cual para el primer
// ingreso de un usuario de sistema (mustSetPassword), en vez de armar un
// segundo generador redundante.
const RESET_CODE_LENGTH = 6;
const RESET_CODE_TTL_MINUTES = CODE_TTL_MINUTES;

function generateResetCode() {
  return numericCode(RESET_CODE_LENGTH);
}

export async function login(req, res) {
  const data = loginSchema.parse(req.body);

  const user = await findAccountByEmail(data.email, realmForContext(data.context));
  if (!user) throw new AppError(noAccountMessage(data.context), 401);

  assertRoleMatchesContext(user, data.context);

  // Bloque 183 (pedido explícito — "el sistema automáticamente detecte que
  // ese usuario no tiene una contraseña válida aún, y se le enviará un
  // código... para ingresar su nueva contraseña"): se chequea ANTES que la
  // contraseña — su passwordHash es un valor aleatorio que nadie conoce
  // (ver createMyStaff/resetMyStaffPassword, vendorStaff.controller.js), un
  // bcrypt.compare contra eso siempre falla igual, así que ni tiene sentido
  // intentarlo. Reusa el flujo YA existente de "olvidé mi contraseña"
  // (mismo resetCodeHash, mismo email, mismo verify-reset-code/reset-password)
  // — nunca un sistema de códigos paralelo.
  if (user.mustSetPassword) {
    const code = generateResetCode();
    const resetCodeHash = await bcrypt.hash(code, 10);
    const resetCodeExpiresAt = new Date(Date.now() + RESET_CODE_TTL_MINUTES * 60 * 1000);
    await prisma.user.update({ where: { id: user.id }, data: { resetCodeHash, resetCodeExpiresAt, resetCodeAttempts: 0 } });
    await sendPasswordResetEmail(user, code);
    return res.json({ requiresPasswordSetup: true, email: user.email });
  }

  if (!data.password) throw new AppError("Ingresa tu contraseña.", 400);
  const valid = await bcrypt.compare(data.password, user.passwordHash);
  if (!valid) throw new AppError("La contraseña es incorrecta.", 401);

  // isSuspended ya existía (Bloque 4, "Suspender" en AdminCustomers.jsx) pero
  // nunca se chequeaba acá — el botón no bloqueaba nada de verdad. Bloque 12
  // reusa este mismo flag para el soft-delete (deletedAt + isSuspended
  // juntos), así que este chequeo ahora es la pieza que realmente lo hace.
  if (user.isSuspended) throw new AppError("Esta cuenta no está disponible.", 403);

  // Bloque 60 (pedido explícito): el código de login pasa a ser obligatorio
  // para TODAS las cuentas (antes era opt-in vía user.twoFactorEnabled) —
  // se salta ÚNICAMENTE si este navegador ya quedó marcado de confianza
  // para ESTA cuenta puntual mientras haya usado la cuenta en los últimos 15 días (ver lib/sessionPolicy.js).
  const trustedDevice = data.deviceToken
    ? await prisma.trustedDevice.findFirst({
        where: { userId: user.id, tokenHash: hashToken(data.deviceToken), expiresAt: { gt: new Date() } },
      })
    : null;

  // Bloque 273 (pedido explícito): si la persona activó la app autenticadora, esa es la forma
  // PREDETERMINADA del segundo paso: no se envía correo. Se devuelve un `challengeToken`
  // firmado y de corta vida (prueba que ya puso bien la contraseña) para poder pedir, solo si
  // lo necesita, el código por correo (POST /auth/2fa/email-code).
  if (!trustedDevice && user.totpEnabledAt) {
    const challengeToken = jwt.sign({ sub: user.id, purpose: "2fa-challenge" }, env.jwtSecret, { expiresIn: "10m" });
    return res.json({ requiresTwoFactor: true, method: "totp", email: user.email, challengeToken });
  }

  if (!trustedDevice) {
    const code = numericCode(TWO_FACTOR_CODE_LENGTH);
    const twoFactorCodeHash = await bcrypt.hash(code, 10);
    const twoFactorCodeExpiresAt = new Date(Date.now() + TWO_FACTOR_CODE_TTL_MINUTES * 60 * 1000);
    await prisma.user.update({ where: { id: user.id }, data: { twoFactorCodeHash, twoFactorCodeExpiresAt, twoFactorCodeAttempts: 0 } });
    const emailResult = await sendTwoFactorCodeEmail(user, code);
    // Bug real reportado en vivo — primer arranque en un hosting nuevo, sin
    // ninguna integración de correo configurada todavía: el código se
    // generaba y guardaba bien, pero el correo real nunca salía (Resend sin
    // configurar o con una clave inválida) y no había NINGUNA forma de leer
    // ese código — el propio admin quedaba trabado afuera de su cuenta, sin
    // poder entrar para configurar el correo que hace falta para poder
    // entrar. Fallback SOLO cuando el envío realmente falló: mismo código
    // real (aleatorio, vence en TWO_FACTOR_CODE_TTL_MINUTES, se usa una
    // sola vez) que ya se generó arriba — nunca un código fijo/adivinable —
    // quedó en el log del servidor (visible solo desde el dashboard de
    // Render, nunca en la respuesta HTTP ni en ningún lugar público) para
    // que el propio dueño de la infraestructura pueda leerlo a mano
    // mientras arregla el envío real. Nunca se activa si el correo salió
    // bien.
    if (!emailResult.ok) {
      console.warn(`[2FA] No se pudo enviar el código por correo (${emailResult.error}) — código de emergencia para ${user.email}: ${code} (vence en ${TWO_FACTOR_CODE_TTL_MINUTES} min)`);
    }
    // Bloque 46 (pedido explícito — "la espera... se mostrará como un
    // contador regresivo"): expiresAt real (no solo "5 minutos" fijo en el
    // frontend) — así la cuenta regresiva es exacta incluso si hay latencia
    // de red entre que el backend generó el código y el navegador la
    // arranca, y sigue siendo exacta después de un reenvío.
    return res.json({ requiresTwoFactor: true, method: "email", email: user.email, twoFactorExpiresAt: twoFactorCodeExpiresAt });
  }

  // Navegador de confianza válido: se le renuevan los 15 días desde ahora (ventana rodante, ver lib/sessionPolicy.js).
  await prisma.trustedDevice.update({
    where: { id: trustedDevice.id },
    data: { lastUsedAt: new Date(), expiresAt: new Date(Date.now() + TRUSTED_DEVICE_TTL_MS) },
  });
  // Bloque 62: login exitoso — cliente, vendedor y admin por igual, una
  // sola tabla User. Lo usa el cron de inactividad de vendedor
  // (vendorLifecycle.job.js) para el recordatorio de 7 días y la
  // suspensión automática a los 90.
  await prisma.user.update({ where: { id: user.id }, data: { lastLoginAt: new Date() } });

  const tokens = await createSession(user, data.browserId, req.get("user-agent"));
  res.json({ user: await accountPayload(user), ...tokens });
}

const emailCodeSchema = z.object({ challengeToken: z.string().min(10) });

// Bloque 273: "no tengo acceso a mi app": envía el código por correo. Solo con el token que
// entregó el login tras validar la contraseña, así nadie puede disparar correos a cuentas ajenas.
export async function sendLoginEmailCode(req, res) {
  const { challengeToken } = emailCodeSchema.parse(req.body);
  let payload;
  try {
    payload = jwt.verify(challengeToken, env.jwtSecret, { algorithms: ["HS256"] });
  } catch {
    throw new AppError("La sesión de verificación venció. Vuelve a iniciar sesión.", 401);
  }
  if (payload.purpose !== "2fa-challenge") throw new AppError("Token inválido.", 401);
  const user = await prisma.user.findUnique({ where: { id: payload.sub } });
  if (!user || user.isSuspended || user.deletedAt) throw new AppError("Esta cuenta no está disponible.", 403);
  const twoFactorExpiresAt = await issueEmailTwoFactorCode(user);
  res.json({ ok: true, twoFactorExpiresAt });
}

// Envía un código de un solo uso al correo de una persona ya autenticada (p. ej. para
// desactivar la app autenticadora si perdió el teléfono).
export async function sendMyEmailCode(req, res) {
  const user = await prisma.user.findUnique({ where: { id: req.user.id } });
  if (!user) throw new AppError("Usuario no encontrado.", 404);
  const twoFactorExpiresAt = await issueEmailTwoFactorCode(user);
  res.json({ ok: true, twoFactorExpiresAt });
}

async function issueEmailTwoFactorCode(user) {
  const code = numericCode(TWO_FACTOR_CODE_LENGTH);
  const twoFactorCodeHash = await bcrypt.hash(code, 10);
  const twoFactorCodeExpiresAt = new Date(Date.now() + TWO_FACTOR_CODE_TTL_MINUTES * 60 * 1000);
  await prisma.user.update({ where: { id: user.id }, data: { twoFactorCodeHash, twoFactorCodeExpiresAt, twoFactorCodeAttempts: 0 } });
  const emailResult = await sendTwoFactorCodeEmail(user, code);
  if (!emailResult.ok) console.warn(`[2FA] No se pudo enviar el código por correo (${emailResult.error}) — código de emergencia para ${user.email}: ${code}`);
  return twoFactorCodeExpiresAt;
}

const verifyTwoFactorSchema = z.object({
  email: emailField(),
  code: z.string().length(TWO_FACTOR_CODE_LENGTH),
  browserId: z.string().nullish(),
  // Formulario que se usó: decide en qué lado se busca la cuenta (la misma persona puede tener una de cliente y otra de
  // vendedor con este correo, y cada una tiene su propio código).
  context: contextField,
  // Prueba de que la contraseña ya se validó (la entrega login()). Sin ella la app autenticadora no
  // se acepta: antes bastaban el correo y el código de la app para entrar sin contraseña.
  challengeToken: z.string().nullish(),
});

// true solo si el token es un reto 2FA vigente emitido por login() para ESTA cuenta.
function isChallengeFor(user, challengeToken) {
  if (!user || !challengeToken) return false;
  try {
    const payload = jwt.verify(challengeToken, env.jwtSecret, { algorithms: ["HS256"] });
    return payload.purpose === "2fa-challenge" && payload.sub === user.id;
  } catch {
    return false;
  }
}

export async function verifyTwoFactorLogin(req, res) {
  const { email, code, browserId, context, challengeToken } = verifyTwoFactorSchema.parse(req.body);
  const user = await findAccountByEmail(email, realmForContext(context));

  // Bloque 273: el código puede ser el de la app autenticadora (predeterminado, si la tiene
  // activada) o el enviado al correo (siempre disponible como respaldo).
  // La app solo cuenta como segundo factor si la contraseña ya pasó (challengeToken del login).
  // La app tiene su propio tope de intentos (consumeTotpCode); el de abajo es el del código del correo.
  const viaApp = user && isChallengeFor(user, challengeToken) ? await consumeTotpCode(user, code) : false;
  const emailCodeLive = !viaApp && !!user?.twoFactorCodeHash && !!user?.twoFactorCodeExpiresAt && user.twoFactorCodeExpiresAt.getTime() > Date.now();
  if (emailCodeLive) await takeCodeAttempt("user", user.id, "twoFactorCodeAttempts");
  const valid = viaApp || (emailCodeLive ? await bcrypt.compare(code, user.twoFactorCodeHash) : false);
  if (!valid) throw new AppError("Código inválido o vencido.", 400);

  // Misma regla que login(): una cuenta suspendida o eliminada no abre sesión aunque el código sea válido.
  if (user.isSuspended || user.deletedAt) throw new AppError("Esta cuenta no está disponible.", 403);

  assertRoleMatchesContext(user, context);

  // El código se invalida al usarlo — no se puede reutilizar para un segundo
  // login. Bloque 62: mismo update ya de paso registra el login exitoso.
  await prisma.user.update({
    where: { id: user.id },
    data: { twoFactorCodeHash: null, twoFactorCodeExpiresAt: null, twoFactorCodeAttempts: 0, lastLoginAt: new Date() },
  });

  // Bloque 60: este navegador acaba de probar que tiene acceso al correo de
  // la cuenta — queda marcado de confianza (15 días que se renuevan con el uso) (no se le va a
  // volver a pedir el código hasta que expire o inicie sesión desde otro
  // navegador/dispositivo).
  const deviceToken = await issueTrustedDevice(user.id);
  const tokens = await createSession(user, browserId, req.get("user-agent"));
  res.json({ user: await accountPayload(user), ...tokens, deviceToken });
}

export async function me(req, res) {
  const user = await prisma.user.findUnique({ where: { id: req.user.id } });
  if (!user) throw new AppError("Usuario no encontrado.", 404);
  // Soporte solo recibe lo que el panel necesita para abrirse, sin los datos personales del dueño.
  if (req.user.support) {
    const { id, role, fullName, email, deletionRequestedAt } = user;
    return res.json({ user: { id, role, fullName, email, deletionRequestedAt, needsStore: false, support: true } });
  }
  res.json({ user: await accountPayload(user) });
}

const refreshSchema = z.object({ refreshToken: z.string() });

// Bloque 60: reescrito contra Session (antes era solo jwt.verify contra un
// refresh token JWT sin estado, nunca chequeaba isSuspended/deletedAt acá).
// Ventana rodante: cada refresh exitoso extiende la Session otros 30 días,
// así que un dispositivo en uso activo nunca la pierde por vencimiento.
export async function refresh(req, res) {
  const { refreshToken } = refreshSchema.parse(req.body);

  const session = await prisma.session.findUnique({ where: { refreshTokenHash: hashToken(refreshToken) } });
  if (!session || session.revokedAt || session.expiresAt.getTime() < Date.now()) {
    throw new AppError("Sesión inválida o expirada.", 401);
  }
  if (isSessionIdle(session)) {
    await revokeSession(session.id);
    throw new AppError(IDLE_MESSAGE, 401, { reason: "idle" });
  }

  const user = await prisma.user.findUnique({ where: { id: session.userId } });
  if (!user || user.isSuspended || user.deletedAt) throw new AppError("Esta cuenta no está disponible.", 403);

  await prisma.session.update({
    where: { id: session.id },
    data: { lastUsedAt: new Date(), expiresAt: new Date(Date.now() + SESSION_TTL_MS) },
  });
  // La cuenta está en uso: el navegador de confianza no vence mientras tanto.
  await prisma.trustedDevice.updateMany({
    where: { userId: user.id, expiresAt: { gt: new Date() } },
    data: { lastUsedAt: new Date(), expiresAt: new Date(Date.now() + TRUSTED_DEVICE_TTL_MS) },
  });

  const accessToken = jwt.sign({ sub: user.id, role: effectiveRole(user.role), lvl: adminLevelOf(user.role) ?? undefined, sid: session.id }, env.jwtSecret, { expiresIn: "1h" });
  res.json({ accessToken });
}

const logoutSchema = z.object({ refreshToken: z.string().optional(), pushEndpoint: z.string().url().max(1000).nullish().catch(null) });

// Bloque 60 (pedido explícito): "se debe limpiar bien cuando se cierra la
// sesión" — antes cerrar sesión solo borraba el token del lado del
// cliente, el servidor lo seguía aceptando como si nada. Acá se revoca la
// Session de verdad; como el access token lleva `sid` y `authenticate` lo
// valida contra la DB en cada request, el efecto es inmediato. No exige
// `authenticate` (mismo criterio que refresh(): tener el refresh token ES
// la credencial) — así funciona incluso si el access token ya venció.
export async function logout(req, res) {
  const { refreshToken, pushEndpoint } = logoutSchema.parse(req.body);
  if (refreshToken) {
    const session = await prisma.session.findFirst({
      where: { refreshTokenHash: hashToken(refreshToken), revokedAt: null },
      select: { id: true, userId: true },
    });
    if (session) {
      await prisma.session.update({ where: { id: session.id }, data: { revokedAt: new Date() } });
      // Este dispositivo deja de recibir los avisos de esa persona. Solo se borra si la suscripción es suya: quien no
      // tiene su refresh token no puede quitarle avisos a nadie.
      if (pushEndpoint) await prisma.pushSubscription.deleteMany({ where: { endpoint: pushEndpoint, userId: session.userId } });
    }
  }
  res.status(204).send();
}

// Bloque 60 (pedido explícito): "Cerrar sesión en todos los dispositivos" —
// revoca TODAS las sesiones activas del usuario y borra TODOS sus
// dispositivos de confianza, así que cualquier otro navegador/pestaña
// logueado pierde el acceso en su próximo request, y el próximo login en
// cualquier lado vuelve a pedir el código.
export async function logoutAllDevices(req, res) {
  await prisma.session.updateMany({ where: { userId: req.user.id, revokedAt: null }, data: { revokedAt: new Date() } });
  await prisma.trustedDevice.deleteMany({ where: { userId: req.user.id } });
  res.json({ ok: true });
}

// --- Bloque 211 (pedido explícito — auto-eliminación de cuenta, cliente,
// vendedor o personal, con 30 días de gracia) -------------------------------
// A propósito NUNCA toca isSuspended (ese campo sigue siendo 100% del
// borrado instantáneo que dispara un admin, ver admin.controller.js) — acá
// solo se guarda deletionRequestedAt, así que el login/refresh de siempre
// sigue funcionando sin cambios durante todo el período de gracia; lo que
// cambia es que el panel (VendorLayout.jsx/CustomerPanel.jsx/
// StaffProfile.jsx) le muestra el aviso de baja en vez del panel real
// mientras ese campo esté seteado.
const GRACE_PERIOD_DAYS = 30;

const deleteAccountSchema = z.object({ password: z.string().min(1, "Escribe tu contraseña.") });

// Motivo que pone la baja propia. Al cancelarla solo se desbloquea la tienda si el bloqueo tiene ESTE motivo: un bloqueo del
// admin, una suspensión por fraude o una eliminación pendiente del admin se conservan (auditoría run-2).
const SELF_DELETION_BLOCK_REASON = "El vendedor solicitó eliminar su cuenta.";

export async function requestAccountDeletion(req, res) {
  const { password } = deleteAccountSchema.parse(req.body);
  const user = await prisma.user.findUnique({ where: { id: req.user.id }, include: { vendor: true } });
  if (!user) throw new AppError("Usuario no encontrado.", 404);
  if (user.deletedAt) throw new AppError("Esta cuenta no está disponible.", 403);
  if (user.deletionRequestedAt) throw new AppError("Ya habías pedido eliminar tu cuenta.", 400);

  const valid = await bcrypt.compare(password, user.passwordHash);
  if (!valid) throw new AppError("Contraseña incorrecta.", 401);

  const now = new Date();
  const scheduledFor = new Date(now.getTime() + GRACE_PERIOD_DAYS * 24 * 60 * 60 * 1000);

  await prisma.$transaction([
    prisma.user.update({ where: { id: user.id }, data: { deletionRequestedAt: now } }),
    ...(user.vendor
      ? [
          prisma.vendor.update({
            where: { id: user.vendor.id },
            data: {
              isBlocked: true,
              blockReason: user.vendor.blockReason ?? SELF_DELETION_BLOCK_REASON,
              blockedAt: user.vendor.blockedAt ?? now,
              deletionRequestedAt: now,
            },
          }),
        ]
      : []),
  ]);

  if (user.vendor) {
    void logVendorLifecycle({
      vendorId: user.vendor.id,
      actorId: user.id,
      actorRole: "VENDOR",
      action: LIFECYCLE_ACTIONS.deletionRequested,
      description: `Pidió eliminar su cuenta y la tienda ${user.vendor.companyName}. Se elimina el ${scheduledFor.toISOString().slice(0, 10)} si no lo cancela.`,
      req,
      clientInfo: req.body?.clientInfo,
      extra: { scheduledFor },
    });
  }
  await sendAccountDeletionRequestedEmail(user, scheduledFor);
  res.json({ scheduledFor });
}

export async function cancelAccountDeletion(req, res) {
  const user = await prisma.user.findUnique({ where: { id: req.user.id }, include: { vendor: true } });
  if (!user) throw new AppError("Usuario no encontrado.", 404);
  if (!user.deletionRequestedAt) throw new AppError("Tu cuenta no está en proceso de eliminación.", 400);
  if (user.vendor) {
    void logVendorLifecycle({
      vendorId: user.vendor.id,
      actorId: user.id,
      actorRole: "VENDOR",
      action: LIFECYCLE_ACTIONS.deletionCancelled,
      description: `Canceló la eliminación de la tienda ${user.vendor.companyName}.`,
      req,
    });
  }

  await prisma.$transaction([
    prisma.user.update({ where: { id: user.id }, data: { deletionRequestedAt: null, deletionReminderSentAt: null } }),
    // Solo se desbloquea la tienda si el bloqueo lo causó esta misma baja. Si ya estaba bloqueada por el admin o por
    // moderación, se limpia la marca de baja y el bloqueo sigue.
    ...(user.vendor?.deletionRequestedAt
      ? [
          prisma.vendor.update({
            where: { id: user.vendor.id },
            data:
              user.vendor.blockReason === SELF_DELETION_BLOCK_REASON && !user.vendor.fraudSuspendedAt && !user.vendor.adminDeletionRequestedAt
                ? { isBlocked: false, blockReason: null, blockedAt: null, deletionRequestedAt: null }
                : { deletionRequestedAt: null },
          }),
        ]
      : []),
  ]);

  await sendAccountDeletionReactivatedEmail(user);
  res.json({ ok: true });
}

// --- Reset de contraseña por código (cliente, vendedor y admin comparten la
// misma tabla User/flujo — no hay un sistema paralelo por rol) -------------
// RESET_CODE_LENGTH/RESET_CODE_TTL_MINUTES/generateResetCode ahora viven
// arriba, junto a login() (Bloque 183) — la primera vez que este archivo
// necesitó ese código fue de ahí para abajo, ahora también lo usa login().

// Cada comprobación gasta un intento del código (takeCodeAttempt), también la previa de verifyResetCode: si no, esa ruta
// servía para probar códigos sin tope.
async function isResetCodeValid(user, code) {
  if (!user || !user.resetCodeHash || !user.resetCodeExpiresAt) return false;
  if (user.resetCodeExpiresAt.getTime() < Date.now()) return false;
  await takeCodeAttempt("user", user.id, "resetCodeAttempts");
  return bcrypt.compare(code, user.resetCodeHash);
}

// `context`: formulario desde el que se pide (cada cuenta tiene su propia contraseña aunque compartan correo).
const forgotPasswordSchema = z.object({ email: emailField(), context: contextField });

// Bloque 279 (pedido explícito — "cualquier persona pone un correo y el sistema dice que envió el
// código aunque ese correo no esté registrado: debe avisar que no está registrado y no enviar el
// código por gusto"): antes la respuesta era genérica para no revelar qué correos existen. Se
// cambió a propósito: si el correo no tiene cuenta, se dice y NO se manda nada. Contrapartida
// conocida: quien consulta puede saber si un correo está registrado, por eso la ruta sigue detrás
// de passwordResetRateLimit.
export async function forgotPassword(req, res) {
  const { email, context } = forgotPasswordSchema.parse(req.body);
  const user = await findAccountByEmail(email, realmForContext(context));
  if (!user || user.deletedAt) throw new AppError(`${noAccountMessage(context)} Revisa que esté bien escrito o crea una cuenta.`, 404);

  const code = generateResetCode();
  const resetCodeHash = await bcrypt.hash(code, 10);
  const resetCodeExpiresAt = new Date(Date.now() + RESET_CODE_TTL_MINUTES * 60 * 1000);
  await prisma.user.update({ where: { id: user.id }, data: { resetCodeHash, resetCodeExpiresAt, resetCodeAttempts: 0 } });
  await sendPasswordResetEmail(user, code);

  res.json({ ok: true, message: "Te enviamos un código de verificación a tu correo.", codeExpiresAt: resetCodeExpiresAt });
}

const verifyResetCodeSchema = z.object({ email: emailField(), code: z.string().length(RESET_CODE_LENGTH), context: contextField });

// Chequeo previo (no consume el código) para dar feedback inmediato en el
// paso 2 del flujo antes de mostrarle al usuario los campos de contraseña
// nueva — la validación real y definitiva se repite en resetPassword.
export async function verifyResetCode(req, res) {
  const { email, code, context } = verifyResetCodeSchema.parse(req.body);
  const user = await findAccountByEmail(email, realmForContext(context));
  const valid = await isResetCodeValid(user, code);
  if (!valid) throw new AppError("Código inválido o vencido.", 400);
  // El código correcto devuelve los intentos: resetPassword lo vuelve a comprobar y quien acertó al quinto intento no puede
  // quedar bloqueado en el paso siguiente.
  await prisma.user.update({ where: { id: user.id }, data: { resetCodeAttempts: 0 } });
  res.json({ valid: true });
}

const resetPasswordSchema = z
  .object({
    email: emailField(),
    code: z.string().length(RESET_CODE_LENGTH),
    newPassword: z.string().min(8),
    confirmPassword: z.string().min(8),
    context: contextField,
  })
  .refine((d) => d.newPassword === d.confirmPassword, { message: "Las contraseñas no coinciden.", path: ["confirmPassword"] });

export async function resetPassword(req, res) {
  const data = resetPasswordSchema.parse(req.body);

  const user = await findAccountByEmail(data.email, realmForContext(data.context));
  const valid = await isResetCodeValid(user, data.code);
  if (!valid) throw new AppError("Código inválido o vencido.", 400);

  const passwordHash = await bcrypt.hash(data.newPassword, 10);
  // El código se invalida al usarlo — no se puede reutilizar para un segundo
  // reset. Bloque 183: mustSetPassword:false acá es lo que cierra el ciclo
  // del primer login de un usuario de sistema — a partir de este momento
  // esa contraseña recién puesta es la real, login() ya no vuelve a mandar
  // por este mismo camino la próxima vez.
  // Con la contraseña nueva se cierran TODAS las sesiones y se olvida el dispositivo de confianza (como logoutAllDevices):
  // quien restablece suele ser alguien que perdió el control de su cuenta, y antes la sesión del intruso seguía viva (su
  // refresh token la renovaba 30 días) y su dispositivo de confianza le saltaba el código del login. Todo junto, para que
  // no quede la contraseña cambiada con las sesiones abiertas.
  await prisma.$transaction([
    prisma.user.update({
      where: { id: user.id },
      data: { passwordHash, resetCodeHash: null, resetCodeExpiresAt: null, resetCodeAttempts: 0, mustSetPassword: false },
    }),
    prisma.session.updateMany({ where: { userId: user.id, revokedAt: null }, data: { revokedAt: new Date() } }),
    prisma.trustedDevice.deleteMany({ where: { userId: user.id } }),
  ]);

  res.json({ ok: true });
}

// --- Perfil propio (Bloque 47) — genéricos para cualquier rol logueado, no
// duplicados por admin/vendedor/cliente: AdminProfile.jsx y
// VendorProfile.jsx pegan a los mismos dos endpoints. -----------------------

// Bloque 71 (pedido explícito): cambiar de correo deja de ser directo — 2
// pasos, mismo criterio que el reset de contraseña/2FA (código propio,
// nunca reutiliza resetCodeHash/twoFactorCodeHash). El código va SIEMPRE al
// correo VIEJO (el que ya está en la cuenta) — es la prueba de que quien
// pide el cambio de verdad tiene acceso a esa cuenta, no al correo nuevo
// (cualquiera puede escribir un correo ajeno en el formulario). Letras +
// números (no solo dígitos, pedido explícito) — más largo y con más
// alfabeto que el reset/2FA (6 dígitos) porque acá el propio código ES la
// autorización final del cambio, no un segundo factor sobre un login ya en curso.
const EMAIL_CHANGE_CODE_LENGTH = 8;
const EMAIL_CHANGE_CODE_TTL_MINUTES = CODE_TTL_MINUTES;
const EMAIL_CHANGE_CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // sin 0/O/1/I — ambiguos al transcribir a mano

function generateEmailChangeCode() {
  let code = "";
  for (let i = 0; i < EMAIL_CHANGE_CODE_LENGTH; i++) {
    code += EMAIL_CHANGE_CODE_ALPHABET[randomInt(EMAIL_CHANGE_CODE_ALPHABET.length)];
  }
  return code;
}

const requestEmailChangeSchema = z.object({ newEmail: emailField(), currentPassword: z.string().min(1) });

export async function requestMyEmailChange(req, res) {
  const { newEmail, currentPassword } = requestEmailChangeSchema.parse(req.body);

  const user = await prisma.user.findUnique({ where: { id: req.user.id } });
  if (!user) throw new AppError("Usuario no encontrado.", 404);

  const valid = await bcrypt.compare(currentPassword, user.passwordHash);
  if (!valid) throw new AppError("La contraseña actual no es correcta.", 401);

  // Nunca dos cuentas del mismo lado con el mismo correo (lib/accountRealm.js); una de cliente y otra de vendedor sí.
  // Sin distinguir mayúsculas: una variante en mayúsculas de un correo ajeno no puede pasar como libre.
  if (await emailTakenInRealm(newEmail, realmForRole(user.role), user.id)) throw new AppError("Ese correo ya está en uso por otra cuenta.", 409);
  // Tampoco un correo que está en la lista negra (de otra persona).
  await assertNotBlacklisted({ email: newEmail }, { userId: user.id });

  // Bloque 275: para el administrador, antes de iniciar el cambio de correo se confirma con un código.
  if (isStaffRole(user.role) && !(await confirmActionCode(req, res, "ADMIN_EMAIL_CHANGE"))) return;

  const code = generateEmailChangeCode();
  const emailChangeCodeHash = await bcrypt.hash(code, 10);
  const emailChangeCodeExpiresAt = new Date(Date.now() + EMAIL_CHANGE_CODE_TTL_MINUTES * 60 * 1000);

  await prisma.user.update({
    where: { id: user.id },
    data: { pendingEmail: newEmail, emailChangeCodeHash, emailChangeCodeExpiresAt },
  });

  await sendEmailChangeCodeEmail(user, code, newEmail);

  res.json({ ok: true });
}

const confirmEmailChangeSchema = z.object({ code: z.string().min(1) });

export async function confirmMyEmailChange(req, res) {
  const { code } = confirmEmailChangeSchema.parse(req.body);

  const user = await prisma.user.findUnique({ where: { id: req.user.id } });
  if (!user) throw new AppError("Usuario no encontrado.", 404);

  const valid =
    user.pendingEmail && user.emailChangeCodeHash && user.emailChangeCodeExpiresAt && user.emailChangeCodeExpiresAt.getTime() > Date.now()
      ? await bcrypt.compare(code.trim().toUpperCase(), user.emailChangeCodeHash)
      : false;
  if (!valid) throw new AppError("Código inválido o vencido.", 400);

  // Otra cuenta del mismo lado pudo tomar ese correo mientras el código estaba pendiente.
  if (await emailTakenInRealm(user.pendingEmail, realmForRole(user.role), user.id)) throw new AppError("Ese correo ya está en uso por otra cuenta.", 409);
  const updated = await prisma.user.update({
    where: { id: user.id },
    data: { email: user.pendingEmail, pendingEmail: null, emailChangeCodeHash: null, emailChangeCodeExpiresAt: null },
  });

  // Bloque 71 (pedido explícito): "el usuario viejo debe dejar de aparecer
  // en el sistema para evitar que siga teniendo acceso" — se revoca TODA
  // sesión activa (incluida la que acaba de confirmar el cambio, mismo
  // criterio que logoutAllDevices) y se borran los dispositivos de
  // confianza; como `authenticate` valida la sesión contra la DB en cada
  // request (ver middleware/auth.js), el efecto es inmediato — el próximo
  // request de cualquier pestaña, incluida esta, recibe 401 y tiene que
  // loguearse de nuevo, ya con el correo nuevo.
  await prisma.session.updateMany({ where: { userId: user.id, revokedAt: null }, data: { revokedAt: new Date() } });
  await prisma.trustedDevice.deleteMany({ where: { userId: user.id } });

  res.json({ user: publicUser(updated) });
}

const updatePasswordSchema = z
  .object({
    currentPassword: z.string().min(1),
    newPassword: z.string().min(8),
    confirmPassword: z.string().min(8),
  })
  .refine((d) => d.newPassword === d.confirmPassword, { message: "Las contraseñas no coinciden.", path: ["confirmPassword"] });

export async function updateMyPassword(req, res) {
  const { currentPassword, newPassword } = updatePasswordSchema.parse(req.body);

  const user = await prisma.user.findUnique({ where: { id: req.user.id } });
  if (!user) throw new AppError("Usuario no encontrado.", 404);

  const valid = await bcrypt.compare(currentPassword, user.passwordHash);
  if (!valid) throw new AppError("La contraseña actual no es correcta.", 401);

  // Bloque 275 (pedido explícito): el administrador, después de poner la contraseña actual y las
  // dos nuevas, confirma el cambio con un código enviado a su correo.
  if (isStaffRole(user.role) && !(await confirmActionCode(req, res, "ADMIN_PASSWORD_CHANGE"))) return;

  const passwordHash = await bcrypt.hash(newPassword, 10);
  // Se cierran las demás sesiones (no la de quien cambia la contraseña): si alguien más tenía la cuenta abierta, cambiar la
  // contraseña tiene que sacarlo. El dispositivo de confianza se conserva: sin la contraseña nueva no sirve para entrar, y
  // borrarlo le volvería a pedir el código a la propia persona en su dispositivo. `closedSessions` deja que la pantalla
  // avise "Cerramos tu sesión en los demás dispositivos".
  const [, closed] = await prisma.$transaction([
    prisma.user.update({ where: { id: user.id }, data: { passwordHash } }),
    prisma.session.updateMany({ where: { userId: user.id, revokedAt: null, id: { not: req.user.sid } }, data: { revokedAt: new Date() } }),
  ]);
  res.json({ ok: true, closedSessions: closed.count });
}

// Nombre y apellidos privados del administrador ("Mi perfil" → "Datos
// personales"). Solo los ve el propio admin: viajan únicamente en las
// respuestas de su propia cuenta (publicUser) y nunca se usan en correos,
// notificaciones ni prompts de IA. No piden código de confirmación por
// correo: no son una acción sensible. Para otros roles se ignoran.
const personalNameField = z
  .string()
  .trim()
  .max(60, "Máximo 60 caracteres.")
  .nullable()
  .optional()
  .transform((v) => (v ? v : null));

const updatePersonalSchema = z.object({
  firstName: personalNameField,
  lastName: personalNameField,
});

// Teléfono del admin: a ese número le llegan sus avisos por WhatsApp después de confirmarlo con un código (Mi perfil).
// Si lo cambia, la confirmación anterior deja de valer sola (se compara con el número confirmado) y debe confirmar el nuevo.
const adminPhoneSchema = z.object({
  phone: z.union([z.string().trim().regex(E164_REGEX, "El teléfono debe incluir el código del país."), z.literal("")]),
});

export async function updateMyAdminPhone(req, res) {
  const { phone } = adminPhoneSchema.parse(req.body ?? {});
  const user = await prisma.user.findUnique({ where: { id: req.user.id } });
  if (!user || !isStaffRole(user.role)) throw new AppError("Solo para el equipo de la plataforma.", 403);
  // El número vinculado como emisor no sirve para recibir: se rechaza aquí para no llegar hasta el paso del código.
  if (phone && samePhone(phone, (await getSession()).phone)) {
    throw new AppError("Ese es el número de la plataforma, el que envía los mensajes. Pon aquí tu número personal.", 400);
  }
  const updated = await prisma.user.update({ where: { id: user.id }, data: { phone: phone || null } });
  res.json({ user: publicUser(updated) });
}

export async function updateMyPersonalData(req, res) {
  const { firstName, lastName } = updatePersonalSchema.parse(req.body ?? {});

  const user = await prisma.user.findUnique({ where: { id: req.user.id } });
  if (!user) throw new AppError("Usuario no encontrado.", 404);
  if (!isStaffRole(user.role)) return res.json({ user: publicUser(user) });

  const data = {};
  if (req.body && "firstName" in req.body) data.firstName = firstName;
  if (req.body && "lastName" in req.body) data.lastName = lastName;

  const updated = Object.keys(data).length ? await prisma.user.update({ where: { id: user.id }, data }) : user;
  res.json({ user: publicUser(updated) });
}
