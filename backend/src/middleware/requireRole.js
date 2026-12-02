import { AppError } from "../utils/AppError.js";

export function requireRole(...roles) {
  return async (req, _res, next) => {
    if (!req.user || !roles.includes(req.user.role)) {
      // Un usuario del equipo que toca una ruta que no es suya (cosas del dueño, del admin...): se bloquea y se reporta.
      if (req.user?.role === "VENDOR_STAFF" && !roles.includes("VENDOR_STAFF")) {
        const { reportStaffViolation } = await import("../lib/staffSecurity.js");
        void reportStaffViolation({ userId: req.user.id, kind: "DATA_DENIED", path: `${req.method} ${String(req.originalUrl ?? "").split("?")[0]}`, ip: req.ip });
        throw new AppError("No tienes permiso para esta acción. El intento quedó registrado y se avisó al administrador.", 403);
      }
      throw new AppError("No tienes permiso para esta acción.", 403);
    }
    next();
  };
}
