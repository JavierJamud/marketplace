import { Link, useLocation } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { AlertTriangle, ClipboardList, Clock, Rocket } from "lucide-react";
import { api } from "../../lib/api.js";
import { setupModeOf } from "./setup/useNewStoreSetup.js";

// Tienda nueva sin activar (sin plan gratis): le dice al dueño en qué paso va y qué falta. Mientras no esté activa no se ve
// en el sitio ni recibe pedidos, pero el panel es solo un recorrido hasta que se confirme el pago. Una tienda activa no muestra nada.
export function ActivationBanner({ vendor, onOpenSetup }) {
  const { pathname } = useLocation();
  const status = vendor?.activationStatus;
  const pending = status === "AWAITING_PAYMENT" || status === "IN_REVIEW" || status === "AWAITING_PROFILE" || status === "NEEDS_FIXES";
  // El motivo de un rechazo solo viene en la suscripción; se comparte la consulta con Suscripción y Pago manual.
  const { data: subscription } = useQuery({
    queryKey: ["my-subscription"],
    queryFn: async () => (await api.get("/verification/me/subscription")).data.subscription,
    enabled: pending,
    staleTime: 60_000,
  });
  // En la propia pantalla de activación el aviso repite lo que ya dice la página.
  if (!pending || pathname === "/vendedor/activar") return null;
  if (status === "AWAITING_PAYMENT" && !vendor?.planExpiredAt && pathname === "/vendedor/pago-manual") return null;
  const inReview = status === "IN_REVIEW";
  const needsProfile = status === "AWAITING_PROFILE";
  const fixes = status === "NEEDS_FIXES";
  // Tienda nueva o con datos devueltos: el botón abre la ventana de configuración en vez de llevar a la pantalla de pago.
  const setupMode = setupModeOf(vendor);
  const opensSetup = setupMode === "setup" || fixes;
  const reviewHours = subscription?.activation?.reviewHours ?? 24;
  const expired = !!vendor?.planExpiredAt && !needsProfile;
  const rejected = !inReview && !needsProfile && !fixes && !!subscription?.pendingRenewal?.rejectReason;
  const onActivationPage = ["/vendedor/activar", "/vendedor/pago-manual"].includes(pathname);
  const Icon = needsProfile || fixes ? ClipboardList : inReview ? Clock : expired ? AlertTriangle : Rocket;
  const title = fixes ? "Corrige unos datos para activar tu tienda" : needsProfile ? "Pago aprobado: completa tu tienda" : inReview ? "Estamos revisando tu pago y tus datos" : rejected ? "No pudimos aprobar tu pago" : expired ? "Tu plan venció y tu tienda está suspendida" : "Termina de configurar tu cuenta";
  const text = fixes
    ? `${vendor.activationFixReason ?? "El equipo encontró algo por corregir."} Tu pago está guardado.`
    : needsProfile
    ? "Tu tienda no se ve hasta que completes todos los datos obligatorios. Tu plan empieza a contar cuando los completes."
    : inReview
      ? `Suele tardar minutos y como máximo ${reviewHours} horas. Revisa tu correo cada cierto tiempo: ahí te avisamos cuando tu cuenta esté activa. Tu plan cuenta desde ese día.`
      : rejected
        ? subscription.pendingRenewal.rejectReason
        : expired
          ? "Ya no se ve, perdió la insignia y las funciones del plan, y no se puede modificar nada hasta que pagues. Tus datos siguen guardados."
          : "Completa los datos de tu tienda, elige tu plan y paga para empezar a vender. Hasta entonces el panel es solo un recorrido.";

  return (
    <div role="status" className={`mb-4 flex flex-col gap-3 rounded-2xl border p-4 sm:flex-row sm:items-center ${rejected || expired ? "border-error/30 bg-error/[0.06]" : "border-tertiary-accent/30 bg-tertiary-accent/[0.06]"}`}>
      <Icon className={`h-5 w-5 flex-shrink-0 ${rejected || expired ? "text-error" : "text-tertiary-accent"}`} aria-hidden="true" />
      <div className="min-w-0 flex-1">
        <p className="text-[13.5px] font-bold text-on-surface">{title}</p>
        <p className="text-[12.5px] text-on-surface-variant">{text}</p>
      </div>
      {opensSetup && !rejected && (
        <button type="button" onClick={onOpenSetup} className="flex min-h-11 flex-shrink-0 items-center justify-center rounded-xl bg-primary px-4 text-[13px] font-bold text-white hover:bg-primary/90">
          {fixes ? "Corregir mis datos" : "Continuar configuración"}
        </button>
      )}
      {!onActivationPage && (!opensSetup || rejected) && (
        <Link to={needsProfile ? "/vendedor/completar" : rejected ? "/vendedor/pago-manual" : "/vendedor/activar"} className="flex min-h-11 flex-shrink-0 items-center justify-center rounded-xl bg-primary px-4 text-[13px] font-bold text-white hover:bg-primary/90">
          {needsProfile ? "Completar mi tienda" : inReview ? "Ver mi pago" : rejected ? "Corregir mi pago" : expired ? "Pagar para volver" : "Elegir plan y pagar"}
        </Link>
      )}
    </div>
  );
}
