import { Link, useLocation } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { AlertTriangle, ClipboardList, Clock, Rocket } from "lucide-react";
import { api } from "../../lib/api.js";

// Tienda nueva sin activar (sin plan gratis): le dice al dueño en qué paso va y qué falta. Mientras no esté activa no se ve
// en el sitio ni recibe pedidos, pero el panel funciona para prepararla. Una tienda activa no muestra nada.
export function ActivationBanner({ vendor }) {
  const { pathname } = useLocation();
  const status = vendor?.activationStatus;
  const pending = status === "AWAITING_PAYMENT" || status === "IN_REVIEW" || status === "AWAITING_PROFILE";
  // El motivo de un rechazo solo viene en la suscripción; se comparte la consulta con Suscripción y Pago manual.
  const { data: subscription } = useQuery({
    queryKey: ["my-subscription"],
    queryFn: async () => (await api.get("/verification/me/subscription")).data.subscription,
    enabled: pending,
    staleTime: 60_000,
  });
  // En la propia pantalla de activación el aviso repite lo que ya dice la página.
  if (!pending || pathname === "/vendedor/activar") return null;
  const inReview = status === "IN_REVIEW";
  const needsProfile = status === "AWAITING_PROFILE";
  const expired = !!vendor?.planExpiredAt && !needsProfile;
  const rejected = !inReview && !needsProfile && !!subscription?.pendingRenewal?.rejectReason;
  const onActivationPage = ["/vendedor/activar", "/vendedor/pago-manual"].includes(pathname);
  const Icon = needsProfile ? ClipboardList : inReview ? Clock : expired ? AlertTriangle : Rocket;
  const title = needsProfile ? "Pago aprobado: completa tu tienda" : inReview ? "Estamos revisando tu pago" : rejected ? "No pudimos aprobar tu pago" : expired ? "Tu plan venció y tu tienda está suspendida" : "Tu tienda aún no está activa";
  const text = needsProfile
    ? "Tu tienda no se ve hasta que completes todos los datos obligatorios. Tu plan empieza a contar cuando los completes."
    : inReview
      ? "Tu tienda sale al público en cuanto el equipo apruebe el pago, y tu plan cuenta desde ese día. Mientras tanto puedes seguir preparándola."
      : rejected
        ? subscription.pendingRenewal.rejectReason
        : expired
          ? "Ya no se ve, perdió la insignia y las funciones del plan, y no se puede modificar nada hasta que pagues. Tus datos siguen guardados."
          : "Elige tu plan y paga para activarla. Hasta entonces nadie la ve ni puede pedirte, pero puedes prepararla desde aquí.";

  return (
    <div role="status" className={`mb-4 flex flex-col gap-3 rounded-2xl border p-4 sm:flex-row sm:items-center ${rejected || expired ? "border-error/30 bg-error/[0.06]" : "border-tertiary-accent/30 bg-tertiary-accent/[0.06]"}`}>
      <Icon className={`h-5 w-5 flex-shrink-0 ${rejected || expired ? "text-error" : "text-tertiary-accent"}`} aria-hidden="true" />
      <div className="min-w-0 flex-1">
        <p className="text-[13.5px] font-bold text-on-surface">{title}</p>
        <p className="text-[12.5px] text-on-surface-variant">{text}</p>
      </div>
      {!onActivationPage && (
        <Link to={needsProfile ? "/vendedor/completar" : "/vendedor/activar"} className="flex min-h-11 flex-shrink-0 items-center justify-center rounded-xl bg-primary px-4 text-[13px] font-bold text-white hover:bg-primary/90">
          {needsProfile ? "Completar mi tienda" : inReview ? "Ver mi pago" : rejected ? "Corregir mi pago" : expired ? "Pagar para volver" : "Elegir plan y pagar"}
        </Link>
      )}
    </div>
  );
}
