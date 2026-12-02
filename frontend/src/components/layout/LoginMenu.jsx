import { Link } from "react-router-dom";
import { ShoppingBag, Store, User } from "lucide-react";
import { lastAccess } from "../../lib/lastAccess.js";

// Botón "Iniciar sesión" del encabezado. Un toque lleva directo al ingreso: el de cliente, o el de la tienda si en este
// navegador la última vez se entró como vendedor o equipo. Al lado, un enlace discreto al otro ingreso (ícono solo en el celular).
export function LoginMenu() {
  const store = lastAccess() === "vendor";
  const OtherIcon = store ? ShoppingBag : Store;
  return (
    <div className="flex items-center gap-1.5">
      <Link
        to={store ? "/vendedor/ingresar" : "/cuenta"}
        aria-label={store ? "Entrar a mi tienda" : "Iniciar sesión o crear cuenta"}
        className="flex h-11 min-w-11 items-center justify-center gap-1.5 whitespace-nowrap rounded-xl bg-secondary-container px-3 text-[13px] font-bold text-on-secondary-container hover:brightness-95 sm:px-4"
      >
        {store ? <Store className="h-4 w-4" aria-hidden="true" /> : <User className="h-4 w-4" aria-hidden="true" />}
        <span className="hidden sm:inline">{store ? "Mi tienda" : "Iniciar sesión"}</span>
      </Link>
      <Link
        to={store ? "/cuenta" : "/vendedor/ingresar"}
        aria-label={store ? "Entrar como cliente" : "Vender o entrar a mi tienda"}
        className="flex h-11 min-w-11 items-center justify-center gap-1.5 whitespace-nowrap rounded-xl px-2.5 text-[13px] font-semibold text-white/85 hover:bg-white/10 hover:text-white"
      >
        <OtherIcon className="h-[18px] w-[18px]" aria-hidden="true" />
        <span className="hidden lg:inline">{store ? "Soy cliente" : "Vender"}</span>
      </Link>
    </div>
  );
}
