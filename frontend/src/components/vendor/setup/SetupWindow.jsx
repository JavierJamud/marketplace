import { useEffect, useId, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, Check, CreditCard, Lock, Send, X } from "lucide-react";
import { api } from "../../../lib/api.js";
import { SETUP_STEPS } from "../../../lib/setupSteps.js";
import { useDialogLayer } from "../../admin/plans/useDialogLayer.js";
import { Button } from "../../ui/Button.jsx";
import { StepProgress } from "../../ui/StepProgress.jsx";
import { PaymentChooser } from "../PaymentChooser.jsx";
import { IdentityStep, StoreDataStep, ZoneStep } from "../../../pages/vendor/VendorSetupGuide.jsx";
import { StoreBrandingCard } from "../../../pages/vendor/VendorProfile.jsx";

// Ventana que termina de configurar una tienda nueva: datos, logo, dónde vende, identidad y, al final, el plan y el pago. Un paso no
// se abre hasta que el servidor confirma el anterior (GET /vendors/me/trial → checklist); el pago también lo comprueba el servidor.
// Con mode "fixes" muestra solo las partes que el equipo devolvió y termina en "Enviar a revisión": el pago ya está guardado.
const HELP = {
  datos: "Es lo que tus clientes leen de tu negocio.",
  logo: "Sale en tu página y en tus productos.",
  zona: "Tus clientes te encuentran por la provincia donde vendes.",
  identidad: "Solo la ve el equipo de Baznova. Confirma que detrás de la tienda hay una persona real.",
  plan: "El último paso. Cuando el equipo confirme tu pago, tu tienda sale al público.",
  enviar: "Cuando esté todo corregido, envíalo. Tu pago está guardado: no tienes que pagar otra vez.",
};
const PLAN_STEP = { id: "plan", title: "Tu plan y el pago", short: "Plan y pago", icon: CreditCard, keys: [] };
const SEND_STEP = { id: "enviar", title: "Enviar a revisión", short: "Enviar", icon: Send, keys: [] };
const fetchTrial = async () => (await api.get("/vendors/me/trial")).data.trial;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

export function SetupWindow({ vendor, mode = "setup", open, onClose, initialPlanType }) {
  const queryClient = useQueryClient();
  const titleId = useId();
  const ref = useRef(null);
  const bodyRef = useRef(null);
  const [openId, setOpenId] = useState(null);
  const [checking, setChecking] = useState(false);
  const [notice, setNotice] = useState("");
  const fixes = mode === "fixes";
  useDialogLayer(ref, { open, onEscape: onClose });

  const { data: trial, isError, refetch } = useQuery({ queryKey: ["vendor-trial"], queryFn: fetchTrial, enabled: open });
  const { data: subscription } = useQuery({
    queryKey: ["my-subscription"],
    queryFn: async () => (await api.get("/verification/me/subscription")).data.subscription,
    enabled: open && !fixes,
  });

  const missingOf = (step, checklist) => step.keys.map((k) => checklist?.find((i) => i.key === k)).filter((i) => i && !i.done);
  const steps = fixes ? [...SETUP_STEPS.filter((s) => vendor?.activationFixSections?.includes(s.id)), SEND_STEP] : [...SETUP_STEPS, PLAN_STEP];
  const doneAt = (step) => step.keys.length > 0 && !!trial && missingOf(step, trial.checklist).length === 0;
  const firstPending = fixes ? steps[0] : steps.find((s) => !doneAt(s)) ?? PLAN_STEP;
  const current = steps.find((s) => s.id === openId) ?? firstPending;
  const index = steps.indexOf(current);
  // En orden: se puede volver a cualquier paso hecho, pero no saltar uno pendiente. Al corregir, todas las partes están abiertas.
  const reachable = (i) => fixes || i <= steps.indexOf(firstPending);

  // Al abrir otro paso la ventana vuelve arriba: si no, el paso nuevo se veía empezado.
  useEffect(() => {
    bodyRef.current?.scrollTo({ top: 0 });
  }, [current.id]);

  // Lo que faltaba se acaba de guardar: el aviso viejo se quita solo.
  useEffect(() => setNotice(""), [trial]);

  const go = (id) => {
    setNotice("");
    setOpenId(id);
  };

  // "Continuar" y cada "Guardar": se pregunta al servidor si el paso quedó completo. Si falta algo, se dice qué y no se avanza.
  async function verifyStep() {
    setNotice("");
    setChecking(true);
    try {
      const [fresh] = await Promise.all([queryClient.fetchQuery({ queryKey: ["vendor-trial"], queryFn: fetchTrial, staleTime: 0 }), wait(500)]);
      const missing = missingOf(current, fresh.checklist);
      if (missing.length) {
        setOpenId(current.id);
        setNotice(`Para continuar te falta: ${missing.map((m) => m.label.toLowerCase()).join(", ")}.`);
        return;
      }
      setOpenId(steps[index + 1]?.id ?? current.id);
    } catch {
      setNotice("No pudimos comprobar este paso. Revisa tu conexión y toca Continuar otra vez.");
    } finally {
      setChecking(false);
    }
  }

  const resubmit = useMutation({
    mutationFn: async () => (await api.post("/verification/me/activation/resubmit")).data,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["my-vendor"] });
      queryClient.invalidateQueries({ queryKey: ["my-subscription"] });
    },
    onError: (err) => setNotice(err.response?.data?.error ?? "No se pudo enviar. Revisa tu conexión e inténtalo de nuevo."),
  });

  const pending = subscription?.pendingRenewal;
  const busy = checking || resubmit.isPending;

  // Cerrada no se desmonta: quien va a mirar el panel a mitad de sus documentos no pierde lo que escribió ni sus fotos.
  return (
    <div className={`fixed inset-0 z-[150] ${open ? "flex" : "hidden"} items-end justify-center bg-black/55 sm:items-center sm:p-4`}>
      <div
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        className="flex h-dvh w-full flex-col bg-surface-container-lowest shadow-2xl outline-none motion-safe:animate-sheet-up sm:h-auto sm:max-h-[90dvh] sm:max-w-[760px] sm:rounded-3xl"
      >
        <header className="flex-shrink-0 border-b border-surface-container-high px-5 pb-4 pt-4 sm:px-7 sm:pt-6">
          <div className="flex items-start justify-between gap-3">
            <h2 id={titleId} className="font-display text-[20px] font-extrabold leading-tight tracking-tight text-on-surface sm:text-[24px]">
              {fixes ? "Corrige estos datos para activar tu tienda" : `Configura ${vendor?.companyName ?? "tu tienda"} para vender`}
            </h2>
            <button type="button" onClick={onClose} aria-label="Cerrar y ver el panel" className="-mr-2 -mt-2 flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-full text-on-surface-variant hover:bg-surface-container">
              <X className="h-5 w-5" aria-hidden="true" />
            </button>
          </div>
          <StepProgress className="mt-3" step={index + 1} total={steps.length} busy={busy} busyText={resubmit.isPending ? "Enviando a revisión..." : "Verificando este paso..."} />
          <ol className="mt-3 flex gap-1.5" aria-label="Pasos">
            {steps.map((s, i) => {
              const done = !fixes && doneAt(s);
              const isNow = s.id === current.id;
              const Icon = done ? Check : reachable(i) ? s.icon : Lock;
              return (
                <li key={s.id} className="min-w-0 flex-1">
                  <button
                    type="button"
                    disabled={!reachable(i) || busy}
                    aria-current={isNow ? "step" : undefined}
                    aria-label={`${s.title}${done ? ", hecho" : reachable(i) ? "" : ", se abre al completar el anterior"}`}
                    onClick={() => go(s.id)}
                    className={`flex min-h-11 w-full items-center justify-center gap-1.5 rounded-xl px-1.5 text-[12px] font-bold ${
                      isNow ? "bg-primary text-white" : done ? "bg-verified/10 text-verified-dark" : "bg-surface-container text-on-surface-variant disabled:opacity-60"
                    }`}
                  >
                    <Icon className="h-4 w-4 flex-shrink-0" aria-hidden="true" />
                    <span className="hidden truncate md:inline">{s.short ?? s.title}</span>
                  </button>
                </li>
              );
            })}
          </ol>
        </header>

        <div ref={bodyRef} className="min-h-0 flex-1 overflow-y-auto px-5 py-5 sm:px-7">
          {fixes && vendor?.activationFixReason && (
            <p role="status" className="mb-5 flex items-start gap-2.5 rounded-xl bg-error/[0.07] p-3.5 text-[13.5px] text-on-surface">
              <AlertTriangle className="mt-0.5 h-4 w-4 flex-shrink-0 text-error" aria-hidden="true" />
              <span>
                <strong>Lo que revisó el equipo:</strong> {vendor.activationFixReason}
              </span>
            </p>
          )}
          <div key={current.id} className="motion-safe:animate-step-in">
            <h3 className="text-[17px] font-bold text-on-surface">{current.title}</h3>
            <p className="mb-5 mt-1 text-[13.5px] text-on-surface-variant">{HELP[current.id]}</p>

            {isError && (
              <p className="text-[13.5px] text-error">
                No se pudo cargar tu avance.{" "}
                <button type="button" onClick={() => refetch()} className="min-h-11 font-bold underline">
                  Reintentar
                </button>
              </p>
            )}
            {!trial && !isError && <div className="h-48 animate-pulse rounded-2xl bg-surface-container-low" aria-label="Cargando" />}
            {trial && (
              <>
                {current.id === "datos" && <StoreDataStep vendor={vendor} onSaved={verifyStep} />}
                {current.id === "logo" && (
                  <div className="[&>div>div:first-child]:hidden [&>div]:mb-0 [&>div]:border-0 [&>div]:p-0 [&>div]:shadow-none">
                    <StoreBrandingCard vendor={vendor} />
                  </div>
                )}
                {current.id === "zona" && <ZoneStep vendor={vendor} inSetup onSaved={verifyStep} />}
                {current.id === "identidad" && (
                  <div className="[&>div>div:first-child]:hidden [&>div]:mb-0 [&>div]:border-0 [&>div]:p-0 [&>div]:shadow-none">
                    <IdentityStep vendor={vendor} verificationStatus={vendor?.verificationStatus} inSetup onSaved={verifyStep} />
                  </div>
                )}
                {current.id === "plan" && <PlanStep pending={pending} onClose={onClose} initialPlanType={initialPlanType} />}
                {current.id === "enviar" && (
                  <ul className="flex flex-col gap-2">
                    {steps.slice(0, -1).map((s) => (
                      <li key={s.id} className="flex min-h-12 items-center gap-3 rounded-xl bg-surface-container-low px-4 text-[14px] text-on-surface">
                        <s.icon className="h-4 w-4 flex-shrink-0 text-tertiary-accent" aria-hidden="true" />
                        <span className="min-w-0 flex-1 font-semibold">{s.title}</span>
                        <button type="button" onClick={() => go(s.id)} className="min-h-11 px-1 text-[13px] font-bold text-tertiary-accent">
                          Revisar
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </>
            )}
          </div>
        </div>

        {/* Junto a los botones y fuera de lo que se desliza: en el celular el aviso quedaba por debajo de la pantalla. */}
        {notice && (
          <p role="alert" className="flex-shrink-0 bg-error/10 px-5 py-3 text-[13.5px] font-semibold text-error sm:px-7">
            {notice}
          </p>
        )}
        <footer className="flex flex-shrink-0 items-center justify-between gap-3 border-t border-surface-container-high px-5 py-3 pb-[max(12px,env(safe-area-inset-bottom))] sm:px-7">
          <button type="button" onClick={onClose} className="min-h-11 text-left text-[13.5px] font-bold text-tertiary-accent">
            Ver un recorrido primero
          </button>
          <div className="flex gap-2">
            {index > 0 && (
              <Button type="button" variant="outline" size="md" className="rounded-xl" disabled={busy} onClick={() => go(steps[index - 1].id)}>
                Atrás
              </Button>
            )}
            {current.id === "enviar" ? (
              <Button type="button" size="md" className="rounded-xl" disabled={busy} onClick={() => { setNotice(""); resubmit.mutate(); }}>
                Enviar a revisión
              </Button>
            ) : current.id !== "plan" && (fixes || doneAt(current) || current.id === "logo") ? (
              <Button type="button" size="md" className="rounded-xl" disabled={busy || !trial} onClick={verifyStep}>
                Continuar
              </Button>
            ) : null}
          </div>
        </footer>
      </div>
    </div>
  );
}

// Elegir plan y pagar. Con un pago a medias o rechazado se dice arriba, con el camino para seguirlo sin elegir todo otra vez.
function PlanStep({ pending, onClose, initialPlanType }) {
  const unfinished = pending && !pending.paymentClaimedAt;
  return (
    <>
      {unfinished && (
        <div role="status" className={`mb-4 rounded-xl p-3.5 text-[13.5px] text-on-surface ${pending.rejectReason ? "bg-error/[0.07]" : "bg-tertiary-accent/[0.07]"}`}>
          {pending.rejectReason ? (
            <>
              <strong>No pudimos aprobar tu pago:</strong> {pending.rejectReason}
            </>
          ) : (
            <>
              Tienes un pago sin terminar: plan <strong>{pending.planName}</strong>, {pending.months} {pending.months === 1 ? "mes" : "meses"}.
            </>
          )}{" "}
          <Link to="/vendedor/pago-manual" onClick={onClose} className="inline-flex min-h-11 items-center font-bold text-tertiary-accent underline">
            {pending.rejectReason ? "Corregir y enviar de nuevo" : "Terminar este pago"}
          </Link>
        </div>
      )}
      <div className="[&>section]:mb-0 [&>section]:border-0 [&>section]:p-0 [&>section]:shadow-none">
        <PaymentChooser activation initialPlanType={initialPlanType} title="Elige tu plan y tus meses" intro="Pagar varios meses juntos tiene descuento." />
      </div>
    </>
  );
}
