// Con qué tipo de cuenta se entró la última vez en este navegador ("vendor" o "customer"). Solo sirve para que el botón
// "Iniciar sesión" lleve al ingreso correcto; no guarda nada de la persona.
const KEY = "baznova_last_access";

export function lastAccess() {
  try {
    return localStorage.getItem(KEY) === "vendor" ? "vendor" : "customer";
  } catch {
    return "customer";
  }
}

export function rememberAccess(role) {
  try {
    if (role === "VENDOR" || role === "VENDOR_STAFF") localStorage.setItem(KEY, "vendor");
    else if (role === "CUSTOMER") localStorage.setItem(KEY, "customer");
  } catch {
    /* sin almacenamiento: el botón vuelve al ingreso de cliente */
  }
}
