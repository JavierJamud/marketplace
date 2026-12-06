import { useEffect, useState } from "react";
import { Link, useLocation } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { CalendarClock, Gift, X } from "lucide-react";
import { api } from "../../lib/api.js";

// Aviso de vencimiento del plan (sin plan gratis: el día que vence sin pago la tienda se suspende, sin días de gracia).
//  - Ventana emergente a 30 días o menos, una vez al día, para que quien está trabajando en su panel agregue más meses a tiempo.
//  - Aviso fijo arriba a 15 días o menos (sigue en cada pantalla hasta que pague).
// Los meses que se agregan se suman al final de lo que ya tiene: no pierde ningún día.
const POPUP_DAYS = 30;
const BANNER_DAYS = 15;
const fmtDate = (d) => new Date(d).toLocaleDateString("es-CU", { day: "numeric", month: "long", year: "numeric", timeZone: "America/Havana" });
const today = () => new Date().toISOString().slice(0, 10);

function seenToday(key) {
  try {
    return localStorage.getItem(key) === today();
  } catch {
    return false;
  }
}
function markSeen(key) {
  try {
    localStorage.setItem(key, today());
  } catch {
    /* sin almacenamiento (ventana privada): se vuelve a mostrar en otra visita */
  }
}

export function RenewalReminder({ vendor, withPopup = true }) {
  const { pathname } = useLocation();
  const active = vendor?.activationStatus === "ACTIVE";
  const { data: subscription } = useQuery({
    queryKey: ["my-subscription"],
    queryFn: async () => (await api.get("/verification/me/subscription")).data.subscription,
    enabled: active,
    staleTime: 5 * 60_000,
  });
  const key = `renewal-popup-${vendor?.id ?? "v"}`;
  const days = subscription?.daysRemaining;
  // Un plan que se renueva solo con tarjeta, una prueba o un plan sin fecha no piden este aviso.
  const applies = active && !!subscription && !subscription.autoRenews && !subscription.inTrial && !subscription.cancelAtPeriodEnd && !!subscription.periodEnd && days != null && days >= 0 && days <= POPUP_DAYS;
  const [open, setOpen] = useState(false);
  const onPayPage = ["/vendedor/verificacion", "/vendedor/pago-manual", "/vendedor/activar"].includes(pathname);

  useEffect(() => {
    if (withPopup && applies && !onPayPage && !seenToday(key)) setOpen(true);
  }, [withPopup, applies, onPayPage, key]);

  // Fecha única para que todas las tiendas elijan un plan: pop-up una vez al día y aviso fijo hasta que pague.
  const choice = active && subscription?.planChoice && !onPayPage ? subscription.planChoice : null;
  const choiceKey = `choice-popup-${vendor?.id ?? "v"}-${choice?.dueAt ?? ""}`;
  const [choiceOpen, setChoiceOpen] = useState(false);
  useEffect(() => {
    if (withPopup && choice && !applies && !seenToday(choiceKey)) setChoiceOpen(true);
  }, [withPopup, choice, applies, choiceKey]);

  if (choice && !applies) {
    const d = choice.daysLeft;
    const when = d <= 0 ? "Hoy es el último día" : d === 1 ? "Queda 1 día" : `Quedan ${d} días`;
    const closeChoice = () => {
      markSeen(choiceKey);
      setChoiceOpen(false);
    };
    return (
      <>
        <div role="status" className="mb-4 flex flex-col gap-3 rounded-2xl border border-tertiary-accent/30 bg-tertiary-accent/[0.06] p-4 sm:flex-row sm:items-center">
          <CalendarClock className="h-5 w-5 flex-shrink-0 text-tertiary-accent" aria-hidden="true" />
          <div className="min-w-0 flex-1">
            <p className="text-[13.5px] font-bold text-on-surface">Elige tu plan antes del {fmtDate(choice.dueAt)}</p>
            <p className="text-[12.5px] text-on-surface-variant">
              Desde esa fecha todas las tiendas necesitan un plan de pago. {when}: si no hay un pago aprobado, tu tienda se suspende y deja de verse.
              {choice.promo ? ` ${choice.promo.name}: pagando ${choice.promo.minMonths} meses o más ahorras hasta ${choice.promo.maxPercent} %.` : " Pagar varios meses juntos tiene descuento."}
            </p>
          </div>
          <Link to="/vendedor/verificacion" className="flex min-h-11 flex-shrink-0 items-center justify-center rounded-xl bg-primary px-4 text-[13px] font-bold text-white hover:bg-primary/90">
            Elegir plan
          </Link>
        </div>
        {choiceOpen && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" onClick={(e) => e.target === e.currentTarget && closeChoice()}>
            <div role="dialog" aria-modal="true" aria-labelledby="choice-popup-title" className="modal-panel-6 relative max-h-[90vh] w-full max-w-sm overflow-y-auto rounded-xl bg-surface-container-lowest p-6">
              <button type="button" onClick={closeChoice} aria-label="Cerrar" className="absolute right-2 top-2 flex h-11 w-11 items-center justify-center rounded-full text-outline hover:bg-surface-container">
                <X className="h-5 w-5" aria-hidden="true" />
              </button>
              <div className="mb-3.5 flex h-12 w-12 items-center justify-center rounded-full bg-tertiary-accent/10">
                <CalendarClock className="h-6 w-6 text-tertiary-accent" aria-hidden="true" />
              </div>
              <h2 id="choice-popup-title" className="mb-1.5 pr-8 text-title-lg font-bold text-on-surface">
                Cambio importante: elige tu plan antes del {fmtDate(choice.dueAt)}
              </h2>
              <p className="mb-2 text-[13px] text-on-surface">
                Desde esa fecha <strong>todas las tiendas</strong> de Baznova necesitan un plan de pago activo. {when}. Si no hay un pago aprobado ese día, tu tienda se suspende, deja de verse y pierde la insignia y las funciones.
              </p>
              <p className="mb-3 text-[12.5px] text-outline">Tus productos y tus datos se conservan. Tu tienda vuelve en cuanto el equipo apruebe tu pago.</p>
              {choice.promo && (
                <div className="mb-4 flex items-start gap-2.5 rounded-xl border border-secondary/30 bg-secondary-container/20 p-3">
                  <Gift className="mt-0.5 h-5 w-5 flex-shrink-0 text-secondary" aria-hidden="true" />
                  <p className="text-[12.5px] text-on-surface">
                    <strong>{choice.promo.name}:</strong> pagando {choice.promo.minMonths} meses o más de una vez ahorras hasta {choice.promo.maxPercent} %{choice.promo.endsAt ? `, hasta el ${fmtDate(choice.promo.endsAt)}` : ""}.
                  </p>
                </div>
              )}
              <div className="flex flex-col gap-2 sm:flex-row-reverse">
                <Link to="/vendedor/verificacion" onClick={closeChoice} className="flex min-h-11 flex-1 items-center justify-center rounded-md bg-primary px-4 text-label-md font-bold text-on-primary hover:bg-primary-container">
                  Elegir plan
                </Link>
                <button type="button" onClick={closeChoice} className="min-h-11 flex-1 rounded-md border border-outline-variant px-4 text-label-md font-semibold text-on-surface-variant">
                  Más tarde
                </button>
              </div>
            </div>
          </div>
        )}
      </>
    );
  }
  if (!applies) return null;
  const close = () => {
    markSeen(key);
    setOpen(false);
  };
  const left = days <= 0 ? "hoy" : days === 1 ? "mañana" : `en ${days} días`;
  const scheduled = subscription.scheduled?.length > 0;

  return (
    <>
      {days <= BANNER_DAYS && !onPayPage && (
        <div role="status" className="mb-4 flex flex-col gap-3 rounded-2xl border border-tertiary-accent/30 bg-tertiary-accent/[0.06] p-4 sm:flex-row sm:items-center">
          <CalendarClock className="h-5 w-5 flex-shrink-0 text-tertiary-accent" aria-hidden="true" />
          <div className="min-w-0 flex-1">
            <p className="text-[13.5px] font-bold text-on-surface">Tu plan vence el {fmtDate(subscription.periodEnd)}</p>
            <p className="text-[12.5px] text-on-surface-variant">Ese día, si no hay un pago aprobado, tu tienda se suspende y deja de verse. Agrega meses ahora: se suman al final y no pierdes ningún día.</p>
          </div>
          <Link to="/vendedor/verificacion" className="flex min-h-11 flex-shrink-0 items-center justify-center rounded-xl bg-primary px-4 text-[13px] font-bold text-white hover:bg-primary/90">
            Agregar meses
          </Link>
        </div>
      )}

      {open && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" onClick={(e) => e.target === e.currentTarget && close()}>
          <div role="dialog" aria-modal="true" aria-labelledby="renewal-popup-title" className="modal-panel-6 relative w-full max-w-sm rounded-xl bg-surface-container-lowest p-6">
            <button type="button" onClick={close} aria-label="Cerrar" className="absolute right-2 top-2 flex h-11 w-11 items-center justify-center rounded-full text-outline hover:bg-surface-container">
              <X className="h-5 w-5" aria-hidden="true" />
            </button>
            <div className="mb-3.5 flex h-12 w-12 items-center justify-center rounded-full bg-tertiary-accent/10">
              <CalendarClock className="h-6 w-6 text-tertiary-accent" aria-hidden="true" />
            </div>
            <h2 id="renewal-popup-title" className="mb-1.5 pr-8 text-title-lg font-bold text-on-surface">
              Tu plan {subscription.planName} vence {left}
            </h2>
            <p className="mb-2 text-[13px] text-on-surface">
              Vigente hasta el <strong>{fmtDate(subscription.periodEnd)}</strong>. Tu tienda está funcionando bien: para que no se suspenda ese día, agrega más meses desde ahora.
            </p>
            <p className="mb-5 text-[12.5px] text-outline">
              Los meses nuevos se suman al final de lo que ya pagaste, sin perder días, y pagar varios meses tiene descuento.
              {scheduled && " Ya tienes un pago aprobado programado para cuando termine este periodo."}
            </p>
            <div className="flex flex-col gap-2 sm:flex-row-reverse">
              <Link to="/vendedor/verificacion" onClick={close} className="flex min-h-11 flex-1 items-center justify-center rounded-md bg-primary px-4 text-label-md font-bold text-on-primary hover:bg-primary-container">
                Agregar meses
              </Link>
              <button type="button" onClick={close} className="min-h-11 flex-1 rounded-md border border-outline-variant px-4 text-label-md font-semibold text-on-surface-variant">
                Más tarde
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
