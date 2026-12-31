import { Suspense, useEffect, useRef, useState } from "react";
import { NavLink, Outlet, Link, Navigate, useNavigate, useLocation } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { Briefcase, LayoutDashboard, Package, ShoppingCart, UtensilsCrossed, ShieldCheck, ShieldAlert, Settings, MessageSquare, Menu, Star, UserCog, Tag, Gift, Ban, Zap, LogOut, Users, Wallet, Contact, Award, ScanBarcode, ListChecks, X, WifiOff, Lock, ReceiptText, UserCheck } from "lucide-react";
import { useMediaQuery } from "../../lib/useMediaQuery.js";
import { api } from "../../lib/api.js";
import { useAuth, loginPathFor } from "../../context/AuthContext.jsx";
import { VerifiedBadge } from "../../components/ui/VerifiedBadge.jsx";
import { VendorNotificationBell } from "../../components/vendor/VendorNotificationBell.jsx";
import { PanelScanButton } from "../../components/vendor/PanelScanner.jsx";
import { TrialOfferPopup } from "../../components/vendor/TrialOfferPopup.jsx";
import { TrialChecklistBanner } from "../../components/vendor/TrialChecklistBanner.jsx";
import { StoreVisibilityBanner } from "../../components/vendor/StoreVisibilityBanner.jsx";
import { TrialStatusBanner } from "../../components/vendor/TrialStatusBanner.jsx";
import { TrialWelcomePopup } from "../../components/vendor/TrialWelcomePopup.jsx";
import { NewOrderPopup } from "../../components/vendor/NewOrderPopup.jsx";
import { NewRegularOrderPopup } from "../../components/vendor/NewRegularOrderPopup.jsx";
import { StaleOrderAlert } from "../../components/vendor/StaleOrderAlert.jsx";
import { TargetedOfferPopup } from "../../components/TargetedOfferPopup.jsx";
import { VendorPanelNoticePopup } from "../../components/vendor/VendorPanelNoticePopup.jsx";
import { VendorSearchBar } from "../../components/vendor/VendorSearchBar.jsx";
import { AudioUnlockBanner } from "../../components/vendor/AudioUnlockBanner.jsx";
import { PlanBillingBanner } from "../../components/vendor/PlanBillingBanner.jsx";
import { ActivationBanner } from "../../components/vendor/ActivationBanner.jsx";
import { useNewStoreSetup } from "../../components/vendor/setup/useNewStoreSetup.js";
import PanelTour from "../../components/vendor/PanelTour.jsx";
import { RenewalReminder } from "../../components/vendor/RenewalReminder.jsx";
import { unlockAudioOnFirstInteraction } from "../../lib/orderNotificationSound.js";
import { usePlatformSettings } from "../../lib/usePlatformSettings.js";
import { vendorPlanStatus, planIncludesFlag } from "../../lib/planStatus.js";
import { BusinessAssistantWidget } from "../../components/assistant/BusinessAssistantWidget.jsx";
import { ReportProblemButton } from "../../components/vendor/ReportProblemButton.jsx";
import { DocsApprovedPopup } from "../../components/vendor/DocsApprovedPopup.jsx";
import { GroupedNav } from "../../components/layout/GroupedNav.jsx";
import { AccountPendingDeletionNotice, deletionScheduledFor } from "../../components/AccountPendingDeletionNotice.jsx";
import { OfflineBar } from "../../components/vendor/OfflineBar.jsx";
import { usePanelUsage } from "../../lib/usePanelUsage.js";
import { isSupportMode, supportCanOpen } from "../../lib/supportSession.js";
import { SupportAccessBanner, SupportModeBar, SupportRequestPopup } from "../../components/vendor/SupportAccess.jsx";
import { SupportScreenShare } from "../../components/vendor/SupportScreenShare.jsx";
import { StaffOnboarding } from "../../components/vendor/StaffOnboarding.jsx";
import { StaffTermsGate } from "../../components/vendor/StaffTerms.jsx";
import { StaffFundCard } from "../../components/vendor/StaffFundCard.jsx";
import { AppShellSkeleton } from "../../components/ui/Skeleton.jsx";
import { PlanUpsell } from "../../components/vendor/PlanUpsell.jsx";
import { SupportCard } from "../../components/vendor/SupportCard.jsx";
import { lazyRetry } from "../../lib/lazyRetry.js";

// Solo las usa una tienda sin activar: se bajan aparte para no cargar el formulario de documentos y los planes en cada panel.
const SetupWindow = lazyRetry(() => import("../../components/vendor/setup/SetupWindow.jsx").then((m) => ({ default: m.SetupWindow })));
const ReviewWindow = lazyRetry(() => import("../../components/vendor/setup/ReviewWindow.jsx").then((m) => ({ default: m.ReviewWindow })));

// Bloque 183 (pedido explícito — "saldrán siempre todas las secciones que
// están en el panel de vendedor, para que el vendedor pueda asignar... el
// usuario solo va a tener acceso a la sección que se le dio"): `section`
// es la MISMA clave que allowedSections (VendorStaff) y que
// requireVendorAccess() del backend — es lo que decide si un usuario de
// sistema (VENDOR_STAFF) ve/puede entrar a cada link. `ownerOnly` (sin
// `section`) son las que NUNCA se delegan (identidad del negocio, pagos,
// legal, gestión de usuarios) — ver el comentario largo en
// lib/vendorSections.js sobre por qué estas quedan afuera.
const NAV = [
  // Bloque 194 (pedido explícito — "que podemos cambiarla por el nombre
  // Dashboard, tanto en vendedores como en admin"): solo cambia la
  // ETIQUETA visible — `section: "resumen"` se queda igual a propósito,
  // es la clave estable que ya usa requireVendorAccess("resumen") del
  // backend y VENDOR_SECTIONS del frontend; cambiarla ahí rompería el
  // sistema de permisos por sección de usuarios de sistema sin ninguna
  // necesidad real (el usuario solo pidió el nombre visible).
  { to: "/vendedor", label: "Dashboard", icon: LayoutDashboard, end: true, section: "resumen" },
  // Asistente con los pasos obligatorios para la insignia de verificada. Solo mientras la tienda no está verificada.
  { to: "/vendedor/completar", label: "Completa tu tienda", icon: ListChecks, ownerOnly: true, unverifiedOnly: true },
  { to: "/vendedor/productos", label: "Productos", icon: Package, section: "productos", group: "catalogo" },
  // Bloque 232 (pedido explícito — "la sección en el panel del vendedor de
  // crear código de oferta y crear oferta dentro de la tienda pueden estar
  // fusionadas y en una misma sección"): antes 2 links/secciones aparte
  // (codigos-descuento, ofertas-tienda) — ahora 1 solo link con pestañas
  // adentro (VendorStoreOffers.jsx). `anySection` (nuevo, solo lo usa esta
  // entrada) en vez de `section`: un usuario de sistema con CUALQUIERA de
  // las 2 secciones ya asignadas de antes (VendorStaff.allowedSections no
  // cambió, sigue guardando las 2 claves por separado) puede seguir
  // entrando acá — la página adentro decide qué pestaña(s) mostrarle según
  // cuál(es) tenga de verdad (ver mySections en el Outlet context).
  // `planFlag`: interruptor del plan (PlanConfig) sin el cual la sección no se muestra (ver planIncludes más abajo); con una
  // lista, alcanza con cualquiera. `upsell` es lo que ve el dueño si entra igual por un enlace directo o el buscador.
  {
    to: "/vendedor/ofertas-tienda",
    label: "Ofertas y códigos",
    icon: Gift,
    anySection: ["ofertas-tienda", "codigos-descuento"],
    group: "catalogo",
    planFlag: ["allowStoreOffers", "allowDiscountCodes"],
    upsell: {
      title: "Las ofertas y los códigos de descuento no están en tu plan",
      text: "Publica ofertas dentro de tu tienda y crea códigos de descuento para que tus clientes vuelvan a comprarte. Si ya tenías códigos creados, se guardan para cuando cambies de plan.",
    },
  },
  { to: "/vendedor/pedidos", label: "Pedidos", icon: ShoppingCart, section: "pedidos", group: "ventas" },
  // Fase 2 de agentes: el código de cada usuario del equipo y los pedidos hechos con él (solo lectura). Sin sección: lo ve todo
  // usuario del equipo, el dueño no.
  { to: "/vendedor/mis-ventas", label: "Mis ventas y código", icon: UserCheck, staffAlways: true, group: "ventas" },
  { to: "/vendedor/facturas", label: "Facturas", icon: ReceiptText, section: "facturas", group: "ventas" },
  {
    to: "/vendedor/caja",
    label: "Caja",
    icon: ScanBarcode,
    section: "caja",
    group: "ventas",
    planFlag: "allowPos",
    upsell: {
      title: "La caja no está en tu plan",
      text: "Con la caja vendes en el mostrador escaneando el código de barras, cobras con el cálculo del vuelto, muestras la venta en una pantalla para el cliente y llevas el dinero del día. Tus productos y su stock no cambian.",
    },
  },
  { to: "/vendedor/clientes", label: "Clientes", icon: Contact, section: "clientes", group: "clientes" },
  // Sin planFlag a propósito: el programa de fidelidad se puede dejar configurado sin el plan y encenderlo al cambiar de plan
  // (VendorLoyalty.jsx lo explica y deja el interruptor apagado; saveMyProgram no deja encenderlo).
  { to: "/vendedor/puntos", label: "Programa de fidelidad", icon: Award, section: "puntos", group: "clientes" },
  {
    to: "/vendedor/mesas",
    label: "Mesas / QR",
    icon: UtensilsCrossed,
    restaurantOnly: true,
    section: "mesas",
    group: "ventas",
    planFlag: "allowQrTables",
    upsell: {
      title: "Las mesas con QR no están en tu plan",
      text: "Cada mesa tiene su propio QR: el cliente lo escanea, ve tu menú y pide desde la mesa sin esperar a que lo atiendan. Los pedidos te llegan al panel al momento.",
    },
  },
  { to: "/vendedor/verificacion", label: "Suscripción", icon: ShieldCheck, ownerOnly: true, group: "negocio" },
  { to: "/vendedor/mensajes", label: "Mensajes", icon: MessageSquare, section: "mensajes", group: "clientes" },
  { to: "/vendedor/resenas", label: "Reseñas", icon: Star, section: "resenas", group: "clientes" },
  // Feature B (pedido explícito): badge propio (fraudReportsPendingCount)
  // — cuenta lo que necesita SU respuesta (EVIDENCE_REQUESTED y sin
  // evidenceSentAt todavía), no todo lo que le pasó alguna vez.
  { to: "/vendedor/reportes", label: "Reportes", icon: ShieldAlert, badge: true, section: "reportes", group: "clientes" },
  // Bloque 202 (pedido explícito — "no será una sección visible en el
  // panel del... dueño, será una sección que se habilita sola cuando un
  // usuario de venta tiene productos asignados"): `staffOnly` es nuevo —
  // NINGÚN otro ítem de este array lo usa. El dueño/admin nunca ve este
  // link (ver el filtro más abajo); un usuario de sistema lo ve solo si
  // además `staffProfile.hasAssignedProducts` es true.
  { to: "/vendedor/ventas-manuales", label: "Productos Asignados", icon: Wallet, section: "ventas-manuales", staffOnly: true, group: "ventas" },
  { to: "/vendedor/configuracion", label: "Configuración", icon: Settings, ownerOnly: true, group: "negocio" },
  // Bloque 183: gestión de usuarios de sistema — nunca delegable, ni
  // siquiera a otro usuario de sistema.
  {
    to: "/vendedor/usuarios",
    label: "Usuarios",
    icon: Users,
    ownerOnly: true,
    group: "negocio",
    planFlag: "allowStaffUsers",
    upsell: {
      title: "Los usuarios del equipo no están en tu plan",
      text: "Dale a cada persona de tu equipo su propia cuenta para el panel, con acceso solo a las secciones que elijas. Si ya tenías usuarios, se guardan y vuelven a entrar cuando cambies de plan.",
    },
  },
  // Agentes de ventas con cuenta propia (programa global): solo el dueño. Sin planFlag: abrirse a agentes no depende del plan.
  { to: "/vendedor/agentes", label: "Agentes de ventas", icon: Briefcase, ownerOnly: true, group: "negocio" },
  // Sin `section` ni `ownerOnly` a propósito: "Mi perfil" siempre se ve
  // para los 2 roles — el contenido cambia solo (ver VendorProfileRoute,
  // App.jsx), nunca el acceso al link.
  { to: "/vendedor/perfil", label: "Mi perfil", icon: UserCog, group: "negocio" },
];

// Dentro de esas, estas son de solo consulta: las pantallas esconden sus botones de cambiar, igual que con un usuario del
// equipo de "solo ver". Productos y Configuración quedan para corregir.
const SUPPORT_PERMISSIONS = Object.fromEntries(["pedidos", "caja", "mesas", "facturas", "resenas", "ofertas-tienda", "codigos-descuento"].map((s) => [s, "view"]));

// Secciones del menú (GroupedNav). Un usuario de sistema solo ve las secciones donde le queda algún enlace.
const NAV_GROUPS = [
  { id: "ventas", label: "Ventas" },
  { id: "catalogo", label: "Catálogo" },
  { id: "clientes", label: "Clientes" },
  { id: "negocio", label: "Mi negocio" },
];

// Bloque 183: rutas que existen pero NO están en el NAV de arriba (se
// llega por un link interno, ej. "Pagar ahora" desde Verificación) — igual
// de owner-only que su sección padre, así que un usuario de sistema nunca
// debe poder entrar ni siquiera pegando la URL a mano.
const OWNER_ONLY_EXTRA_PATHS = ["/vendedor/pago-manual"];

// ¿El plan de la tienda trae la sección? La regla vive en lib/planStatus.js (planIncludesFlag) porque el buscador del panel
// (VendorSearchBar.jsx) usa la misma: depende solo de los interruptores de planFeatures (GET /vendors/me), nunca del nombre
// ni de la clave del plan, así que un plan nuevo creado desde el admin queda cubierto sin tocar esto.
function planIncludes(item, planFeatures) {
  return planIncludesFlag(item.planFlag, planFeatures);
}

// Ruta actual tal como la compara el router: React Router decodifica cada tramo (%61 = a), no distingue mayúsculas y
// acepta una barra al final. Antes se comparaba location.pathname tal cual con NAV, así que "/vendedor/Caja" o
// "/vendedor/caja/" abrían la pantalla sin pasar por el bloqueo por plan ni por el de secciones del personal.
function normalizePanelPath(pathname) {
  const decoded = String(pathname ?? "")
    .split("/")
    .map((part) => {
      try {
        return decodeURIComponent(part);
      } catch {
        return part;
      }
    })
    .join("/");
  return decoded.replace(/\/{2,}/g, "/").replace(/\/+$/, "").toLowerCase() || "/";
}

// Entrada de NAV que cubre la ruta: la exacta o, si no hay, la más larga de la que la ruta es un tramo hijo
// ("/vendedor/caja/algo" cae en Caja). Hoy ninguna sección tiene subrutas, pero si se agrega una (por ejemplo
// "/vendedor/usuarios/:id") hereda sola los bloqueos de su sección en vez de quedar abierta. El Dashboard ("/vendedor",
// `end`) solo cuenta exacto: si no, todo el panel sería un tramo suyo.
function navItemForPath(path) {
  return NAV.filter((n) => path === n.to || (!n.end && path.startsWith(`${n.to}/`))).sort((a, b) => b.to.length - a.to.length)[0];
}

// Qué pasó al pedir GET /vendors/me (o el perfil del personal), para elegir la pantalla. Antes cualquier error mandaba al
// login sin decir nada: un corte de red (frecuente en Cuba) o el 403 del personal de una tienda que bajó de plan parecían
// una sesión cerrada.
function panelLoadProblem(error) {
  const status = error?.response?.status;
  const details = error?.response?.data?.details;
  if (!error?.response) return "network";
  if (status === 401 || status === 404) return "login"; // Sin sesión válida, o un VENDOR sin tienda: lo de siempre.
  // assertStaffPlan (requireVendorAccess.js) da dos 403 distintos: el plan no trae equipo, o lo trae con un tope menor que
  // los activos y esta persona quedó fuera. Decirle "el plan ya no incluye equipo" en el segundo caso sería falso.
  if (status === 403 && details?.planRequired === "maxStaffUsers") return "staffLimit";
  if (status === 403 && details?.planRequired) return "staffPlan";
  if (status === 403 && details?.vendorState === "deleted") return "deleted";
  // assertVendorUsable: al personal de una tienda suspendida por falta de pago se le cierra el panel, pero su cuenta sigue
  // activa. Antes caía en "noAccess" y leía que lo habían desactivado.
  if (status === 403 && details?.vendorState === "billing") return "billing";
  if (status === 403) return "noAccess"; // Personal desactivado o sin tienda (requireVendorAccess sin secciones).
  return "server";
}

// Las respuestas 4xx son definitivas: aunque haya una copia vieja de la tienda en caché, se muestra su pantalla. Un corte
// de red o un fallo del servidor con la tienda ya cargada no saca a nadie del panel: sigue con lo que tenía (OfflineBar
// avisa del corte) y la consulta se repite sola.
const DEFINITIVE_PROBLEMS = new Set(["login", "staffPlan", "staffLimit", "billing", "deleted", "noAccess"]);

const LOAD_PROBLEM_COPY = {
  staffPlan: {
    title: "Tu acceso al panel está en pausa",
    text: "El plan de la tienda ya no incluye usuarios del equipo. Habla con el dueño: tu cuenta se guarda y vuelve a entrar cuando la tienda cambie de plan.",
  },
  staffLimit: {
    title: "Tu acceso al panel está en pausa",
    text: "El plan de la tienda permite menos usuarios del equipo de los que hay activos. Habla con el dueño: puede desactivar a alguien o cambiar de plan, y tu cuenta se guarda.",
  },
  billing: {
    title: "La tienda está suspendida",
    text: "La tienda tiene un pago del plan pendiente y su panel está en pausa para el equipo. Avísale al dueño: tu cuenta se guarda y vuelves a entrar cuando la tienda pague.",
  },
  // El navegador ya avisó que el dispositivo está sin red: React Query deja la consulta en pausa (no hay error que
  // mostrar) y la lanza sola cuando vuelve la conexión, así que no hace falta un botón.
  offline: {
    title: "Estás sin conexión",
    text: "Tu dispositivo no tiene internet. El panel se abre solo cuando vuelva la conexión, sin que tengas que recargar.",
  },
  deleted: {
    title: "Esta tienda fue eliminada",
    text: "Ya no se puede entrar a su panel. Si crees que es un error, escribe a soporte.",
  },
  noAccess: {
    title: "No tienes acceso a esta tienda",
    text: "Tu cuenta del equipo está desactivada o ya no pertenece a esta tienda. Habla con el dueño para que te vuelva a dar acceso.",
  },
  network: {
    title: "No pudimos cargar tu panel",
    text: "Parece que no hay conexión a internet. Revisa tu conexión y vuelve a intentarlo.",
  },
  server: {
    title: "No pudimos cargar tu panel",
    text: "El servidor no respondió bien. Vuelve a intentarlo en unos segundos.",
  },
};

// Pantalla para cuando el panel no puede arrancar. Solo los problemas pasajeros (red o servidor) ofrecen Reintentar: en
// los demás la respuesta no cambia por repetir la petición. Mientras se reintenta no hace falta un estado propio del
// botón: sin datos guardados la consulta vuelve a "pending" y el panel enseña el esqueleto de carga en lugar de esto.
function VendorLoadProblemGate({ problem, onRetry, onLogout, supportWhatsapp }) {
  const copy = LOAD_PROBLEM_COPY[problem] ?? LOAD_PROBLEM_COPY.server;
  const transient = problem === "network" || problem === "server";
  const Icon = problem === "network" || problem === "offline" ? WifiOff : transient ? ShieldAlert : Lock;
  return (
    <div className="flex min-h-dvh items-center justify-center bg-surface-container p-4">
      <div role={transient || problem === "offline" ? "alert" : undefined} className="w-full max-w-md rounded-2xl bg-surface-container-lowest p-7 text-center shadow-lg">
        <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-full bg-error/10">
          <Icon className="h-7 w-7 text-error" aria-hidden="true" />
        </div>
        <h1 className="mb-2 text-title-lg font-bold text-on-surface">{copy.title}</h1>
        <p className="mb-6 text-[13.5px] leading-relaxed text-on-surface-variant">{copy.text}</p>
        <div className="flex flex-col gap-2.5">
          {transient && (
            <button
              type="button"
              onClick={onRetry}
              className="min-h-11 rounded-xl bg-primary px-5 text-[13.5px] font-semibold text-white transition hover:bg-primary/90"
            >
              Reintentar
            </button>
          )}
          {/* Mismo destino que VendorAccessBlockedGate: el WhatsApp de soporte o, sin él, la página de contacto. */}
          {problem === "deleted" && (
            <a
              href={supportWhatsapp ? `https://wa.me/${supportWhatsapp.replace(/\D/g, "")}` : "/contacto"}
              target={supportWhatsapp ? "_blank" : undefined}
              rel={supportWhatsapp ? "noreferrer" : undefined}
              className="flex min-h-11 items-center justify-center rounded-xl bg-primary px-5 text-[13.5px] font-semibold text-white transition hover:bg-primary/90"
            >
              Escribir a soporte
            </a>
          )}
          <button
            type="button"
            onClick={onLogout}
            className="min-h-11 rounded-xl border border-outline-variant px-5 text-[13.5px] font-semibold text-on-surface transition hover:bg-surface-variant"
          >
            Cerrar sesión
          </button>
        </div>
      </div>
    </div>
  );
}

// Primer plan público (en el orden de la página de planes) que trae la sección, para decirle al dueño desde cuál la tiene.
function firstPlanWith(plans, planFlag) {
  const flags = Array.isArray(planFlag) ? planFlag : [planFlag];
  return [...(plans ?? [])]
    .filter((p) => p.isPublic !== false && flags.some((f) => p[f]))
    .sort((a, b) => a.sortOrder - b.sortOrder)[0];
}

function fmtSuspendedDate(iso) {
  if (!iso) return null;
  return new Date(iso).toLocaleDateString("es-CU", { day: "2-digit", month: "long", year: "numeric" });
}

// Bloque 75 (pedido explícito, bug real reportado en vivo): pantalla única
// para las 2 formas en que una tienda queda inhabilitada — bloqueada a mano
// por un admin (Vendor.isBlocked, reversible con un clic desde
// AdminVendors.jsx) o suspendida sola por 90 días de inactividad
// (Vendor.status:"SUSPENDED", ver vendorLifecycle.job.js, solo reactivable a
// mano por un admin desde AdminSuspendedVendors.jsx). Antes de esto, un
// bloqueo manual no tenía NINGÚN aviso en el panel — el vendedor seguía
// viendo todo con normalidad, sin enterarse ni poder actuar. El vendedor
// SIGUE pudiendo entrar (no un 403 genérico) para enterarse del motivo real
// y contactar soporte — nunca ve ningún dato del panel real mientras dure.
function VendorAccessBlockedGate({ vendor, supportWhatsapp, onLogout }) {
  const isBlocked = vendor.isBlocked;
  const reason = isBlocked ? vendor.blockReason : vendor.suspensionReason;
  const dateLabel = fmtSuspendedDate(isBlocked ? null : vendor.suspendedAt);

  const waMessage = `Hola, soy ${vendor.companyName}. Mi tienda está ${isBlocked ? "bloqueada" : "suspendida"}${
    reason ? ` por este motivo: "${reason}"` : ""
  }. Quisiera más información y saber qué debo hacer para reactivarla.`;
  const supportHref = supportWhatsapp
    ? `https://wa.me/${supportWhatsapp.replace(/\D/g, "")}?text=${encodeURIComponent(waMessage)}`
    : "/contacto";

  return (
    <div className="flex min-h-dvh items-center justify-center bg-surface-container p-4">
      <div className="w-full max-w-md rounded-2xl bg-surface-container-lowest p-7 text-center shadow-lg">
        <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-full bg-error/10">
          <Ban className="h-7 w-7 text-error" />
        </div>
        <h1 className="mb-2 text-title-lg font-bold text-on-surface">
          {isBlocked ? "Tu tienda está bloqueada" : "Tu tienda está pausada"}
        </h1>
        <p className="mb-1 text-[13.5px] leading-relaxed text-on-surface-variant">
          {reason ||
            (isBlocked
              ? "El equipo la bloqueó por incumplir alguna de las reglas de la plataforma."
              : "Se pausó automáticamente por inactividad prolongada en el panel de vendedor.")}
        </p>
        {dateLabel && <p className="mb-4 text-[12px] text-outline">Pausada el {dateLabel}.</p>}
        <p className="mb-6 text-[13px] leading-relaxed text-on-surface-variant">
          Tu tienda y tus productos no son visibles en el sitio mientras esté {isBlocked ? "bloqueada" : "pausada"}.
          Contáctanos para resolverlo: tus datos, pedidos y reseñas siguen intactos.
        </p>
        <div className="flex flex-col gap-2.5">
          <a
            href={supportHref}
            target={supportWhatsapp ? "_blank" : undefined}
            rel={supportWhatsapp ? "noreferrer" : undefined}
            className="rounded-xl bg-primary px-5 py-2.5 text-[13px] font-semibold text-white transition hover:bg-primary/90"
          >
            Contactar soporte
          </a>
          <button
            onClick={onLogout}
            className="rounded-xl border border-outline-variant px-5 py-2.5 text-[13px] font-semibold text-on-surface transition hover:bg-surface-variant"
          >
            Cerrar sesión
          </button>
        </div>
      </div>
    </div>
  );
}

// Bloque 259: preguntas rápidas del asistente. Una tienda sin plan de pago ve
// otras, que además invitan a conocer lo que ganaría con la suscripción.
// Bloque 291: las sugerencias enseñan qué puede hacer el asistente y cómo mejorar el negocio.
const VENDOR_ASSISTANT_PROMPTS = [
  "¿Qué puedes hacer por mi tienda?",
  "Dame un resumen de todo lo que puedes consultar de mi negocio",
  "¿Cómo puedo mejorar mi negocio?",
  "¿Cómo funciona el algoritmo y cómo subo posiciones?",
  "Resume cómo me fue esta semana",
  "Dame consejos para esta semana",
];
const VENDOR_ASSISTANT_PROMPTS_FREE = [
  "¿Qué puedes hacer por mi tienda?",
  "¿Cómo puedo vender más con mi tienda?",
  "¿Cómo funciona el algoritmo y cómo subo posiciones?",
  "¿Qué le falta a mi tienda para atraer más clientes?",
  "¿Qué gano si verifico mi tienda y me suscribo?",
];

export default function VendorLayout() {
  // Bloque 60: la sesión/rol ya se validó un nivel arriba (ver
  // ProtectedRoute en App.jsx) — acá solo hace falta `user` para pedir la
  // tienda propia, nunca hay que volver a chequear si hay sesión.
  const { user, logout } = useAuth();
  // `plans` (filas de /settings) sirve para nombrar, en el aviso de una sección fuera del plan, desde qué plan la tiene; antes
  // se pedía /settings aparte con la misma clave de caché.
  const { siteName, logoUrl, supportWhatsapp, planNames, defaultPlanKey, plans, requirePaymentToActivate } = usePlatformSettings();
  const navigate = useNavigate();
  const location = useLocation();
  const [sidebarOpen, setSidebarOpen] = useState(false);
  // Por debajo de lg el menú es un cajón que se esconde con -translate-x-full: sigue en la página, así que el teclado y el
  // lector de pantalla lo recorrían cerrado. Con `inert` (ver el <aside>) queda fuera mientras está cerrado; en escritorio
  // siempre está a la vista y no se toca.
  const isDesktop = useMediaQuery("(min-width: 1024px)");
  const menuButtonRef = useRef(null);
  const closeMenuButtonRef = useRef(null);

  // Bloque 20: el drawer mobile se cierra solo al navegar a otra sección —
  // sin esto quedaba abierto tapando la pantalla nueva.
  useEffect(() => {
    setSidebarOpen(false);
  }, [location.pathname]);

  // Cerrar a mano (botón, Escape o el fondo oscuro) devuelve el foco al botón que lo abrió, para que el teclado siga donde
  // estaba. Al cerrarse por navegar no se mueve: el foco va con la pantalla nueva. El foco se mueve en el efecto de abajo y
  // no aquí: mientras el cajón sigue abierto, <main> (donde está ese botón) todavía es inert y no acepta el foco.
  const returnFocusRef = useRef(false);
  function closeSidebar() {
    returnFocusRef.current = true;
    setSidebarOpen(false);
  }

  // Abierto en móvil: el foco entra al menú y Escape lo cierra.
  useEffect(() => {
    if (!sidebarOpen) {
      if (returnFocusRef.current) {
        returnFocusRef.current = false;
        menuButtonRef.current?.focus();
      }
      return undefined;
    }
    if (isDesktop) return undefined;
    closeMenuButtonRef.current?.focus();
    const onKeyDown = (e) => {
      if (e.key !== "Escape") return;
      returnFocusRef.current = true;
      setSidebarOpen(false);
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [sidebarOpen, isDesktop]);

  // Uso del panel por sección (lo ve el admin en la ficha de la tienda). Solo cuenta a la tienda y su equipo.
  usePanelUsage(location.pathname, !isSupportMode && (user?.role === "VENDOR" || user?.role === "VENDOR_STAFF"));

  // Bloque 168 (bug real reportado en vivo — "no suena cuando entran [los
  // pedidos]"): el aviso de sonido de NewOrderPopup.jsx llega por un poll de
  // fondo, sin ningún click justo en ese instante — un AudioContext nace
  // suspendido hasta el primer gesto real del usuario en la página. Esto
  // desbloquea con el primer click/tecla/touch en CUALQUIER parte del
  // panel (por ejemplo, el vendedor tocando un link del menú al entrar),
  // para el resto de la sesión.
  useEffect(() => {
    unlockAudioOnFirstInteraction();
  }, []);

  // Bloque 60: logout() ahora avisa al backend para revocar la sesión de
  // verdad (antes solo borraba el token del lado del cliente). El destino
  // pasa a ser el login de vendedor (antes iba siempre a "/", incluso acá).
  async function handleLogout() {
    await logout();
    navigate(loginPathFor(location.pathname), { replace: true });
  }

  // Bloque 144 (bug real reportado en vivo — "el admin aprobó la solicitud,
  // pero al entrar al panel del vendedor y actualizar la página, seguía
  // mostrando 'en revisión'"): el caché persistido de React Query (Bloque
  // 136, staleTime de 5min global) es justo lo que causaba esto —
  // verificationStatus/planType de esta misma query alimentan el badge y
  // el resto del panel, y si se los vuelve a pedir dentro de esos 5
  // minutos de la última vez (típico: el vendedor ya tenía el panel
  // abierto/visitado antes de que el admin aprobara), React Query los
  // daba por "frescos" y ni siquiera intentaba un refetch de fondo al
  // montar de nuevo, ni con un F5 real (el caché persistido se hidrata
  // ANTES que cualquier fetch). `refetchOnMount:"always"` fuerza un
  // pedido real cada vez que este layout monta, sin importar qué tan
  // fresco esté el caché — el resto del sitio sigue beneficiándose del
  // caché de 5min de siempre, esto es una excepción puntual para el único
  // dato cuyo desfase de minutos realmente confunde (¿ya me aprobaron o
  // no?, ¿tengo el badge o no?).
  const {
    data: vendor,
    isLoading: vendorLoading,
    isError,
    error: vendorError,
    refetch: refetchVendor,
    fetchStatus: vendorFetchStatus,
  } = useQuery({
    queryKey: ["my-vendor"],
    queryFn: async () => (await api.get("/vendors/me")).data.vendor,
    enabled: !!user,
    // Una respuesta 4xx es definitiva (sin tienda, sin acceso, plan sin equipo) y no se repite. Un 500 sí, dos veces: suele
    // ser un fallo de un momento. Sin respuesta o con 502/503/504 no hace falta: el interceptor de lib/api.js ya repitió
    // la petición 3 veces con espera; sumarle más alargaría el esqueleto en un corte de red en vez de mostrar Reintentar.
    retry: (failureCount, err) => {
      const status = err?.response?.status;
      return failureCount < 2 && status >= 500 && ![502, 503, 504].includes(status);
    },
    refetchOnMount: "always",
    // Sin activar: se pregunta cada 30 s para que el panel se abra solo cuando el equipo apruebe (o avise si devolvió algo).
    refetchInterval: (q) => (["AWAITING_PAYMENT", "IN_REVIEW", "NEEDS_FIXES"].includes(q.state.data?.activationStatus) ? 30_000 : false),
  });
  // Bloque 222: mismo criterio que resolveVendorImg (VendorProfile.jsx) —
  // el logo puede ser un archivo subido (path relativo al backend) o un
  // link externo pegado a mano (ya viene absoluto).
  const vendorLogoUrl = vendor?.logoUrl ? (/^https?:\/\//.test(vendor.logoUrl) ? vendor.logoUrl : `${api.defaults.baseURL}${vendor.logoUrl}`) : null;

  // Bloque 183: solo se pide para un usuario de sistema — es de donde sale
  // `allowedSections` (VendorStaff, no vive en Vendor) para filtrar el NAV
  // y bloquear rutas fuera de su sección por URL directa.
  // Bloque 187 (bug real reportado en vivo, con captura — "edité un usuario
  // desde el panel y le di más acceso a secciones... y en el panel del
  // usuario no me sale nada, aun cuando debería salir en tiempo real"):
  // MISMO bug que Bloque 144 ya había resuelto para `my-vendor` (el
  // staleTime global de 5min de queryClient.js, sumado a que el caché de
  // React Query se persiste en localStorage — ver ese archivo — hace que ni
  // siquiera un F5 completo dispare un refetch real dentro de esa ventana),
  // pero nunca se aplicó acá. Sin `refetchOnMount`, recargar la página del
  // usuario de sistema seguía pintando las secciones/permisos VIEJOS que
  // ya tenía guardados en el celular/navegador. `refetchInterval` es la
  // otra mitad — "en tiempo real" de verdad: si el vendedor le cambia el
  // acceso mientras ese usuario sigue con el panel ABIERTO (sin recargar
  // nada), el cambio le llega solo, sin que tenga que cerrar sesión.
  const isStaff = user?.role === "VENDOR_STAFF";
  const setup = useNewStoreSetup(vendor, !!user && !isStaff);
  const {
    data: staffProfile,
    isError: staffProfileFailed,
    error: staffProfileError,
    refetch: refetchStaffProfile,
    fetchStatus: staffProfileFetchStatus,
  } = useQuery({
    queryKey: ["my-staff-profile"],
    queryFn: async () => (await api.get("/vendor-staff/me/profile")).data,
    enabled: !!user && isStaff,
    refetchOnMount: "always",
    // Bloque 201 (bug real reportado en vivo — "no hay buena conexión entre
    // las secciones... recuerda todos los cambios realizados se mostrarán
    // en tiempo real siempre"): 30s bajó a 10s — un usuario recién editado
    // (nueva sección, nuevo tipo) tiene que verlo llegar rápido mientras
    // sigue con el panel abierto, sin tener que cerrar sesión ni recargar.
    refetchInterval: 10000,
  });

  // Feature B: cuántos reportes de fraude siguen esperando SU respuesta —
  // no hay endpoint de conteo dedicado (a diferencia de errorCount en
  // AdminLayout.jsx), se reusa la misma lista que consume VendorFraudReports.jsx.
  const { data: myFraudReports } = useQuery({
    queryKey: ["my-fraud-reports"],
    queryFn: async () => (await api.get("/reports/me/list")).data.reports,
    enabled: !!user && !isSupportMode,
    refetchInterval: 20000,
  });
  const fraudReportsPendingCount = (myFraudReports ?? []).filter((r) => r.status === "EVIDENCE_REQUESTED" && !r.evidenceSentAt).length;

  // Usuario del equipo que todavía no se tomó la foto ni confirmó sus datos: el servidor le cierra el panel, así que se le
  // muestra solo ese paso (antes de pedir la tienda, que le respondería 403).
  if (isStaff && staffProfile && staffProfile.profileConfirmed === false) {
    return (
      <StaffOnboarding
        onLogout={handleLogout}
        onConfirmed={() => {
          refetchStaffProfile();
          refetchVendor();
        }}
      />
    );
  }
  // Ya confirmó sus datos pero no aceptó la versión vigente de los términos de uso.
  if (isStaff && staffProfile && staffProfile.profileConfirmed && staffProfile.termsAccepted === false) {
    return (
      <StaffTermsGate
        onLogout={handleLogout}
        onAccepted={() => {
          refetchStaffProfile();
          refetchVendor();
        }}
      />
    );
  }
  if (isStaff && !staffProfile && !staffProfileFailed && staffProfileFetchStatus !== "paused") return <AppShellSkeleton />;

  if (vendorLoading) return <AppShellSkeleton />;

  // Un VENDOR autenticado sin tienda propia (404) o sin sesión válida (401) no tiene nada que hacer acá: mismo destino que
  // ProtectedRoute usaría. El resto de los errores tiene su propia pantalla (ver panelLoadProblem); un corte de red o del
  // servidor con la tienda ya cargada deja seguir con lo que había.
  if (isError) {
    const problem = panelLoadProblem(vendorError);
    if (problem === "login") return <Navigate to="/vendedor/ingresar" replace />;
    if (!vendor || DEFINITIVE_PROBLEMS.has(problem)) {
      return (
        <VendorLoadProblemGate
          problem={problem}
          onRetry={() => refetchVendor()}
          onLogout={handleLogout}
          supportWhatsapp={supportWhatsapp}
        />
      );
    }
  }
  // Sin tienda y sin error tampoco se pinta el panel: las páginas hijas darían por hecho que `vendor` existe. Pasa cuando
  // el navegador ya avisó que no hay red (en la primera carga o al pulsar Reintentar): React Query deja la consulta en
  // pausa, con isLoading e isError en false, y antes seguía hasta el menú con una tienda vacía. No se fuerza la petición
  // (networkMode "always"): con la tienda en caché, cada intento fallido sin red dejaría además un aviso de error.
  if (!vendor) {
    if (vendorFetchStatus === "paused") return <VendorLoadProblemGate problem="offline" onLogout={handleLogout} supportWhatsapp={supportWhatsapp} />;
    return <AppShellSkeleton />;
  }

  // Bloque 183: se espera también a staffProfile antes de decidir nada —
  // sin esto, un usuario de sistema vería el NAV completo (sin filtrar)
  // por un instante mientras esa segunda consulta todavía está en camino.
  // Si esa consulta falla, antes el esqueleto quedaba para siempre: ahora se explica igual que con /vendors/me.
  if (isStaff && !staffProfile) {
    // Misma pausa sin red que arriba: sin esto el esqueleto quedaba fijo hasta que volviera la conexión, sin explicar nada.
    if (staffProfileFetchStatus === "paused") return <VendorLoadProblemGate problem="offline" onLogout={handleLogout} supportWhatsapp={supportWhatsapp} />;
    if (!staffProfileFailed) return <AppShellSkeleton />;
    // Aquí un 404 no es "sin tienda" (eso ya lo habría dicho /vendors/me) sino que falta la ficha del personal: sin acceso.
    const problem = staffProfileError?.response?.status === 404 ? "noAccess" : panelLoadProblem(staffProfileError);
    if (problem === "login") return <Navigate to="/vendedor/ingresar" replace />;
    return (
      <VendorLoadProblemGate
        problem={problem}
        onRetry={() => refetchStaffProfile()}
        onLogout={handleLogout}
        supportWhatsapp={supportWhatsapp}
      />
    );
  }

  // Bloque 211 (pedido explícito — auto-eliminación de cuenta, 30 días de
  // gracia): va ANTES del gate de isBlocked/SUSPENDED de siempre — cuando el
  // dueño pide su propia baja, Vendor.isBlocked también queda true (ver
  // auth.controller.js), así que este chequeo tiene que ganarle a ese de
  // abajo para mostrar el aviso correcto (con botón de reactivar) en vez del
  // genérico de "tienda bloqueada".
  if (user?.deletionRequestedAt) {
    return <AccountPendingDeletionNotice scheduledFor={deletionScheduledFor(user.deletionRequestedAt)} canReactivate onLogout={handleLogout} />;
  }
  // El dueño pidió la baja pero quien entró es otro (personal viendo el
  // panel de una tienda que se está por ir) — solo informa, no reactiva.
  if (vendor?.deletionRequestedAt) {
    return (
      <AccountPendingDeletionNotice
        scheduledFor={deletionScheduledFor(vendor.deletionRequestedAt)}
        canReactivate={false}
        storeMode
        onLogout={handleLogout}
      />
    );
  }

  // Suspendida por falta de pago del plan: el dueño sigue entrando a su panel para pagar (aviso en PlanBillingBanner).
  if ((vendor?.status === "SUSPENDED" && !vendor?.billingSuspendedAt) || vendor?.isBlocked) {
    return <VendorAccessBlockedGate vendor={vendor} supportWhatsapp={supportWhatsapp} onLogout={handleLogout} />;
  }

  const mySections = staffProfile?.allowedSections ?? null;
  // Sin el primer pago confirmado el panel es solo un recorrido: cada sección explica qué hace y nada se puede cambiar (el
  // servidor también lo cierra). Solo quedan reales el pago, los mensajes al equipo y los avisos.
  const tourMode = !isStaff && !isSupportMode && ["AWAITING_PAYMENT", "IN_REVIEW", "NEEDS_FIXES"].includes(vendor?.activationStatus);
  // Escáner del encabezado: la tienda y quien tenga Productos o Pedidos leen el código en la tienda; un agente de ventas, solo con su
  // permiso de proponer pedidos. Agregar un producto desconocido exige poder modificar Productos.
  const scanUrl = !isStaff || mySections?.includes("productos") || mySections?.includes("pedidos") ? "/products/me/scan" : staffProfile?.canCreateOrders ? "/vendor-staff/me/agent/scan" : null;
  const canScanAdd = !isStaff || (!!mySections?.includes("productos") && (staffProfile?.sectionPermissions?.productos ?? "manage") === "manage");
  const nav = NAV.filter((n) => !n.restaurantOnly || vendor?.isRestaurant)
    .filter((n) => !n.unverifiedOnly || vendor?.verificationStatus !== "VERIFIED")
    // Bloque 202: "Productos Asignados" nunca para el dueño/admin, y para
    // un usuario de sistema solo si ya tiene algo asignado — se filtra
    // ANTES del resto (aplica igual a ambos roles, a diferencia de todo lo
    // demás de acá que solo recorta para isStaff).
    .filter((n) => !n.staffOnly || (isStaff && staffProfile?.hasAssignedProducts))
    .filter((n) => !n.staffAlways || isStaff)
    // Lo que el plan no trae no sale en el menú, ni para el dueño ni para el personal: antes se mostraba y cada botón de
    // adentro terminaba en un 403 del servidor.
    // El dueño sí ve lo que su plan no trae, con la etiqueta del plan que lo incluye (al abrirlo, la pantalla explica y lleva a
    // Suscripción). El personal y el soporte no pueden cambiar el plan: para ellos sigue sin salir.
    .filter((n) => planIncludes(n, vendor?.planFeatures) || (!isStaff && !isSupportMode))
    .map((n) => (tourMode || planIncludes(n, vendor?.planFeatures) ? n : { ...n, lockedPlan: firstPlanWith(plans, n.planFlag)?.displayName ?? "Plan superior" }))
    .filter((n) => !isSupportMode || supportCanOpen(n.to))
    .map((n) => (isSupportMode && n.to === "/vendedor/perfil" ? { ...n, label: "Datos y logo" } : n))
    .filter((n) => {
      if (!isStaff) return true; // Dueño/admin: sin recorte, comportamiento de siempre.
      if (n.ownerOnly) return false; // Nunca delegable — ver el comentario largo arriba de NAV.
      if (n.anySection) return n.anySection.some((s) => mySections.includes(s));
      return !n.section || mySections.includes(n.section);
    });

  // Bloque 183 (defensa en profundidad — "las demás secciones él no las
  // verá"): ocultar el link del NAV no alcanza solo, cualquiera puede
  // escribir la URL a mano. Si un usuario de sistema cae en una ruta fuera
  // de lo que tiene asignado (owner-only o una sección que no le dieron),
  // se lo manda a la primera sección real que sí tiene — "Mi perfil" solo
  // si no tiene NINGUNA (caso raro: se le sacaron todas las secciones).
  // Se compara con la ruta normalizada como la entiende el router (ver normalizePanelPath): sin esto, una mayúscula o una
  // barra al final saltaban los dos bloqueos de abajo.
  const currentPath = normalizePanelPath(location.pathname);
  const currentNavItem = navItemForPath(currentPath);
  // Sección fuera del plan a la que se llegó por un enlace directo o por el buscador. Mesas de una tienda que no es
  // restaurante no cuenta: ahí la propia pantalla explica que es solo para restaurantes.
  const planLockedItem =
    !tourMode && currentNavItem && !planIncludes(currentNavItem, vendor?.planFeatures) && (!currentNavItem.restaurantOnly || vendor?.isRestaurant)
      ? currentNavItem
      : null;
  if (isSupportMode && !supportCanOpen(currentPath)) return <Navigate to="/vendedor" replace />;
  const planLockedFrom = planLockedItem ? firstPlanWith(plans, planLockedItem.planFlag) : null;
  // Un restaurante puede tener mesas guardadas aunque su plan no las incluya (registro o bajada de plan): se le dice.
  const savedTables = planLockedItem?.planFlag === "allowQrTables" ? (vendor?.tables ?? []).filter((t) => !t.deletedAt).length : 0;
  const savedTablesText = savedTables > 0 ? ` Tienes ${savedTables} ${savedTables === 1 ? "mesa guardada: se activa" : "mesas guardadas: se activan"} al cambiar a un plan que las incluya.` : "";

  if (isStaff) {
    const isOwnerOnlyExtra = OWNER_ONLY_EXTRA_PATHS.some((p) => currentPath === p || currentPath.startsWith(`${p}/`));
    // El personal no puede cambiar el plan: se le manda a su primera sección, igual que con una sección que no le dieron.
    const blocked =
      !!planLockedItem ||
      isOwnerOnlyExtra ||
      currentNavItem?.ownerOnly ||
      (currentNavItem?.staffOnly && !staffProfile?.hasAssignedProducts) ||
      (currentNavItem?.section && !mySections.includes(currentNavItem.section)) ||
      (currentNavItem?.anySection && !currentNavItem.anySection.some((s) => mySections.includes(s)));
    if (blocked) {
      const fallback = nav.find((n) => n.section) ?? nav.find((n) => n.to === "/vendedor/perfil");
      return <Navigate to={fallback?.to ?? "/vendedor/perfil"} replace />;
    }
  }

  // Bloque 183 + auditoría de roles: la tarjeta "Mejora tu plan" es para la tienda sin verificar que tampoco tiene un plan de
  // pago activo. Antes salía a cualquier tienda sin la insignia, también a la que ya paga un plan que no la da.
  // Sin plan gratis la suscripción es obligatoria: en vez de invitar a mejorarla, el menú cierra con la tarjeta de soporte.
  const showUpgradeCard = !requirePaymentToActivate && !isStaff && !isSupportMode && !!vendor && !vendor.isVerified && !vendorPlanStatus(vendor, planNames, defaultPlanKey ?? null).premium;
  const showSupportCard = !!requirePaymentToActivate && !isSupportMode && !!vendor;

  return (
    // Bloque 220 (pedido explícito, con imagen de referencia de un dashboard
    // fintech — "quiero que rediseñes los paneles... estructura como la de
    // la imagen"): el sidebar pasa de ir pegado al borde a ser una tarjeta
    // FLOTANTE (margen + esquinas redondeadas + sombra propia) sobre un
    // fondo gris parejo, igual que el "lienzo" de la referencia — pero SIN
    // tocar ninguna de las clases de mobile (fixed/inset-y-0/translate-x)
    // documentadas más abajo, que ya resuelven 3 bugs reales de Safari
    // iOS/iPad. Confirmado con el usuario: el menú se queda con texto (no
    // solo íconos como en la imagen) — con ~15 secciones, íconos solos
    // obligarían a adivinar qué es cada uno.
    <div className="min-h-dvh bg-surface-container lg:grid lg:grid-cols-[248px_minmax(0,1fr)] lg:gap-4 lg:p-4">
      {sidebarOpen && (
        <div aria-hidden="true" className="fixed inset-0 z-40 animate-overlay-in bg-black/50 lg:hidden" onClick={closeSidebar} />
      )}

      <aside
        id="vendor-sidebar"
        aria-label="Menú del panel"
        // Cerrado en móvil: fuera del foco del teclado y de los lectores de pantalla (mismo criterio que CartDrawer.jsx).
        inert={!isDesktop && !sidebarOpen ? "" : undefined}
        // Bug real reportado en vivo (con captura de celular): `h-dvh` es una
        // unidad DINÁMICA — se recalcula en vivo mientras el navegador
        // oculta/muestra su barra de direcciones al hacer scroll, así que un
        // `fixed` con altura en dvh se veía "romper"/reacomodar a mitad de
        // gesto. En mobile (fixed) se saca la altura explícita del todo —
        // `inset-y-0` (top:0/bottom:0) ya alcanza para que el navegador la
        // calce exacto contra el viewport real, sin ningún valor que
        // recalcular en cada frame (geometría nativa, no CSS reactivo).
        // Bloque 179 (bug real reportado en vivo, con captura de iPad —
        // "deslizo la sección hacia abajo y se sube la barra lateral,
        // dejando ese espacio en blanco debajo"): el razonamiento anterior
        // de que "en desktop (lg:sticky) no hay barra de navegador que
        // aparezca/desaparezca, así que lg:h-dvh es seguro" resultó falso
        // para un caso real: un iPad en horizontal (o cualquier tablet
        // ancha) cruza el breakpoint `lg` — entra al layout de escritorio —
        // pero sigue siendo Safari de iPadOS, que SÍ tiene su propia barra
        // de pestañas/herramientas que se colapsa sola al hacer scroll,
        // igual que en mobile. `lg:h-dvh` sobre un elemento `sticky` se
        // recalculaba a mitad del gesto de scroll — el mismo bug de arriba,
        // solo que en la rama que se había asumido seguro. `lg:h-screen`
        // usa una altura que el navegador fija UNA sola vez (no se
        // recalcula en cada frame mientras la barra de Safari se
        // colapsa/expande) — elimina la fuente del glitch sin perder el
        // "alto explícito" que sticky sigue necesitando para que el nav
        // interno sepa cuándo scrollear en vez de empujar la tarjeta.
        // `svh` (small viewport height) en vez de `screen`/`vh` a propósito
        // — por spec es SIEMPRE el tamaño más chico (con la barra de Safari
        // visible), garantizado a no recalcularse nunca durante un scroll;
        // `vh`/`h-screen` históricamente tuvo comportamiento inconsistente
        // entre navegadores mobile justo en este escenario.
        className={`fixed inset-y-0 left-0 z-50 flex w-[248px] flex-col bg-primary px-3.5 py-[22px] transition-transform duration-300 ease-out lg:sticky lg:top-4 lg:h-[calc(100svh-32px)] lg:translate-x-0 lg:rounded-3xl lg:shadow-[0_20px_50px_-20px_rgba(14,26,40,0.4)] ${
          sidebarOpen ? "translate-x-0" : "-translate-x-full"
        }`}
      >
        {/* En móvil el cajón trae su propio botón de cerrar (antes solo se cerraba tocando el fondo oscuro, que con teclado o
            lector de pantalla no existe). */}
        <div className="mb-2 flex flex-shrink-0 items-center gap-1">
          <Link to="/" className="flex min-w-0 flex-1 items-center gap-2.5 px-2">
            {logoUrl ? (
              <img src={logoUrl} alt={siteName} className="h-8 w-8 flex-shrink-0 rounded object-cover" />
            ) : (
              <div className="flex h-8 w-8 flex-shrink-0 items-center justify-center rounded bg-secondary-container font-display text-base font-extrabold text-primary">
                {siteName.charAt(0).toUpperCase()}
              </div>
            )}
            <span className="truncate font-display text-lg font-bold text-white">{siteName}</span>
          </Link>
          <button
            ref={closeMenuButtonRef}
            type="button"
            onClick={closeSidebar}
            aria-label="Cerrar menú"
            className="-my-1.5 flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-full text-white/80 hover:bg-white/10 hover:text-white lg:hidden"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        <div className="mb-3 flex-shrink-0 border-b border-white/10 px-2 pb-4">
          <div className="mt-3 flex items-center gap-2">
            {/* Bloque 222 (bug real reportado en vivo — "si la tienda ya
                tiene un logo... no se muestra en la esquina superior
                izquierda, eso no está conectado correctamente"): este
                cuadro solo pintaba la inicial del nombre, sin importar si
                vendor.logoUrl ya existía — mismo helper de resolución de
                URL relativa/absoluta que usa VendorProfile.jsx. */}
            <div className="flex h-[34px] w-[34px] flex-shrink-0 items-center justify-center overflow-hidden rounded-[9px] bg-primary-container font-display text-sm font-bold text-white">
              {vendorLogoUrl ? (
                <img src={vendorLogoUrl} alt="" className="h-full w-full object-cover" />
              ) : (
                vendor?.companyName?.[0]
              )}
            </div>
            <div>
              <div className="flex items-center gap-1">
                <span className="text-label-md font-bold text-white">{vendor?.companyName}</span>
                {vendor?.isVerified && <VerifiedBadge size="sm" />}
              </div>
              <div className="text-[11px] font-semibold text-secondary-container">
                {!isStaff && vendor?.isRestaurant ? "Restaurante · " : ""}
                {/* El plan con el nombre que le puso el admin (cualquier plan, también uno nuevo); sin pagar o sin la insignia que
                    pide, se muestra el plan por defecto. La prueba gratis se marca con los días que quedan. Mientras /settings no
                    responde no se pinta nada, para no mostrar la clave interna del plan. */}
                {isStaff ? "Usuario autorizado" : tourMode ? "Sin plan activo" : vendor && defaultPlanKey ? (() => {
                  const plan = vendorPlanStatus(vendor, planNames, defaultPlanKey);
                  return `Plan ${plan.label}${plan.daysLabel ? ` · ${plan.daysLabel.toLowerCase()}` : ""}`;
                })() : null}
              </div>
            </div>
          </div>
        </div>

        {/* Historial de bugs reales reportados en vivo sobre este bloque
            nav+tarjeta — 3 intentos previos, cada uno resolvía uno y abría
            otro:
            (1) Sin `min-h-0` en el nav, un hijo flex nunca se encoge por
            debajo del alto de su propio contenido — con poco alto
            disponible (ventanas angostas, escalado de Windows) el nav se
            desbordaba del `<aside>` entero, cortando "Mi perfil" y la
            tarjeta sin ninguna forma de llegar a ellos con scroll.
            (2) Con `flex-1` en el nav (para que ocupe el espacio restante),
            en iOS Safari el viewport visible CRECE en vivo al deslizar (la
            barra de direcciones se colapsa) — el nav crecía de más y dejaba
            un hueco vacío entre "Mi perfil" y la tarjeta, variable según el
            estado de esa barra.
            (3) Sacar `flex-1` del nav resolvía el hueco de arriba, pero
            movía el problema: la tarjeta quedaba pegada justo debajo del
            nav SIN margen garantizado — probado con `mt-auto` (empuja la
            tarjeta al fondo real), pero cuando el espacio disponible era
            justo (frecuente en iOS Safari con la barra expandida, incluso
            recién cargada la página, sin haber scrolleado nada) el margen
            automático se reducía a 0 y la tarjeta quedaba pegada al nav —
            "se pega" el mismo síntoma reportado por el usuario, solo que la
            causa ahora era el margen colapsando en vez de la barra de
            direcciones.
            Solución final, con prioridad correcta: verificado en vivo (con
            captura real) que el intento anterior dejaba "Ver planes" cortado
            apenas cargaba la página, sin necesidad de ningún scroll previo
            — porque el nav "ganaba" el espacio disponible mostrando sus 11
            links completos y la tarjeta perdía, quedando cortada. El orden
            correcto es al revés: la tarjeta (el CTA de upsell) NUNCA debe
            cortarse — si algo tiene que ceder espacio y scrollear, es el
            menú, no la tarjeta. Logo y datos de tienda (arriba) llevan
            `flex-shrink-0` explícito — nunca ceden espacio. El scroll vive
            en el nav mismo (`min-h-0 overflow-y-auto`, SIN `flex-1` — no
            crece de más, ver bug #2 arriba) — es el único elemento sin
            `flex-shrink-0`, así que absorbe TODA la reducción cuando el
            espacio no alcanza, revelando el resto de sus links con su
            propia barra de scroll interna. El separador (`flex-1 min-h-3`)
            y la tarjeta (`flex-shrink-0`) nunca ceden ni un píxel — quedan
            siempre completos y visibles, sin importar qué tan poco espacio
            quede para el nav. */}
        {/* Fase 3 de agentes: lo que el usuario del equipo lleva ganado, siempre a la vista. */}
        {isStaff && !isSupportMode && <StaffFundCard />}

        <nav className="flex min-h-0 flex-col gap-[3px] overflow-y-auto">
          <GroupedNav
            items={nav}
            groups={NAV_GROUPS}
            storageKey="vendor-nav-groups"
            defaultOpen
            badgeFor={(n) => (n.badge ? fraudReportsPendingCount : 0)}
            renderLink={({ to, label, icon: Icon, end, badge, lockedPlan }) => (
            <NavLink
              key={to}
              to={to}
              end={end}
              className={({ isActive }) =>
                `flex items-center gap-[11px] rounded px-3 py-2.5 text-[13.5px] font-semibold ${
                  isActive ? "bg-secondary-container text-primary" : "text-white/70 hover:bg-white/5 hover:text-white"
                }`
              }
            >
              <Icon className="h-[17px] w-[17px]" />
              <span className={`min-w-0 flex-1 ${lockedPlan ? "truncate" : ""}`}>{label}</span>
              {lockedPlan && (
                <span className="flex max-w-[104px] flex-shrink-0 items-center gap-1 rounded-full bg-white/10 px-2 py-0.5 text-[10px] font-bold uppercase leading-4 tracking-wide text-white/75" title={`Disponible desde el plan ${lockedPlan}`}>
                  <Lock className="h-2.5 w-2.5 flex-shrink-0" aria-hidden="true" />
                  <span className="truncate">{lockedPlan}</span>
                </span>
              )}
              {badge && fraudReportsPendingCount > 0 && (
                <span className="flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-error px-1 text-[10px] font-bold text-white">
                  {fraudReportsPendingCount}
                </span>
              )}
            </NavLink>
            )}
          />
        </nav>

        {/* Bloque 183: el upsell de "Mejora tu plan" es una decisión de
            negocio/pago del DUEÑO — nunca se le muestra a un usuario de
            sistema, que ni siquiera puede entrar a Verificación y plan
            para actuar sobre esto. */}
        {(showUpgradeCard || showSupportCard) && <div aria-hidden="true" className="min-h-3 flex-1" />}
        {showSupportCard && <SupportCard supportWhatsapp={supportWhatsapp} siteName={siteName} storeName={vendor?.companyName} />}

        {/* Pedido explícito: llamado a la acción "glass" visible SOLO para
            tiendas todavía no verificadas — desaparece solo en cuanto
            vendor.isVerified pasa a true (mismo campo computado que ya usa el
            badge de arriba) o en cuanto la tienda tiene un plan de pago
            activo (ver showUpgradeCard). Nunca muestra un monto
            acá — el precio real vive en /vendedor/verificacion, a donde
            lleva "Ver planes". Compacta a propósito (ícono en línea con el
            título, no arriba solo) para no restarle alto a la lista de
            secciones de arriba. */}
        {showUpgradeCard && (
          <Link
            to="/vendedor/verificacion"
            className="group flex flex-shrink-0 flex-col gap-1.5 overflow-hidden rounded-xl border border-white/15 bg-white/10 p-2.5 shadow-[0_4px_24px_rgba(0,0,0,0.18)] backdrop-blur-md transition-colors hover:bg-white/[0.15]"
          >
            <div className="flex items-center gap-2">
              <div className="flex h-6 w-6 flex-shrink-0 items-center justify-center rounded-full bg-white text-primary">
                <Zap className="h-3 w-3" fill="currentColor" strokeWidth={0} />
              </div>
              <span className="text-[12.5px] font-bold text-white">Mejora tu plan</span>
            </div>
            <p className="text-[10.5px] leading-[13px] text-white/70">
              Mira los planes y desbloquea más funciones para hacer crecer tu tienda.
            </p>
            <span className="mt-0.5 flex items-center justify-center rounded-lg bg-secondary-container py-1.5 text-[11px] font-bold text-primary transition group-hover:brightness-95">
              Ver planes
            </span>
          </Link>
        )}
      </aside>
      {/* Bloque 260 (pedido explícito — "el contenido debe ajustarse al ancho de la
          pantalla, solo se desliza de arriba a abajo"): min-w-0 deja que el
          contenido se encoja dentro de la grilla y overflow-x-clip recorta
          cualquier sobrante horizontal sin crear un contenedor de scroll (el
          buscador fijo de arriba sigue pegado). Las tablas anchas ya traen su
          propio scroll interno. */}
      {/* Con el cajón abierto en móvil, lo de detrás queda fuera del teclado: Tab no se escapa a la pantalla tapada. */}
      <main inert={!isDesktop && sidebarOpen ? "" : undefined} className="min-w-0 overflow-x-clip px-4 pb-28 pt-6 lg:px-[38px] lg:pt-4">
        {/* Bloque 233 (pedido explícito, con captura — "esta barra siempre
            debe aparecer fija en el panel de vendedores para fácil acceso a
            su uso"): antes se iba con el resto del contenido al hacer
            scroll — el buscador global y la campanita son justo lo que más
            sentido tiene tener a mano sin importar cuánto se haya bajado en
            una lista larga (Productos, Pedidos, etc). `sticky top-2`
            respecto al scroll de la página; z-index por encima del
            contenido normal pero por debajo del overlay del sidebar móvil
            (z-40, ver más arriba) y de los popups globales (z-50+). */}
        {isSupportMode ? (
          <SupportModeBar vendorName={vendor.companyName} menuRef={menuButtonRef} menuOpen={sidebarOpen} onOpenMenu={() => setSidebarOpen(true)} />
        ) : (
        <div data-toast-anchor className="sticky top-2 z-30 lg:top-4 mb-5 flex items-center gap-3 rounded-2xl border border-surface-container-high/70 bg-surface-container-lowest px-4 py-2.5 shadow-[0_1px_2px_rgba(15,23,42,0.04),0_10px_24px_-12px_rgba(15,23,42,0.1)] lg:px-5">
          {/* 44px de área táctil con márgenes negativos: la barra conserva su alto y el ícono no se mueve. */}
          <button
            ref={menuButtonRef}
            type="button"
            onClick={() => setSidebarOpen(true)}
            className="-m-1 flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-md text-on-surface-variant hover:bg-surface-container-high lg:hidden"
            aria-label="Abrir menú"
            aria-controls="vendor-sidebar"
            aria-expanded={sidebarOpen}
          >
            <Menu className="h-5 w-5" />
          </button>
          {/* Bloque 175 (pedido explícito): buscador global del panel —
              pedidos, clientes (por nombre/teléfono en sus pedidos),
              productos y secciones/configuraciones. Montado acá (no dentro
              de una sección puntual) para que esté disponible sin importar
              en qué parte del panel esté el vendedor, igual que el badge de
              notificaciones de al lado. */}
          <div data-support-private className="flex-1 lg:max-w-[420px]">
            {/* Bloque 185 (bug real reportado en vivo — "si el usuario
                escribe productos se muestra como resultado de búsqueda la
                sección Productos, eso no puede pasar"): mySections es null
                para dueño/admin (sin recorte); un array para un usuario de
                sistema — VendorSearchBar filtra secciones/resultados con
                esto, nunca solo ocultando el link del NAV. */}
            <VendorSearchBar vendor={vendor} staffSections={isStaff ? mySections : null} />
          </div>
          <div className="flex flex-shrink-0 items-center gap-1">
            {!isStaff && <SupportScreenShare />}
            {!isSupportMode && <PanelScanButton scanUrl={scanUrl} canAdd={canScanAdd} />}
            <span data-support-private className="contents">
              <VendorNotificationBell />
            </span>
            <button
              onClick={handleLogout}
              title="Cerrar sesión"
              aria-label="Cerrar sesión"
              className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-full text-on-surface-variant hover:bg-surface-container-high"
            >
              <LogOut className="h-[18px] w-[18px]" />
            </button>
          </div>
        </div>
        )}
        {!isSupportMode && (
          <AudioUnlockBanner
            vendor={vendor}
            enabled={!isStaff || (!!mySections?.includes("pedidos") && !!staffProfile?.receivesOrderNotifications)}
          />
        )}
        {!isStaff && !isSupportMode && <SupportAccessBanner />}
        {/* Bloque 235 (pedido explícito — trial gratuito de 30 días del
            Plan Premium): solo el dueño/admin decide sobre esto, nunca un
            usuario de sistema (mismo criterio que OffersAnnouncementPopup
            de abajo). */}
        {!isStaff && !tourMode && <StoreVisibilityBanner vendor={vendor} />}
        {!isStaff && !isSupportMode && !tourMode && <TrialChecklistBanner vendor={vendor} />}
        {!isStaff && !tourMode && <TrialStatusBanner vendor={vendor} />}
        {!isStaff && !isSupportMode && <ActivationBanner vendor={vendor} onOpenSetup={setup.show} />}
        {!isStaff && !isSupportMode && <PlanBillingBanner vendor={vendor} />}
        {!isStaff && !isSupportMode && <RenewalReminder vendor={vendor} />}
        <OfflineBar />
        {/* Bloque 185: `sectionPermissions` (null para dueño/admin — sin
            restricción de nivel) viaja a cada página hija para que pueda
            ocultar/deshabilitar sus propios botones de escritura cuando el
            usuario de sistema solo tiene "view" en esa sección — el
            servidor ya lo rechaza igual (requireVendorWrite), esto es
            además para no mostrar un botón que va a fallar. */}
        {/* Bloque 232 (pedido explícito — fusión de "Ofertas de tienda" y
            "Códigos de descuento" en una sola sección con pestañas):
            VendorStoreOffers.jsx necesita saber qué secciones tiene
            realmente el usuario de sistema (no solo el nivel view/manage de
            las que ya tiene) para decidir qué pestaña(s) mostrarle — antes
            ninguna página hija recibía `mySections`, solo VendorLayout lo
            usaba para su propio NAV. */}
        {/* Al dueño, en una sección que su plan no trae, se le explica qué gana y desde qué plan, en vez de la pantalla con
            botones que el servidor rechaza (o de mandarlo a otra sección sin decirle por qué). */}
        {tourMode && !["/vendedor/activar", "/vendedor/pago-manual", "/vendedor/mensajes", "/vendedor/verificacion"].includes(currentPath) ? (
          <PanelTour path={currentNavItem?.to ?? "/vendedor"} item={currentNavItem ?? nav[0]} nav={nav} inReview={vendor?.activationStatus === "IN_REVIEW"} onOpenSetup={setup.mode === "setup" || setup.mode === "fixes" ? setup.show : null} />
        ) : planLockedItem ? (
          <div>
            <h1 className="mb-4 font-display text-[22px] font-extrabold leading-tight tracking-tight text-on-surface sm:text-[26px]">{planLockedItem.label}</h1>
            <PlanUpsell
              title={planLockedItem.upsell.title}
              text={`${planLockedItem.upsell.text}${planLockedFrom ? ` Disponible desde el plan ${planLockedFrom.displayName}.` : ""}${savedTablesText}`}
            />
          </div>
        ) : (
          <Outlet context={{ vendor, isStaff, staffSectionPermissions: isSupportMode ? SUPPORT_PERMISSIONS : staffProfile?.sectionPermissions ?? null, staffDirectOrders: !!staffProfile?.directOrders, mySections }} />
        )}
      </main>
      {/* Bloque 235: mismo z-[80] que OffersAnnouncementPopup de arriba —
          nunca compiten de verdad por pantalla, uno exige
          trialStartedAt==null y el otro trialEndsAt!=null, mutuamente
          excluyentes en la práctica. */}
      {/* Soporte no ve las ventanas ni los avisos del dueño: contestarlos o cerrarlos es cosa de la tienda. */}
      {!isSupportMode && (
        <>
      {!isStaff && <SupportRequestPopup />}
          {!isStaff && !tourMode && <TrialOfferPopup vendor={vendor} />}
          {/* Bloque 259 (pedido explícito): asistente de negocio como botón flotante en
              TODAS las pantallas del panel del dueño (antes una sección del menú, solo
              para tiendas verificadas con plan). Lo usa también una tienda sin plan:
              recibe consejos y la recomendación de suscribirse. Un usuario de sistema
              no lo ve (son consejos sobre todo el negocio). */}
          {!isStaff && (
            <div data-support-private>
              <BusinessAssistantWidget endpoint="/vendors/me/assistant" quickPrompts={VENDOR_ASSISTANT_PROMPTS} quickPromptsFree={VENDOR_ASSISTANT_PROMPTS_FREE} />
            </div>
          )}
          {/* Reportar un error visual de la pantalla actual (captura, consola y lo último que hizo): dueño y usuarios del sistema. */}
          <div data-support-private>
            <ReportProblemButton />
          </div>
          {!isStaff && !tourMode && <TrialWelcomePopup vendor={vendor} />}
          {/* Documentos aprobados por el equipo: felicitación y camino al paso 3 (el pago). Solo el dueño decide sobre el plan. */}
          {!isStaff && !tourMode && <DocsApprovedPopup vendor={vendor} />}
          {/* Tienda nueva: configurar paso a paso, elegir plan y pagar; y la felicitación mientras el equipo revisa. */}
          <Suspense fallback={null}>
            {(setup.mode === "setup" || setup.mode === "fixes") && (
              <SetupWindow key={setup.mode} vendor={vendor} mode={setup.mode} open={setup.open} onClose={setup.close} initialPlanType={setup.initialPlanType} />
            )}
            {setup.mode === "review" && <ReviewWindow vendor={vendor} email={user?.email} open={setup.open} onClose={setup.close} />}
          </Suspense>
          {/* Bloque 164: montado a nivel de layout (como el de arriba) — así
              suena y aparece sin importar en qué sección del panel esté el
              vendedor, no solo dentro de "Pedidos". Bloque 183: un usuario de
              sistema SIN la sección "pedidos" asignada no debe recibir este
              aviso — no tiene ninguna acción real que pueda hacer con él (el
              endpoint que lo alimenta ya se lo negaría igual). Bloque 205
              (pedido explícito — "los que no lo tengan habilitado no recibirán
              las notificaciones en pantalla para nuevos pedidos"): además de
              tener la sección, el usuario tiene que tener
              receivesOrderNotifications prendido — un mesero lo trae prendido
              por default, un agente de ventas no, salvo que el dueño lo
              habilite a mano (ver VendorUsers.jsx). El dueño/admin nunca pasa
              por este chequeo (siempre reciben el aviso). */}
          <NewOrderPopup
            vendor={vendor}
            enabled={!isStaff || (!!mySections?.includes("pedidos") && !!staffProfile?.receivesOrderNotifications)}
            staffSectionPermissions={isStaff ? staffProfile?.sectionPermissions ?? null : null}
          />
          {/* Bloque 231 (bug real reportado en vivo — "cuando entra un pedido
              nuevo el panel de vendedor no suena ni muestra la notificación"):
              mismo criterio de montaje/gate que NewOrderPopup de arriba, pero
              para pedidos NORMALES (no de mesa) — antes esa mitad no tenía
              ningún aviso, para NINGUNA tienda, no solo restaurantes. */}
          <NewRegularOrderPopup
            vendor={vendor}
            enabled={!isStaff || (!!mySections?.includes("pedidos") && !!staffProfile?.receivesOrderNotifications)}
            staffSectionPermissions={isStaff ? staffProfile?.sectionPermissions ?? null : null}
          />
          {/* Bloque 188: mismo criterio de montaje/gate que NewOrderPopup —
              global al panel, solo restaurantes, solo si el usuario de sistema
              tiene la sección "pedidos" Y receivesOrderNotifications. Nunca
              compiten por el mismo pedido a la vez (ver el comentario largo en
              StaleOrderAlert.jsx). */}
          <StaleOrderAlert
            vendor={vendor}
            enabled={!isStaff || (!!mySections?.includes("pedidos") && !!staffProfile?.receivesOrderNotifications)}
            staffSectionPermissions={isStaff ? staffProfile?.sectionPermissions ?? null : null}
          />
          {/* Bloque 194 (pedido explícito): ofertas dirigidas a un vendedor (o a
              la tienda de un usuario de sistema — VENDOR_STAFF ve las de su
              empleador, ver el comentario largo en targetedOffers.controller.js)
              como popup al entrar al panel. Mismo z-index que NewOrderPopup/
              StaleOrderAlert de arriba — en el caso raro de coincidir con uno de
              esos 2, no truena (el último montado queda arriba en el DOM), solo
              se superponen visualmente. `enabled` espera a que vendor/user ya
              hayan cargado (mismo criterio que NewOrderPopup/StaleOrderAlert,
              que ya vienen recibiendo `vendor` solo cuando existe). */}
          <TargetedOfferPopup enabled={!!vendor && !!user && !tourMode} />
          {/* Avisos del admin para las tiendas (Admin > Avisos a tiendas): solo al dueño. */}
          <VendorPanelNoticePopup enabled={!!vendor && user?.role === "VENDOR" && !tourMode} />
        </>
      )}
    </div>
  );
}
