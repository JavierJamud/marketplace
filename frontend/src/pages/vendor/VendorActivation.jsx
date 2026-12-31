import { Link, Navigate, useOutletContext, useSearchParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { AlertTriangle, CalendarCheck, CheckCircle2, ClipboardList, Clock, Rocket, Store } from "lucide-react";
import { api } from "../../lib/api.js";
import { PaymentChooser } from "../../components/vendor/PaymentChooser.jsx";
import { PanelSkeleton } from "../../components/ui/Skeleton.jsx";

const LINK_PRIMARY = "inline-flex min-h-11 items-center justify-center gap-2 rounded bg-primary px-5 py-2 text-center font-body text-[14px] font-semibold text-on-primary transition-colors hover:bg-primary-container";
const LINK_OUTLINE = "inline-flex min-h-11 items-center justify-center gap-2 rounded border border-outline px-5 py-2 text-center font-body text-[14px] font-semibold text-on-surface transition-colors hover:bg-surface-container";
const fmtDate = (d) => new Date(d).toLocaleDateString("es-CU", { day: "numeric", month: "long", year: "numeric" });
const fmtDateTime = (d) => new Date(d).toLocaleString("es-CU", { day: "numeric", month: "long", hour: "numeric", minute: "2-digit" });

// Pasos que ve el dueño, en este orden: registro, pago, revisión del equipo y tienda activa. Marca en cuál va.
const STEPS = [
  { key: "register", label: "Registro" },
  { key: "pay", label: "Pago" },
  { key: "review", label: "Revisión" },
  { key: "active", label: "Tienda activa" },
];

function Steps({ current }) {
  const at = STEPS.findIndex((s) => s.key === current);
  return (
    <ol className="mb-5 grid grid-cols-4 gap-1.5" aria-label="Pasos para activar tu tienda">
      {STEPS.map((s, i) => {
        const done = i < at;
        const now = i === at;
        return (
          <li key={s.key} aria-current={now ? "step" : undefined} className="min-w-0">
            <div className={`h-1.5 rounded-full ${done ? "bg-verified" : now ? "bg-primary" : "bg-surface-container-high"}`} />
            <p className={`mt-1.5 truncate text-[11.5px] font-bold ${now ? "text-on-surface" : done ? "text-verified-dark" : "text-outline"}`}>{s.label}</p>
          </li>
        );
      })}
    </ol>
  );
}

// El primer pago de una tienda nueva: elegir plan y meses, pagar y esperar la aprobación del equipo. Mientras no esté activa,
// la tienda no se ve en el sitio ni recibe pedidos, y el panel es solo un recorrido hasta que se confirme el pago.
export default function VendorActivation() {
  const { vendor } = useOutletContext();
  const [searchParams] = useSearchParams();
  const { data: subscription, isLoading } = useQuery({
    queryKey: ["my-subscription"],
    queryFn: async () => (await api.get("/verification/me/subscription")).data.subscription,
    refetchOnMount: "always",
    // En revisión: se pregunta cada 30 s para que la pantalla cambie sola cuando el equipo apruebe.
    refetchInterval: (q) => (q.state.data?.activation?.status === "IN_REVIEW" ? 30_000 : false),
  });

  if (isLoading) return <PanelSkeleton />;
  const status = subscription?.activation?.status ?? "ACTIVE";
  const pending = subscription?.pendingRenewal;
  const reviewHours = subscription?.activation?.reviewHours ?? 24;
  const expiredAt = subscription?.activation?.expiredAt ?? null;
  const missing = subscription?.activation?.missing ?? [];
  // Datos devueltos por el equipo, o tienda nueva con la configuración a medias: se sigue en la ventana de configuración, que al
  // final trae al plan y al pago (el servidor no acepta el pago antes).
  if (status === "NEEDS_FIXES" || (status === "AWAITING_PAYMENT" && subscription?.activation?.isNew && missing.length > 0)) {
    const plan = searchParams.get("plan");
    return <Navigate to={`/vendedor?configurar=1${plan ? `&plan=${encodeURIComponent(plan)}` : ""}`} replace />;
  }

  if (status === "ACTIVE") {
    return (
      <div className="max-w-[640px]">
        <Steps current="active" />
        <section className="rounded-2xl border border-surface-container-high/70 bg-surface-container-lowest p-6">
          <div className="flex items-center gap-3">
            <CheckCircle2 className="h-6 w-6 text-verified" aria-hidden="true" />
            <h1 className="font-display text-[20px] font-extrabold text-on-surface">Tu tienda está activa</h1>
          </div>
          {vendor?.pendingPlan ? (
            <p className="mt-3 text-[14px] text-on-surface">
              Tu pago fue aprobado. Para activar tu plan <strong>{vendor.pendingPlan.name}</strong>, con su insignia y sus funciones, completa los datos de tu tienda: tu plan empieza a contar cuando los completes, así no pierdes ningún día.{" "}
              <Link to="/vendedor/completar" className="font-semibold text-tertiary-accent hover:underline">
                Completar ahora
              </Link>
            </p>
          ) : subscription?.periodEnd ? (
            <p className="mt-3 flex items-center gap-2 text-[14px] text-on-surface">
              <CalendarCheck className="h-4.5 w-4.5 text-tertiary-accent" aria-hidden="true" />
              <span>
                Plan {subscription.planName} vigente hasta el <strong>{fmtDate(subscription.periodEnd)}</strong>
                {subscription.daysRemaining != null && <span className="text-outline"> ({subscription.daysRemaining} {subscription.daysRemaining === 1 ? "día" : "días"})</span>}
              </span>
            </p>
          ) : (
            <p className="mt-3 text-[13.5px] text-on-surface-variant">Tu plan {subscription?.planName ?? vendor?.planType} está vigente.</p>
          )}
          <Link to="/vendedor" className={`${LINK_PRIMARY} mt-5`}>
            Ir a mi panel
          </Link>
        </section>
      </div>
    );
  }

  if (status === "AWAITING_PROFILE") {
    return (
      <div className="max-w-[640px]">
        <Steps current="active" />
        <section className="rounded-2xl border border-tertiary-accent/30 bg-tertiary-accent/[0.05] p-6" role="status">
          <div className="flex items-center gap-3">
            <ClipboardList className="h-6 w-6 flex-shrink-0 text-tertiary-accent" aria-hidden="true" />
            <h1 className="font-display text-[20px] font-extrabold text-on-surface">Pago aprobado: completa tu tienda</h1>
          </div>
          <p className="mt-3 text-[14px] text-on-surface">
            <strong>Tu tienda todavía no se ve.</strong> Para que salga al público hay que completar todos los datos obligatorios: son los que hacen que tus clientes confíen en ti.
          </p>
          <ul className="mt-4 flex flex-col gap-1.5 text-[13.5px] text-on-surface">
            {missing.map((m) => (
              <li key={m.key} className="flex items-start gap-2">
                <span className="mt-1.5 h-1.5 w-1.5 flex-shrink-0 rounded-full bg-tertiary-accent" aria-hidden="true" />
                {m.label}
              </li>
            ))}
          </ul>
          <p className="mt-4 text-[13.5px] text-on-surface-variant">
            <strong className="text-on-surface">Tu plan empieza a contar cuando completes estos datos</strong>, no antes: no pierdes ningún día de lo que pagaste.
          </p>
          <Link to="/vendedor/completar" className={`${LINK_PRIMARY} mt-5`}>
            Completar mi tienda
          </Link>
        </section>
      </div>
    );
  }

  if (status === "IN_REVIEW") {
    return (
      <div className="max-w-[640px]">
        <Steps current="review" />
        <section className="rounded-2xl border border-tertiary-accent/30 bg-tertiary-accent/[0.05] p-6" role="status">
          <div className="flex items-center gap-3">
            <Clock className="h-6 w-6 flex-shrink-0 animate-pulse text-tertiary-accent" aria-hidden="true" />
            <h1 className="font-display text-[20px] font-extrabold text-on-surface">{subscription?.activation?.isNew ? "Estamos revisando tu pago y tus datos" : "Estamos revisando tu pago"}</h1>
          </div>
          <p className="mt-3 text-[14px] text-on-surface">
            <strong>Tu tienda aún no está activa.</strong> El equipo de soporte y cuentas lo está revisando. Suele tardar minutos y como máximo {reviewHours} horas. Revisa tu correo cada cierto tiempo: ahí te avisamos en cuanto esté aprobado.
          </p>
          <ul className="mt-4 flex flex-col gap-2 text-[13.5px] text-on-surface-variant">
            {pending && (
              <li>
                Pagaste el plan <strong className="text-on-surface">{pending.planName}</strong> por {pending.months} {pending.months === 1 ? "mes" : "meses"}
                {pending.expectedAmount != null && <> ({Number(pending.expectedAmount).toLocaleString("es-CU")} {pending.currency})</>}.
              </li>
            )}
            {pending?.paymentClaimedAt && <li>Enviado el {fmtDateTime(pending.paymentClaimedAt)}</li>}
            <li>
              <strong className="text-on-surface">Tu plan empieza a contar el día que lo aprobemos</strong>, y ahí verás la fecha exacta hasta la que queda vigente.
            </li>
            <li>Mientras tanto puedes conocer tu panel. Cuando la aprobemos se abre completo y publicas tus productos.</li>
          </ul>
          <div className="mt-5 flex flex-col gap-2 sm:flex-row">
            <Link to="/vendedor" className={LINK_PRIMARY}>
              <Store className="h-4 w-4" aria-hidden="true" /> Conocer mi panel
            </Link>
            <Link to="/vendedor/pago-manual" className={LINK_OUTLINE}>
              Ver el detalle de mi pago
            </Link>
          </div>
        </section>
      </div>
    );
  }

  // AWAITING_PAYMENT
  return (
    <div className="max-w-[760px]">
      <Steps current="pay" />
      <div className="mb-1 flex items-center gap-3">
        {expiredAt ? <AlertTriangle className="h-6 w-6 text-error" aria-hidden="true" /> : <Rocket className="h-6 w-6 text-tertiary-accent" aria-hidden="true" />}
        <h1 className="font-display text-[22px] font-extrabold leading-tight tracking-tight text-on-surface sm:text-[26px]">{expiredAt ? "Tu plan venció" : "Activa tu tienda"}</h1>
      </div>
      {expiredAt ? (
        <p className="mb-4 rounded-xl border border-error/30 bg-error/[0.06] p-3.5 text-[13.5px] text-on-surface">
          Tu plan venció el <strong>{fmtDate(expiredAt)}</strong>. Tu tienda está suspendida, ya no se ve y se quitaron la insignia y las funciones del plan. Mientras no pagues no se puede modificar nada. Elige un plan y paga: apenas el equipo apruebe el pago, tu tienda sale otra vez y tus datos siguen como estaban.
        </p>
      ) : (
        <p className="mb-4 text-[13.5px] text-outline">Elige tu plan y cuántos meses quieres pagar. Cuando el equipo apruebe tu pago, tu tienda sale al público.</p>
      )}

      {pending?.rejectReason && (
        <p role="alert" className="mb-4 rounded-xl border border-error/30 bg-error/[0.06] p-3.5 text-[13px] text-on-surface">
          <strong>No pudimos aprobar tu pago:</strong> {pending.rejectReason} Corrígelo y envíalo de nuevo; conservas el plan y los meses que elegiste.
        </p>
      )}

      {pending && !pending.paymentClaimedAt && !pending.rejectReason && (
        <p className="mb-4 rounded-xl border border-surface-container-high bg-surface-container-lowest p-3.5 text-[13px] text-on-surface-variant">
          Tienes un pago a medias: plan <strong className="text-on-surface">{pending.planName}</strong>, {pending.months} {pending.months === 1 ? "mes" : "meses"}.{" "}
          <Link to="/vendedor/pago-manual" className="font-semibold text-tertiary-accent hover:underline">
            Continuar con este pago
          </Link>
        </p>
      )}
      {pending?.rejectReason && (
        <p className="mb-4 text-[13px]">
          <Link to="/vendedor/pago-manual" className="font-semibold text-tertiary-accent hover:underline">
            Corregir y reenviar mi pago
          </Link>
        </p>
      )}

      <PaymentChooser activation initialPlanType={searchParams.get("plan") || undefined} title="Elige tu plan y tus meses" intro="Pagar varios meses juntos tiene descuento. Puedes elegir de 1 a 60 meses." />

      {!expiredAt && (
        <p className="text-[12.5px] text-on-surface-variant">
          Mientras tanto puedes <Link to="/vendedor" className="font-semibold text-tertiary-accent hover:underline">conocer tu panel</Link>. Se abre completo y tu tienda sale al público cuando el equipo confirme tu pago.
        </p>
      )}
    </div>
  );
}
