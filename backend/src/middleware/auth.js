import jwt from "jsonwebtoken";
import { env } from "../config/env.js";
import { AppError } from "../utils/AppError.js";
import { prisma } from "../lib/prisma.js";
import { isSessionIdle, revokeSession, touchSession, IDLE_MESSAGE } from "../lib/sessionPolicy.js";
import { supportRoute, supportStatus } from "../lib/supportAccess.js";
import { runAsSupport } from "../lib/supportContext.js";

// Bloque 60: además de verificar firma/expiración del JWT, ahora valida el
// claim `sid` (id de la Session, ver auth.controller.js/createSession)
// contra la DB — antes un access token seguía siendo válido hasta su
// vencimiento natural (hasta 1h) sin importar que la sesión ya se hubiera
// cerrado/revocado ("cerrar sesión", "cerrar en todos los dispositivos",
// expiración por inactividad). Con este chequeo, una revocación tiene
// efecto inmediato en el próximo request, no solo cuando el token expira
// solo. Es un lookup por primary key por request (barato) — trade-off
// correcto dado que "limpiar bien la sesión" fue un pedido explícito.
export async function authenticate(req, res, next) {
  const header = req.headers.authorization;
  const token = header?.startsWith("Bearer ") ? header.slice(7) : null;
  if (!token) throw new AppError("No autenticado.", 401);

  let payload;
  try {
    // `algorithms` fijo a propósito (auditoría de seguridad): sin esto,
    // jwt.verify() confía en el campo "alg" que venga DENTRO del token para
    // decidir cómo validarlo — acá la app firma todo con HS256 nada más,
    // así que cualquier token que declare un algoritmo distinto (incluido
    // "none") se rechaza de entrada, sin intentar validarlo siquiera.
    payload = jwt.verify(token, env.jwtSecret, { algorithms: ["HS256"] });
  } catch {
    throw new AppError("Sesión inválida o expirada.", 401);
  }

  // El token de soporte tiene su propio camino. Cualquier otro token con propósito (el reto de dos pasos) no es una sesión.
  if (payload.purpose === "support") return authenticateSupport(payload, req, res, next);
  if (!payload.sid || payload.purpose) throw new AppError("Sesión inválida o expirada.", 401);
  const session = await prisma.session.findUnique({ where: { id: payload.sid }, select: { id: true, revokedAt: true, expiresAt: true, lastUsedAt: true } });
  if (!session || session.revokedAt || session.expiresAt.getTime() < Date.now()) {
    throw new AppError("Sesión inválida o expirada.", 401);
  }
  if (isSessionIdle(session)) {
    await revokeSession(session.id);
    throw new AppError(IDLE_MESSAGE, 401, { reason: "idle" });
  }
  touchSession(session, payload.sub);

  // sid: la sesión de este inicio de sesión (sirve, por ejemplo, para que el asistente abra una conversación nueva en cada una).
  // adminLevel "SUPPORT": agente de soporte (role ya llega como ADMIN; ver lib/roles.js). Un token sin ese dato es de un administrador completo.
  req.user = { id: payload.sub, role: payload.role, sid: payload.sid, adminLevel: payload.lvl ?? null };
  next();
}

const SUPPORT_OVER = "El acceso de soporte terminó. La tienda tiene que autorizarlo otra vez.";

// Soporte dentro del panel de una tienda (lib/supportAccess.js). En cada petición se comprueba que el admin siga con su
// sesión, que el permiso de la tienda siga vigente y que la ruta esté en la lista permitida. A partir de ahí la petición
// corre como el dueño de la tienda, y todo cambio queda anotado a nombre de soporte.
async function authenticateSupport(payload, req, res, next) {
  const [session, access] = await Promise.all([
    prisma.session.findUnique({ where: { id: String(payload.sid ?? "") }, select: { id: true, userId: true, revokedAt: true, expiresAt: true, lastUsedAt: true, user: { select: { role: true } } } }),
    prisma.supportAccess.findUnique({ where: { id: String(payload.grant ?? "") }, include: { vendor: { select: { id: true, userId: true, deletedAt: true } } } }),
  ]);
  const sessionOk = session && session.userId === payload.sub && ["ADMIN", "SUPPORT"].includes(session.user.role) && !session.revokedAt && session.expiresAt.getTime() > Date.now() && !isSessionIdle(session);
  if (!sessionOk) throw new AppError("Sesión inválida o expirada.", 401, { support: "over" });
  if (!access || supportStatus(access) !== "ACTIVE" || access.vendor.deletedAt) throw new AppError(SUPPORT_OVER, 401, { support: "over" });

  const path = `${req.baseUrl}${req.path}`;
  const rule = supportRoute(req.method, path);
  if (!rule) {
    // Un intento de cambiar algo fuera de lo permitido también queda a la vista de la tienda.
    if (!["GET", "HEAD", "OPTIONS"].includes(req.method)) recordSupportAction(access.id, payload.sub, req.method, path, "Intentó una acción que soporte no puede hacer", 403);
    throw new AppError("En modo soporte no se puede hacer esto.", 403, { support: "not_allowed" });
  }
  // La actividad mantiene viva la sesión del admin; la del dueño de la tienda no se toca.
  touchSession(session, payload.sub);
  if (rule.label) res.on("finish", () => recordSupportAction(access.id, payload.sub, req.method, path, rule.label, res.statusCode));

  const support = { accessId: access.id, adminId: payload.sub, vendorId: access.vendor.id, expiresAt: access.expiresAt };
  req.user = { id: access.vendor.userId, role: "VENDOR", sid: payload.sid, support };
  return runAsSupport(support, next);
}

function recordSupportAction(accessId, adminId, method, path, label, status) {
  prisma.supportAccessAction.create({ data: { accessId, adminId, method, path: path.slice(0, 200), label, status } }).catch((err) => console.error("[soporte] registro:", err?.message ?? err));
}

// Devuelve { id, role } si la petición trae un token de acceso de una sesión viva, o null (visitante).
// Mismo chequeo que `authenticate`: firma HS256, claim sid y sesión no revocada, no vencida, no inactiva y de
// esa misma cuenta. Los controladores con identidad opcional DEBEN usar esto y no jwt.verify directo: el token
// de reto 2FA y el de una sesión ya cerrada están firmados con el mismo secreto y no son una sesión.
export async function resolveSessionUser(req) {
  try {
    const header = req.headers.authorization;
    const token = header?.startsWith("Bearer ") ? header.slice(7) : null;
    if (!token) return null;
    const payload = jwt.verify(token, env.jwtSecret, { algorithms: ["HS256"] });
    if (!payload.sid || payload.purpose) return null;
    const session = await prisma.session.findUnique({ where: { id: payload.sid }, select: { id: true, userId: true, revokedAt: true, expiresAt: true, lastUsedAt: true } });
    if (!session || session.userId !== payload.sub || session.revokedAt || session.expiresAt.getTime() <= Date.now() || isSessionIdle(session)) return null;
    touchSession(session, payload.sub);
    return { id: payload.sub, role: payload.role, adminLevel: payload.lvl ?? null };
  } catch {
    return null; // token inválido o vencido: se trata como visitante
  }
}

// Identifica a la persona SI trae una sesión válida, y sigue sin ella (visitante). Nunca responde 401.
export async function optionalAuth(req, _res, next) {
  const user = await resolveSessionUser(req);
  if (user) req.user = user;
  next();
}
