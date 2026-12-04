import { useEffect, useRef, useState } from "react";
import { panelForRole } from "../../lib/accountPanel.js";
import { Link, useNavigate, useLocation } from "react-router-dom";
import { ShoppingCart, User, LogOut } from "lucide-react";
import { useCart } from "../../context/CartContext.jsx";
import { useAuth, loginPathFor } from "../../context/AuthContext.jsx";
import { usePlatformSettings } from "../../lib/usePlatformSettings.js";
import { SearchBar } from "./SearchBar.jsx";
import { LoginMenu } from "./LoginMenu.jsx";
import { rememberAccess } from "../../lib/lastAccess.js";

function Logo() {
  const { siteName, logoUrl } = usePlatformSettings();
  return (
    <Link to="/" aria-label={siteName} className="flex h-11 min-w-11 flex-shrink-0 items-center justify-center gap-2.5">
      {logoUrl ? (
        <img src={logoUrl} alt="" width={34} height={34} className="h-[34px] w-[34px] flex-shrink-0 rounded object-cover" />
      ) : (
        <div className="flex h-[34px] w-[34px] items-center justify-center rounded bg-secondary-container font-display text-lg font-extrabold text-primary">
          {siteName.charAt(0).toUpperCase()}
        </div>
      )}
      <span className="hidden font-display text-xl font-bold tracking-tight text-white sm:inline">{siteName}</span>
    </Link>
  );
}

// Dropdown de cuenta: antes el ícono era un simple <Link>, sin ninguna forma
// de cerrar sesión visible para clientes (vendedor/admin tenían un link
// "Salir" que tampoco borraba el token — ver AdminLayout/VendorLayout). Este
// menú cubre a los 3 roles con logout real (borra accessToken/refreshToken).
function AccountMenu({ user, accountHref, panelLabel }) {
  const { logout } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [open, setOpen] = useState(false);
  const ref = useRef(null);

  useEffect(() => {
    function onClickOutside(e) {
      if (ref.current && !ref.current.contains(e.target)) setOpen(false);
    }
    function onKeyDown(e) {
      if (e.key === "Escape") setOpen(false);
    }
    document.addEventListener("mousedown", onClickOutside);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onClickOutside);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, []);

  // Bloque 46 (pedido explícito — "vamos a eliminar el botón de vender
  // gratis... lo que haremos es mejorar el botón de iniciar sesión, lo
  // encerraremos en un contenedor y le daremos color con el ícono que ya
  // tiene"): antes era un ícono suelto sin texto ni fondo — mismo
  // tratamiento visual que tenía "Vender gratis" (que ocupaba este mismo
  // lugar de CTA principal del header), reusado acá en vez de inventar un
  // estilo nuevo.
  if (!user) return <LoginMenu />;

  // Bloque 60: logout() ahora avisa al backend para revocar la sesión de
  // verdad (antes solo borraba el token del lado del cliente).
  async function handleLogout() {
    await logout();
    setOpen(false);
    navigate(loginPathFor(location.pathname), { replace: true });
  }

  return (
    <div ref={ref} className="relative">
      <button
        onClick={() => setOpen((o) => !o)}
        aria-label="Mi cuenta"
        aria-expanded={open}
        className="flex h-11 w-11 items-center justify-center rounded-2xl text-white/85 transition-colors hover:bg-white/15 hover:text-white"
      >
        <User className="h-5 w-5" />
      </button>
      {open && (
        <div className="absolute right-0 top-[calc(100%+10px)] w-56 rounded-md border border-surface-container-high bg-surface-container-lowest py-1.5 shadow-lg">
          <div className="border-b border-surface-container px-3.5 py-2.5">
            <div className="truncate text-[13px] font-semibold text-on-surface">{user.role === "ADMIN" ? user.firstName?.trim() || "Administrador" : user.fullName ?? user.email}</div>
            <div className="truncate text-[11.5px] text-outline">{user.email}</div>
          </div>
          <Link
            to={accountHref}
            onClick={() => setOpen(false)}
            className="flex min-h-11 items-center px-3.5 py-2.5 text-[13px] font-semibold text-on-surface-variant hover:bg-surface-container"
          >
            {panelLabel}
          </Link>
          <button
            onClick={handleLogout}
            className="flex min-h-11 w-full items-center gap-2 px-3.5 py-2.5 text-left text-[13px] font-semibold text-error hover:bg-error/5"
          >
            <LogOut className="h-3.5 w-3.5" /> Cerrar sesión
          </button>
        </div>
      )}
    </div>
  );
}

// Bloque 239 (pedido explícito — "la barra de menú flotante, con bordes
// redondeados y un estilo glass"): el <header> sigue siendo sticky y sigue
// reservando sus 76px reales en el flujo (Home.jsx:194 estira el hero detrás
// con -mt-[76px]/pt-[76px], Shop.jsx:127 y Checkout.jsx:579 cuelgan sus
// sticky de esa altura) — por eso NO se toca ninguno de esos offsets. Lo que
// flota es la píldora de adentro: 8px de aire arriba y 60px de alto.
// Único elemento con blur de toda la barra (dosis de vidrio: 1 elemento,
// mismo criterio que VendorLayout.jsx:505). Arriba del todo en el Home la
// píldora es un velo claro (bg-white/10) sobre el hero navy, donde el blur
// no tiene nada que desenfocar; en cuanto hay contenido claro debajo
// (scroll en el Home, o cualquier otra página) pasa a bg-primary/75: texto
// blanco sobre esa mezcla mide más de 6:1 aun sobre blanco puro (R-25).
const HEADER_SCROLL_THRESHOLD = 8;

// La barra se esconde hacia arriba al bajar por la página y vuelve a aparecer apenas se sube un poco. Para esconderla hace falta bajar
// el 3 % del alto de la pantalla (mínimo 12 px) sin cambiar de dirección; para mostrarla basta con subir la mitad de eso. Arriba del
// todo (dentro de su propio alto) siempre se ve. Así un temblor del dedo o un rebote no la mueve.
const HIDE_AFTER_PX = 76;
const HIDE_SCREEN_FRACTION = 0.03;

export function Header() {
  const { items, bump, openCart } = useCart();
  const { user } = useAuth();
  // Recuerda con qué tipo de cuenta se entró, para que "Iniciar sesión" lleve al ingreso correcto la próxima vez.
  useEffect(() => {
    if (user?.role) rememberAccess(user.role);
  }, [user?.role]);
  const location = useLocation();
  const count = items.reduce((a, i) => a + i.quantity, 0);

  // Bloque 250: las páginas que arrancan con un fondo oscuro o de color detrás
  // del menú (la Home y la página de una tienda, cuyo banner sube hasta arriba)
  // muestran el cristal más transparente mientras se está arriba del todo.
  const darkTop = location.pathname === "/" || location.pathname.startsWith("/tienda/");
  const [scrolled, setScrolled] = useState(!darkTop);

  // Barra escondida al bajar por la página.
  const [hidden, setHidden] = useState(false);
  const headerRef = useRef(null);
  useEffect(() => {
    let lastY = window.scrollY;
    let run = 0; // lo que se lleva avanzado en el sentido actual (positivo = bajando)
    let frame = 0;
    const step = () => {
      frame = 0;
      const y = Math.max(0, window.scrollY);
      const dy = y - lastY;
      lastY = y;
      if (y <= HIDE_AFTER_PX) {
        run = 0;
        setHidden(false);
        return;
      }
      if (dy === 0) return;
      run = run !== 0 && Math.sign(run) === Math.sign(dy) ? run + dy : dy;
      const hideAt = Math.max(12, window.innerHeight * HIDE_SCREEN_FRACTION);
      if (run >= hideAt) {
        // Con el cursor o el foco dentro de la barra (menú abierto, buscando) no se esconde.
        if (!headerRef.current?.contains(document.activeElement)) setHidden(true);
      } else if (run <= -hideAt / 2) {
        setHidden(false);
      }
    };
    const onScroll = () => {
      if (!frame) frame = requestAnimationFrame(step);
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      window.removeEventListener("scroll", onScroll);
      cancelAnimationFrame(frame);
    };
  }, []);
  // Al cambiar de página vuelve a verse.
  useEffect(() => setHidden(false), [location.pathname]);

  useEffect(() => {
    if (!darkTop) {
      setScrolled(true);
      return;
    }
    setScrolled(window.scrollY > HEADER_SCROLL_THRESHOLD);
    function onScroll() {
      setScrolled(window.scrollY > HEADER_SCROLL_THRESHOLD);
    }
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, [darkTop]);

  const atTop = darkTop && !scrolled;

  // Antes solo distinguía ADMIN y VENDOR (el menú es anterior al personal de tienda del Bloque 183 y a los socios del
  // Bloque 299): VENDOR_STAFF y PARTNER caían en /cuenta/panel, que solo admite clientes, y "Mi cuenta" los rebotaba
  // al login. Mismo mapa que usa Account.jsx al redirigir después de iniciar sesión.
  const { href: accountHref, label: panelLabel } = !user ? { href: "/cuenta", label: "Mi cuenta" } : panelForRole(user.role);

  return (
    <header
      ref={headerRef}
      data-toast-anchor
      // Al llegar con el teclado a algo de la barra (Tab) se muestra; al terminar de moverse se avisa a los avisos emergentes (se
      // colocan debajo de la barra, que ahora puede estar arriba o fuera de la pantalla).
      onFocus={() => setHidden(false)}
      onTransitionEnd={(e) => e.target === e.currentTarget && window.dispatchEvent(new Event("scroll"))}
      className={`pointer-events-none sticky top-0 z-50 h-[76px] transition-transform duration-300 ease-out motion-reduce:transition-none ${hidden ? "-translate-y-[calc(100%+16px)]" : ""}`}
    >
      <div className="container-app pt-2">
        <div
          data-top={atTop}
          className="liquid-glass pointer-events-auto flex h-[60px] items-center gap-2 px-3 sm:gap-3 sm:px-4 lg:gap-[22px]"
        >
          <Logo />

          <SearchBar />

          <div className="flex flex-shrink-0 items-center gap-1 sm:gap-2">
            <button
              type="button"
              onClick={openCart}
              aria-label="Ver carrito"
              className="relative flex h-11 w-11 items-center justify-center rounded-2xl text-white/90 transition-colors hover:bg-white/15 hover:text-white"
            >
              <ShoppingCart key={bump} className="h-[22px] w-[22px] animate-cart-bump" />
              {count > 0 && (
                <span
                  key={`badge-${bump}`}
                  // text-on-secondary-container (4,6:1 sobre el naranja), como el botón de iniciar sesión: el blanco de antes daba 2,2:1.
                  className="absolute right-0.5 top-0.5 flex h-[17px] min-w-[17px] animate-badge-pop items-center justify-center rounded-full bg-secondary-container px-1 text-[10px] font-bold text-on-secondary-container"
                >
                  {count > 99 ? "99+" : count}
                </span>
              )}
            </button>
            <AccountMenu user={user} accountHref={accountHref} panelLabel={panelLabel} />
          </div>
        </div>
      </div>
    </header>
  );
}
