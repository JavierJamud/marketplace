import { Link } from "react-router-dom";
import { Store, User } from "lucide-react";
import { lastAccess } from "../../lib/lastAccess.js";

// Botón "Iniciar sesión" del encabezado. Un toque lleva directo al ingreso: el de cliente, o el de la tienda si en este
// navegador la última vez se entró como vendedor o equipo. El acceso para vendedores también está en el pie de página, en la
// portada y en el propio ingreso de cliente ("¿Tienes una tienda?").
export function LoginMenu() {
  const store = lastAccess() === "vendor";
  return (
    <Link
      to={store ? "/vendedor/ingresar" : "/cuenta"}
      aria-label={store ? "Entrar a mi tienda" : "Iniciar sesión o crear cuenta"}
      className="flex h-11 min-w-11 items-center justify-center gap-1.5 whitespace-nowrap rounded-xl bg-secondary-container px-3 text-[13px] font-bold text-on-secondary-container hover:brightness-95 sm:px-4"
    >
      {store ? <Store className="h-4 w-4" aria-hidden="true" /> : <User className="h-4 w-4" aria-hidden="true" />}
      <span className="hidden sm:inline">{store ? "Mi tienda" : "Iniciar sesión"}</span>
    </Link>
  );
}
