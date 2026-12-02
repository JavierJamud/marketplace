import { Link } from "react-router-dom";
import { ShoppingBag, Store } from "lucide-react";

// Arriba de cada ingreso: un enlace para cambiar entre la cuenta de cliente y la de tienda sin volver a empezar. Cliente y
// vendedor son cuentas separadas; el equipo de una tienda (agentes incluidos) entra por el ingreso de tiendas.
export function OtherAccessLink({ mode }) {
  const toStore = mode === "customer";
  const Icon = toStore ? Store : ShoppingBag;
  return (
    <Link
      to={toStore ? "/vendedor/ingresar" : "/cuenta"}
      className="mb-5 flex min-h-11 items-center gap-2 rounded-xl bg-surface-container px-3 text-[13px] text-on-surface-variant hover:bg-surface-container-high"
    >
      <Icon className="h-4 w-4 flex-shrink-0 text-tertiary-accent" aria-hidden="true" />
      <span>
        {toStore ? "¿Tienes una tienda o trabajas en una?" : "¿Quieres comprar?"} <span className="font-bold text-tertiary-accent underline">{toStore ? "Entra aquí" : "Entra como cliente"}</span>
      </span>
    </Link>
  );
}
