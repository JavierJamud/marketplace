import { AppError } from "../utils/AppError.js";

// Agentes de soporte (lib/roles.js): entran al panel de administración, pero solo a lo que necesitan para atender a las tiendas.
// Lista blanca por sección (nunca "todo menos X"): una sección nueva del admin queda cerrada para soporte hasta que se agregue aquí.
// Dentro de lo permitido se cierran, además, las acciones que mueven dinero, borran para siempre o cambian el acceso de una cuenta.
const ALLOWED = [
  "dashboard", "section-counts", "notifications", "search",
  "vendors", "vendor-staff", "vendor-staff-sales", "vendor-notices", "deleted-vendors", "change-requests",
  "verifications", "verification-archive", "subscription-payments", "subscriptions",
  "orders", "customers", "users", "reviews", "support-tickets", "support-cases", "messages", "activity-log",
  "moderation", "blacklist",
];
const ALLOWED_RE = new RegExp(`^/(${ALLOWED.join("|")})(/|$)`);

// [método, ruta]: solo para el administrador completo.
const ADMIN_ONLY = [
  ["DELETE", /^\/vendors\/[^/]+(\/permanent)?$/],
  ["POST", /^\/vendors\/[^/]+\/restore-deletion$/],
  ["DELETE", /^\/customers\/[^/]+$/],
  ["PATCH", /^\/customers\/[^/]+$/],
  // Acceso a la cuenta: contraseña y correo de ingreso.
  ["POST", /^\/vendors\/[^/]+\/reset-password$/],
  ["PATCH", /^\/vendors\/[^/]+\/login-email$/],
  ["POST", /^\/vendor-staff\/[^/]+\/reset-password$/],
  // Plan y dinero: cambiar el plan a mano, activar sin pago y devolver dinero.
  ["POST", /^\/vendors\/[^/]+\/(grant-business|revoke-business|downgrade)$/],
  ["POST", /^\/verifications\/[^/]+\/manual-payment$/],
  ["POST", /^\/subscription-payments\/[^/]+\/refund$/],
  // Decisiones de moderación y lista negra.
  ["POST", /^\/moderation\//],
  ["POST", /^\/blacklist\//],
  ["PATCH", /^\/reviews\/[^/]+\/(hidden|resolve-report)$/],
  ["DELETE", /^\/reviews\/[^/]+$/],
];

export function supportScope(req, _res, next) {
  if (req.user?.adminLevel !== "SUPPORT") return next();
  const path = req.path;
  const denied = !ALLOWED_RE.test(path) || ADMIN_ONLY.some(([method, re]) => method === req.method && re.test(path));
  if (denied) throw new AppError("Tu cuenta de soporte no tiene acceso a esto. Si lo necesitas, pídeselo a un administrador.", 403, { support: "scope" });
  next();
}
