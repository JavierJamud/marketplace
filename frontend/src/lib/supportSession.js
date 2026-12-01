// Modo soporte: el admin dentro del panel de una tienda que lo autorizó. Vive en sessionStorage, así que vale solo en esta
// pestaña y no toca la sesión del admin (ni la de nadie) guardada en localStorage. Entrar y salir recargan la página.
const KEY = "zeudin_support";

function read() {
  try {
    const value = JSON.parse(sessionStorage.getItem(KEY) ?? "null");
    return value?.token ? value : null;
  } catch {
    return null;
  }
}

export const supportSession = read();
export const isSupportMode = !!supportSession;

// Lo que soporte puede abrir cuando está dentro de una tienda. El servidor tiene su propia lista (lib/supportAccess.js);
// esta solo evita mostrar pantallas que responderían "no puedes", y decide qué pantallas se pueden mostrar en vivo.
export const SUPPORT_PATHS = ["/vendedor", "/vendedor/productos", "/vendedor/ofertas-tienda", "/vendedor/pedidos", "/vendedor/facturas", "/vendedor/caja", "/vendedor/mesas", "/vendedor/resenas", "/vendedor/configuracion", "/vendedor/perfil"];
export const supportCanOpen = (path) => SUPPORT_PATHS.some((p) => path === p || (p !== "/vendedor" && path.startsWith(`${p}/`)));

// `path`: la pantalla donde está la tienda, para entrar directo ahí.
export function enterSupportMode({ token, expiresAt, vendor }, path = "/vendedor") {
  sessionStorage.setItem(KEY, JSON.stringify({ token, expiresAt, vendorId: vendor.id, vendorName: vendor.companyName }));
  const clean = String(path || "").split("?")[0];
  const query = String(path || "").includes("?") ? `?${String(path).split("?")[1]}` : "";
  window.location.assign(supportCanOpen(clean.toLowerCase().replace(/\/+$/, "")) ? `${clean}${query}` : "/vendedor");
}

let leaving = false;
// `ended`: el permiso terminó o la tienda lo quitó (el admin lo lee al volver).
export function leaveSupportMode({ ended = false } = {}) {
  if (leaving || !supportSession) return;
  leaving = true;
  try {
    sessionStorage.removeItem(KEY);
  } catch {
    /* sin almacenamiento no hay nada que borrar */
  }
  window.location.assign(`/admin/tiendas/${supportSession.vendorId}?tab=soporte${ended ? "&acceso=terminado" : ""}`);
}
