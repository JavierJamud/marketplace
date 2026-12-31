import { useEffect, useState } from "react";
import { NavLink, Outlet, Link, Navigate, useNavigate, useLocation } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { api } from "../../lib/api.js";
import { LayoutDashboard, LogOut, Menu, Hash, Store, Wallet, Share2, ShoppingCart } from "lucide-react";
import { useAuth, loginPathFor } from "../../context/AuthContext.jsx";
import { usePlatformSettings } from "../../lib/usePlatformSettings.js";
import { BusinessAssistantWidget } from "../../components/assistant/BusinessAssistantWidget.jsx";

// Panel del agente de ventas (rol SALES_AGENT): mismo armazón que los paneles del socio y de la tienda (tarjeta lateral
// flotante, barra superior en tarjeta, contenido a la derecha). Cada pantalla nueva del programa se suma al menú cuando existe.
const AGENT_ASSISTANT_PROMPTS = [
  "¿Qué puedes hacer por mí?",
  "¿Cómo funciona el programa de agentes?",
  "¿Cuánto he ganado con cada tienda?",
  "¿Cuándo puedo pedir mi pago?",
  "¿Qué productos puedo ofrecer de mis tiendas?",
  "¿A qué tiendas puedo pedir trabajar?",
];

const NAV = [
  { to: "/agente", label: "Resumen", icon: LayoutDashboard, end: true },
  { to: "/agente/tiendas", label: "Tiendas", icon: Store },
  { to: "/agente/productos", label: "Productos para compartir", icon: Share2 },
  { to: "/agente/pedidos", label: "Pedidos", icon: ShoppingCart },
  { to: "/agente/ganancias", label: "Mis ganancias", icon: Wallet },
];

export default function AgentLayout() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const { siteName, logoUrl } = usePlatformSettings();
  // Hasta enviar su verificación solo ve el resumen, donde la completa; el resto del panel se abre después.
  const { data: me } = useQuery({ queryKey: ["sales-agent-me"], queryFn: async () => (await api.get("/sales-agents/me")).data.agent });
  const locked = !!me && !me.kycSubmitted;

  useEffect(() => setSidebarOpen(false), [location.pathname]);

  async function handleLogout() {
    await logout();
    navigate(loginPathFor(location.pathname), { replace: true });
  }

  return (
    <div className="min-h-dvh bg-surface-container lg:grid lg:grid-cols-[248px_minmax(0,1fr)] lg:gap-4 lg:p-4">
      {sidebarOpen && <div className="fixed inset-0 z-40 animate-overlay-in bg-black/50 lg:hidden" onClick={() => setSidebarOpen(false)} />}

      <aside
        className={`fixed inset-y-0 left-0 z-50 flex w-[248px] flex-col bg-tertiary px-3.5 py-[22px] transition-transform duration-300 ease-out lg:sticky lg:top-4 lg:h-[calc(100dvh-32px)] lg:translate-x-0 lg:rounded-3xl lg:shadow-[0_8px_30px_-12px_rgba(0,0,0,0.35)] ${
          sidebarOpen ? "translate-x-0" : "-translate-x-full"
        }`}
      >
        <Link to="/" className="mb-1.5 flex items-center gap-2.5 px-2">
          {logoUrl ? (
            <img src={logoUrl} alt={siteName} className="h-8 w-8 flex-shrink-0 rounded object-cover" />
          ) : (
            <div className="flex h-8 w-8 flex-shrink-0 items-center justify-center rounded bg-tertiary-accent-light font-display text-base font-extrabold text-tertiary">{siteName.charAt(0).toUpperCase()}</div>
          )}
          <div>
            <div className="font-display text-base font-bold leading-none text-white">{siteName}</div>
            <div className="text-[10px] font-semibold tracking-widest text-tertiary-accent-light">AGENTE DE VENTAS</div>
          </div>
        </Link>
        <nav className="mt-[18px] flex min-h-0 flex-1 flex-col gap-[3px] overflow-y-auto">
          {NAV.filter((n) => !locked || n.end).map(({ to, label, icon: Icon, end }) => (
            <NavLink
              key={to}
              to={to}
              end={end}
              className={({ isActive }) => `flex min-h-11 items-center gap-[11px] rounded px-3 py-2.5 text-[13.5px] font-semibold ${isActive ? "bg-tertiary-accent-light text-tertiary" : "text-white/70 hover:bg-white/5 hover:text-white"}`}
            >
              <Icon className="h-[17px] w-[17px]" />
              <span className="flex-1">{label}</span>
            </NavLink>
          ))}
        </nav>
      </aside>

      <div className="flex min-h-dvh min-w-0 flex-1 flex-col overflow-x-clip px-4 py-6 lg:px-[38px] lg:py-4">
        <div className="sticky top-2 z-30 mb-5 flex items-center gap-3 rounded-2xl border border-surface-container-high/70 bg-surface-container-lowest px-4 py-2.5 shadow-sm lg:top-4">
          <button onClick={() => setSidebarOpen(true)} className="flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-md text-on-surface-variant hover:bg-surface-container lg:hidden" aria-label="Abrir menú">
            <Menu className="h-5 w-5" />
          </button>
          <div className="flex min-w-0 items-center gap-2 text-[13.5px] text-on-surface-variant">
            <Hash className="h-4 w-4 flex-shrink-0 text-tertiary-accent" aria-hidden="true" />
            <span className="truncate font-semibold text-on-surface">{user?.fullName ?? "Agente de ventas"}</span>
          </div>
          <div className="flex-1" />
          <button onClick={handleLogout} className="flex h-11 w-11 items-center justify-center rounded-full text-on-surface-variant hover:bg-surface-container" aria-label="Cerrar sesión" title="Cerrar sesión">
            <LogOut className="h-[18px] w-[18px]" />
          </button>
        </div>
        <main className="flex-1">
          {locked && location.pathname !== "/agente" ? <Navigate to="/agente" replace /> : <Outlet />}
        </main>
        {/* Asistente con IA del agente: solo ve lo suyo. Sus conversaciones quedan guardadas y las pueden ver sus tiendas y la administración. */}
        <BusinessAssistantWidget endpoint="/sales-agents/me/assistant" quickPrompts={AGENT_ASSISTANT_PROMPTS} quickPromptsFree={AGENT_ASSISTANT_PROMPTS} intro="Tu asistente de ventas, solo lectura" keepHistory />
      </div>
    </div>
  );
}
