import { AsyncLocalStorage } from "node:async_hooks";

// Quién está actuando cuando la petición es de soporte (middleware/auth.js). Lo lee lib/activityLog.js para anotar la acción
// a nombre de soporte y no del dueño de la tienda.
const storage = new AsyncLocalStorage();

export function runAsSupport(support, fn) {
  return storage.run(support, fn);
}

export function currentSupport() {
  return storage.getStore() ?? null;
}

// Las subidas de archivos (multer) siguen la petición fuera del contexto: esto lo vuelve a poner. Va después del middleware
// de subida en toda ruta con archivos que soporte pueda usar.
export function keepSupportContext(req, _res, next) {
  if (req.user?.support) return runAsSupport(req.user.support, next);
  next();
}
