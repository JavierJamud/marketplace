import { Link } from "react-router-dom";
import { ShoppingBag, Store } from "lucide-react";

const KINDS = [
  { mode: "customer", to: "/cuenta", Icon: ShoppingBag, title: "Cliente", text: "Quiero comprar", on: "border-tertiary-accent bg-tertiary-accent/10", icon: "bg-tertiary-accent text-white" },
  { mode: "vendor", to: "/vendedor/ingresar", Icon: Store, title: "Vendedor", text: "Tengo una tienda", on: "border-secondary-container bg-secondary-container/15", icon: "bg-secondary-container text-on-secondary-container" },
];

// Selector de la pantalla de ingreso: deja a la vista si se está entrando como cliente o como vendedor. Son dos enlaces a la
// misma pantalla en el otro modo (el correo ya escrito se conserva).
export function AccountKindSwitch({ mode }) {
  return (
    <nav aria-label="Tipo de cuenta" className="mb-6">
      <p className="mb-2 text-[13px] font-semibold text-on-surface">¿Cómo vas a entrar?</p>
      <div className="grid grid-cols-2 gap-2.5">
        {KINDS.map((k) => {
          const active = k.mode === mode;
          return (
            <Link
              key={k.mode}
              to={k.to}
              aria-current={active ? "page" : undefined}
              className={`flex min-h-[64px] flex-col items-center justify-center gap-1.5 rounded-2xl border-2 px-2 py-3 text-center focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-tertiary-accent ${
                active ? k.on : "border-outline-variant hover:bg-surface-container"
              }`}
            >
              <span className={`flex h-9 w-9 items-center justify-center rounded-full ${active ? k.icon : "bg-surface-container text-on-surface-variant"}`}>
                <k.Icon className="h-[18px] w-[18px]" aria-hidden="true" />
              </span>
              <span className="leading-tight">
                <span className="block text-[14px] font-bold text-on-surface">{k.title}</span>
                <span className="block text-[12px] text-on-surface-variant">{k.text}</span>
              </span>
            </Link>
          );
        })}
      </div>
    </nav>
  );
}

// En los demás pasos (códigos, contraseña nueva, registro): recuerda de qué cuenta se trata.
export function AccountKindBadge({ mode }) {
  const kind = KINDS.find((k) => k.mode === mode);
  if (!kind) return null;
  return (
    <p className={`mb-4 inline-flex items-center gap-2 rounded-full border-[1.5px] px-3 py-1.5 text-[12.5px] font-bold text-on-surface ${kind.on}`}>
      <kind.Icon className="h-4 w-4" aria-hidden="true" />
      {mode === "vendor" ? "Cuenta de vendedor (tu tienda)" : "Cuenta de cliente"}
    </p>
  );
}
