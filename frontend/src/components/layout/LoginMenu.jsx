import { useEffect, useId, useRef, useState } from "react";
import { Link, useLocation } from "react-router-dom";
import { ShoppingBag, Store, User } from "lucide-react";
import { usePlatformSettings } from "../../lib/usePlatformSettings.js";

const OPTION = "flex min-h-[60px] items-center gap-3 rounded-xl border-[1.5px] px-3 py-2.5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-tertiary-accent";

// Botón "Iniciar sesión" del encabezado. Cliente y vendedor son cuentas separadas: antes de ir a ninguna pantalla se
// pregunta cómo quiere entrar, para que quien tiene una tienda no termine en la cuenta de cliente.
export function LoginMenu() {
  const [open, setOpen] = useState(false);
  const ref = useRef(null);
  const buttonRef = useRef(null);
  const panelId = useId();
  const location = useLocation();
  const { plans, requirePaymentToActivate } = usePlatformSettings();
  const signupIsFree = !requirePaymentToActivate && plans.find((p) => p.isDefault)?.isFree === true;

  useEffect(() => setOpen(false), [location.pathname, location.search]);

  useEffect(() => {
    if (!open) return undefined;
    const outside = (e) => ref.current && !ref.current.contains(e.target) && setOpen(false);
    const escape = (e) => {
      if (e.key !== "Escape") return;
      setOpen(false);
      buttonRef.current?.focus();
    };
    document.addEventListener("mousedown", outside);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("mousedown", outside);
      document.removeEventListener("keydown", escape);
    };
  }, [open]);

  return (
    <div
      ref={ref}
      className="relative"
      // Al salir del menú con el teclado se cierra.
      onBlur={(e) => e.relatedTarget && !e.currentTarget.contains(e.relatedTarget) && setOpen(false)}
    >
      <button
        ref={buttonRef}
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-label="Iniciar sesión o crear cuenta"
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
        className="flex h-11 min-w-11 items-center justify-center gap-1.5 whitespace-nowrap rounded-xl bg-secondary-container px-3 text-[13px] font-bold text-on-secondary-container hover:brightness-95 sm:px-4"
      >
        <User className="h-4 w-4" aria-hidden="true" />
        <span className="hidden sm:inline">Iniciar sesión</span>
      </button>
      {open && (
        <div id={panelId} className="absolute right-0 top-[calc(100%+12px)] w-[min(320px,calc(100vw-32px))] rounded-2xl border border-surface-container-high bg-surface-container-lowest p-3 shadow-[0_16px_40px_-12px_rgba(14,26,40,0.35)]">
          <p className="mb-2.5 px-0.5 text-[14px] font-bold text-on-surface">¿Cómo quieres entrar?</p>
          <div className="grid gap-2">
            <Link to="/cuenta" onClick={() => setOpen(false)} className={`${OPTION} border-tertiary-accent/40 hover:bg-tertiary-accent/10`}>
              <span className="flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-full bg-tertiary-accent/15 text-tertiary-accent">
                <ShoppingBag className="h-5 w-5" aria-hidden="true" />
              </span>
              <span className="min-w-0">
                <span className="block text-[14px] font-bold text-on-surface">Iniciar sesión como cliente</span>
                <span className="block text-[12px] leading-4 text-on-surface-variant">Solo para compradores: compra y sigue tus pedidos</span>
              </span>
            </Link>
            <Link to="/vendedor/ingresar" onClick={() => setOpen(false)} className={`${OPTION} border-secondary-container hover:bg-secondary-container/15`}>
              <span className="flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-full bg-secondary-container text-on-secondary-container">
                <Store className="h-5 w-5" aria-hidden="true" />
              </span>
              <span className="min-w-0">
                <span className="block text-[14px] font-bold text-on-surface">Iniciar sesión como vendedor</span>
                <span className="block text-[12px] leading-4 text-on-surface-variant">Para tiendas y su equipo de trabajo</span>
              </span>
            </Link>
          </div>
          <Link to="/vendedor/ingresar?tab=registro" onClick={() => setOpen(false)} className="mt-1.5 flex min-h-11 items-center justify-center text-center text-[13px] text-on-surface-variant">
            <span>
              ¿No tienes tienda? <span className="font-bold text-tertiary-accent underline">{signupIsFree ? "Créala gratis" : "Créala aquí"}</span>
            </span>
          </Link>
        </div>
      )}
    </div>
  );
}
