import { useEffect, useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import toast from "../../lib/toast.jsx";
import { Check, Clock, Hand, Receipt, Rocket, Undo2, X } from "lucide-react";
import { api } from "../../lib/api.js";
import PayerAccount from "../../components/admin/PayerAccount.jsx";
import { PrivateDocument } from "../../components/PrivateDocument.jsx";
import { VendorAvatar } from "../../components/ui/VendorAvatar.jsx";
import { ConfirmModal } from "../../components/ConfirmModal.jsx";
import { ActivationReview, ReturnDataModal } from "../../components/admin/ActivationReview.jsx";
import ToggleSwitch from "../../components/admin/ToggleSwitch.jsx";
import { PanelSkeleton } from "../../components/ui/Skeleton.jsx";
import { useAuth } from "../../context/AuthContext.jsx";

const fmtDateTime = (iso) => new Date(iso).toLocaleString("es-CU", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
const fmtDate = (iso) => new Date(iso).toLocaleDateString("es-CU", { day: "numeric", month: "long", year: "numeric" });

// Cuánto lleva esperando: "2 h 10 min" o "35 min". Pasadas las horas prometidas se marca en rojo.
function waited(iso) {
  const min = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 60000));
  return { min, text: min >= 60 ? `${Math.floor(min / 60)} h ${min % 60} min` : `${min} min` };
}

// Cola de primeros pagos de tiendas nuevas (sin plan gratis). Quien la revisa la "toma" para que dos personas no aprueben el
// mismo pago; al aprobar, la tienda se activa y su plan queda vigente desde ese momento hasta una fecha fija.
export default function AdminActivations() {
  const queryClient = useQueryClient();
  const { user } = useAuth();
  // Las reglas (interruptor, horas, días) son del administrador completo; un agente de soporte solo revisa pagos.
  const canConfigure = user?.adminLevel !== "SUPPORT";
  const [returnTarget, setReturnTarget] = useState(null);
  const [rejectTarget, setRejectTarget] = useState(null);
  const [reason, setReason] = useState("");

  const { data, isLoading } = useQuery({
    queryKey: ["admin-pending-renewals"],
    queryFn: async () => (await api.get("/admin/subscription-payments/pending")).data.payments,
    refetchOnMount: "always",
    refetchInterval: 30_000,
  });
  const { data: settings } = useQuery({
    queryKey: ["admin-activation-hours"],
    queryFn: async () => (await api.get("/settings")).data.settings,
  });
  const promiseMin = (settings?.activationReviewHours ?? 24) * 60;
  const [hours, setHours] = useState("");
  useEffect(() => {
    if (settings?.activationReviewHours != null) setHours(String(settings.activationReviewHours));
  }, [settings?.activationReviewHours]);
  const [deleteDays, setDeleteDays] = useState("");
  useEffect(() => {
    if (settings?.unpaidAccountDeleteDays != null) setDeleteDays(String(settings.unpaidAccountDeleteDays));
  }, [settings?.unpaidAccountDeleteDays]);
  // Fecha única para elegir plan y oferta de temporada (días del negocio, "AAAA-MM-DD").
  const [deadline, setDeadline] = useState("");
  const [promo, setPromo] = useState({ name: "", startsAt: "", endsAt: "" });
  useEffect(() => {
    if (!settings) return;
    setDeadline(settings.planChoiceDeadline ?? "");
    setPromo({ name: settings.planPromoName ?? "", startsAt: settings.planPromoStartsAt ?? "", endsAt: settings.planPromoEndsAt ?? "" });
  }, [settings?.planChoiceDeadline, settings?.planPromoName, settings?.planPromoStartsAt, settings?.planPromoEndsAt]);
  const promoChanged = promo.name !== (settings?.planPromoName ?? "") || promo.startsAt !== (settings?.planPromoStartsAt ?? "") || promo.endsAt !== (settings?.planPromoEndsAt ?? "");
  const dateField = "min-h-11 rounded-md border border-outline-variant bg-surface px-3 text-[14px] text-on-surface";
  const saveSettings = useMutation({
    mutationFn: async (patch) => (await api.patch("/admin/settings/cup-payment", patch)).data,
    onSuccess: () => {
      toast.success("Guardado.");
      queryClient.invalidateQueries({ queryKey: ["admin-activation-hours"] });
      queryClient.invalidateQueries({ queryKey: ["site-settings"] });
    },
    onError: (err) => toast.error(err.response?.data?.error ?? "No se pudo guardar."),
  });

  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: ["admin-pending-renewals"] });
    queryClient.invalidateQueries({ queryKey: ["admin-section-counts"] });
  };
  const confirm = useMutation({
    mutationFn: async (id) => (await api.patch(`/admin/subscription-payments/${id}/confirm`, {})).data,
    onSuccess: (d) => {
      if (d.awaitingProfile?.length) toast.info("Pago aprobado, tienda sin activar", `Le falta: ${d.awaitingProfile.join(", ")}. Sale sola cuando lo complete.`);
      else toast.success("Tienda activada", d.periodEnd ? `Vigente hasta el ${fmtDate(d.periodEnd)}.` : undefined);
      if (d.planPending?.length) toast.info("Su plan queda pendiente", `Falta: ${d.planPending.join(", ")}.`);
      refresh();
    },
    onError: (err) => toast.error(err.response?.data?.error ?? "No se pudo aprobar el pago."),
  });
  const take = useMutation({
    mutationFn: async ({ id, release }) => (await api.patch(`/admin/subscription-payments/${id}/take`, { release })).data,
    onSuccess: refresh,
    onError: (err) => toast.error(err.response?.data?.error ?? "No se pudo tomar el caso."),
  });
  const reject = useMutation({
    mutationFn: async ({ id, reason: text }) => (await api.patch(`/admin/subscription-payments/${id}/reject`, { reason: text })).data,
    onSuccess: () => {
      toast.success("Pago devuelto al vendedor con el motivo.");
      setRejectTarget(null);
      setReason("");
      refresh();
    },
    onError: (err) => toast.error(err.response?.data?.error ?? "No se pudo rechazar el pago."),
  });

  const returnData = useMutation({
    mutationFn: async ({ id, ...body }) => (await api.patch(`/admin/subscription-payments/${id}/return-data`, body)).data,
    onSuccess: () => {
      toast.success("Datos devueltos a la tienda. Su pago queda guardado.");
      setReturnTarget(null);
      refresh();
    },
    onError: (err) => toast.error(err.response?.data?.error ?? "No se pudieron devolver los datos."),
  });

  if (isLoading) return <PanelSkeleton />;
  const list = (data ?? []).filter((p) => p.isActivation);

  return (
    <div className="max-w-[820px]">
      <div className="mb-1 flex items-center gap-3">
        <Rocket className="h-6 w-6 text-tertiary-accent" aria-hidden="true" />
        <h1 className="font-display text-[22px] font-extrabold leading-tight text-on-surface sm:text-[26px]">Activaciones</h1>
      </div>
      <p className="mb-5 text-[13.5px] text-outline">Tiendas nuevas que ya configuraron su cuenta y pagaron, de la más antigua a la más reciente. Revisa el pago y los datos: la tienda se activa al aprobar, su plan cuenta desde ese momento y se le avisa por correo y por WhatsApp si lo activó.</p>

      {canConfigure && (
      <section className="mb-5 rounded-2xl border border-surface-container-high/70 bg-surface-container-lowest p-5">
        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="text-[14px] font-bold text-on-surface">Exigir el pago para activar tiendas nuevas</p>
            <p className="text-[12.5px] text-on-surface-variant">Apagado: todo funciona como siempre. Encendido (sin plan gratis): el registro es corto, la tienda configura su cuenta, elige su plan y paga antes de poder publicar, y se activa cuando apruebas el pago y sus datos; los planes vencen sin días de gracia y se suspenden el mismo día; las cuentas sin pago se eliminan solas.</p>
          </div>
          <ToggleSwitch isActive={!!settings?.requirePaymentToActivate} label="Exigir el pago para activar tiendas nuevas" disabled={!settings || saveSettings.isPending} onToggle={() => saveSettings.mutate({ requirePaymentToActivate: !settings.requirePaymentToActivate })} />
        </div>
        <div className="mt-4 flex flex-wrap items-center gap-2 text-[13px] text-on-surface-variant">
          <label htmlFor="review-hours" className="font-semibold text-on-surface">Tiempo de revisión que se promete (horas)</label>
          <input id="review-hours" type="number" min={1} max={168} inputMode="numeric" value={hours} onChange={(e) => setHours(e.target.value)} className="min-h-11 w-20 rounded-md border border-outline-variant bg-surface px-3 text-[14px] text-on-surface" />
          <button type="button" disabled={saveSettings.isPending || !hours || Number(hours) === settings?.activationReviewHours} onClick={() => saveSettings.mutate({ activationReviewHours: Number(hours) })} className="min-h-11 rounded-md bg-primary px-4 text-[13px] font-bold text-on-primary disabled:opacity-50">
            Guardar
          </button>
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-2 text-[13px] text-on-surface-variant">
          <label htmlFor="delete-days" className="font-semibold text-on-surface">Días para pagar antes de que se elimine una cuenta sin pago</label>
          <input id="delete-days" type="number" min={3} max={60} inputMode="numeric" value={deleteDays} onChange={(e) => setDeleteDays(e.target.value)} className="min-h-11 w-20 rounded-md border border-outline-variant bg-surface px-3 text-[14px] text-on-surface" />
          <button type="button" disabled={saveSettings.isPending || !deleteDays || Number(deleteDays) === settings?.unpaidAccountDeleteDays} onClick={() => saveSettings.mutate({ unpaidAccountDeleteDays: Number(deleteDays) })} className="min-h-11 rounded-md bg-primary px-4 text-[13px] font-bold text-on-primary disabled:opacity-50">
            Guardar
          </button>
        </div>
        <div className="mt-4 border-t border-surface-container-high/70 pt-4">
          <p className="text-[14px] font-bold text-on-surface">Fecha para que todas las tiendas elijan un plan</p>
          <p className="mb-2 text-[12.5px] text-on-surface-variant">Es la misma fecha para todas. Las tiendas del plan por defecto y las pruebas gratis reciben el aviso ya, a 15, 7, 3 y 1 día, y un pop-up en su panel. Ese día, sin un pago aprobado, se suspenden. Las que ya tienen un plan de pago siguen igual. Si la quitas, se cancela para todas.</p>
          <div className="flex flex-wrap items-center gap-2 text-[13px] text-on-surface-variant">
            <label htmlFor="plan-deadline" className="font-semibold text-on-surface">Último día para elegir plan</label>
            <input id="plan-deadline" type="date" value={deadline} onChange={(e) => setDeadline(e.target.value)} className={dateField} />
            <button type="button" disabled={saveSettings.isPending || !deadline || deadline === settings?.planChoiceDeadline} onClick={() => saveSettings.mutate({ planChoiceDeadline: deadline })} className="min-h-11 rounded-md bg-primary px-4 text-[13px] font-bold text-on-primary disabled:opacity-50">
              Guardar y avisar
            </button>
            {settings?.planChoiceDeadline && (
              <button type="button" disabled={saveSettings.isPending} onClick={() => saveSettings.mutate({ planChoiceDeadline: null })} className="min-h-11 rounded-md border border-outline-variant px-4 text-[13px] font-semibold text-on-surface-variant disabled:opacity-50">
                Quitar la fecha
              </button>
            )}
          </div>
          {settings?.planChoiceDeadline && <p className="mt-1.5 text-[12.5px] font-semibold text-on-surface">Fecha vigente: hasta el {fmtDate(`${settings.planChoiceDeadline}T12:00:00`)} inclusive.</p>}
        </div>
        <div className="mt-4 border-t border-surface-container-high/70 pt-4">
          <div className="flex items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="text-[14px] font-bold text-on-surface">Oferta de temporada (Navidad)</p>
              <p className="text-[12.5px] text-on-surface-variant">Descuento por pagar 12 meses o más, solo mientras esté encendida y dentro de sus fechas. El porcentaje de cada plan se pone en Suscripciones, al configurar el plan. Aparece en Suscripción de cada tienda y en la página de planes.</p>
            </div>
            <ToggleSwitch isActive={!!settings?.planPromoEnabled} label="Oferta de temporada" disabled={!settings || saveSettings.isPending} onToggle={() => saveSettings.mutate({ planPromoEnabled: !settings.planPromoEnabled })} />
          </div>
          <div className="mt-3 flex flex-wrap items-end gap-3 text-[13px] text-on-surface-variant">
            <label className="flex flex-col gap-1 font-semibold text-on-surface">
              Nombre
              <input type="text" maxLength={60} value={promo.name} onChange={(e) => setPromo({ ...promo, name: e.target.value })} className={`${dateField} w-56`} />
            </label>
            <label className="flex flex-col gap-1 font-semibold text-on-surface">
              Empieza
              <input type="date" value={promo.startsAt} onChange={(e) => setPromo({ ...promo, startsAt: e.target.value })} className={dateField} />
            </label>
            <label className="flex flex-col gap-1 font-semibold text-on-surface">
              Termina
              <input type="date" value={promo.endsAt} onChange={(e) => setPromo({ ...promo, endsAt: e.target.value })} className={dateField} />
            </label>
            <button type="button" disabled={saveSettings.isPending || !promoChanged || promo.name.trim().length < 2} onClick={() => saveSettings.mutate({ planPromoName: promo.name.trim(), planPromoStartsAt: promo.startsAt || null, planPromoEndsAt: promo.endsAt || null })} className="min-h-11 rounded-md bg-primary px-4 text-[13px] font-bold text-on-primary disabled:opacity-50">
              Guardar
            </button>
          </div>
        </div>
      </section>
      )}

      {list.length === 0 ? (
        <p className="rounded-2xl border border-surface-container-high/70 bg-surface-container-lowest p-6 text-[13.5px] text-on-surface-variant">No hay tiendas nuevas esperando revisión.</p>
      ) : (
        <div className="flex flex-col gap-4">
          {list.map((p) => {
            const w = waited(p.review?.reviewAt ?? p.claimedAt);
            const fixing = p.vendor.activationStatus === "NEEDS_FIXES";
            const late = !fixing && w.min >= promiseMin;
            return (
              <article key={p.id} className="rounded-2xl border border-surface-container-high/70 bg-surface-container-lowest p-5 shadow-[0_1px_2px_rgba(15,23,42,0.04),0_12px_28px_-10px_rgba(15,23,42,0.12)]">
                <div className="mb-3 flex items-start gap-3">
                  <VendorAvatar vendor={p.vendor} />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[15px] font-bold text-on-surface">{p.vendor.companyName}</p>
                    <p className="truncate text-[11.5px] text-outline/80">{p.vendor.email ?? "sin correo"} · {p.vendor.whatsapp ?? "sin WhatsApp"}</p>
                  </div>
                  {fixing ? (
                    <span className="flex-shrink-0 rounded-full bg-secondary-container/25 px-2.5 py-1 text-[11.5px] font-bold text-on-surface">Corrigiendo datos</span>
                  ) : (
                  <span className={`inline-flex flex-shrink-0 items-center gap-1 rounded-full px-2.5 py-1 text-[11.5px] font-bold ${late ? "bg-error/10 text-error" : "bg-surface-container text-on-surface-variant"}`}>
                    <Clock className="h-3.5 w-3.5" aria-hidden="true" /> {w.text}
                  </span>
                  )}
                </div>

                <div className="mb-3 rounded-md bg-surface-container px-3.5 py-3 text-[12.5px] text-on-surface-variant">
                  <p>
                    <strong className="text-on-surface">{p.planName ?? "Plan"}</strong> · {p.months} {p.months === 1 ? "mes" : "meses"} · {p.paymentMethod === "CARD" ? "Tarjeta" : "Transferencia CUP"}
                    {p.discountPercent ? ` · ${p.discountPercent}% de descuento` : ""}
                  </p>
                  <p className="mt-1">Declaró {p.amount != null ? `${Number(p.amount).toLocaleString("es-CU")} ${p.currency}` : "—"} · Pagó: {p.payerName ?? "—"}</p>
                  {p.paymentMethod === "CUP_TRANSFER" && <p className="mt-1">Cuenta: <PayerAccount value={p.payerAccountNumber} masked={p.payerAccountMasked} url={`/admin/subscription-payments/${p.id}/payer-account`} /> · Teléfono: {p.payerPhone ?? "—"}</p>}
                  {p.paymentMethod === "CARD" && p.stripePaidAt && <p className="mt-1">Stripe confirmó el cobro el {fmtDateTime(p.stripePaidAt)}.</p>}
                  <p className="mt-1">Enviado el {fmtDateTime(p.claimedAt)}</p>
                </div>

                {p.proofUrl && (
                  <div className="mb-3.5 max-w-[220px]">
                    <PrivateDocument vendorId={p.vendorId} type="proof" label="Comprobante" Icon={Receipt} available endpoint={`/verification/subscription-payment/${p.id}/file`} />
                  </div>
                )}

                {p.review && <ActivationReview vendorId={p.vendorId} vendor={p.vendor} review={p.review} />}
                {fixing && p.review?.fixReason && <p className="mb-3 text-[12.5px] text-on-surface-variant">Le pediste corregir: {p.review.fixReason}</p>}

                <div className="flex flex-wrap items-center gap-2">
                  {p.takenById ? (
                    <button type="button" onClick={() => take.mutate({ id: p.id, release: true })} className="inline-flex min-h-11 items-center gap-1.5 rounded-md border border-outline-variant px-3 text-[12.5px] font-semibold text-on-surface-variant hover:bg-surface-container">
                      <Hand className="h-4 w-4" aria-hidden="true" /> Lo tiene {p.takenByName ?? "alguien"} · soltar
                    </button>
                  ) : (
                    <button type="button" onClick={() => take.mutate({ id: p.id, release: false })} className="inline-flex min-h-11 items-center gap-1.5 rounded-md border border-outline-variant px-3 text-[12.5px] font-semibold text-on-surface hover:bg-surface-container">
                      <Hand className="h-4 w-4" aria-hidden="true" /> Tomar este caso
                    </button>
                  )}
                  <button type="button" onClick={() => confirm.mutate(p.id)} disabled={confirm.isPending} className="inline-flex min-h-11 items-center gap-1.5 rounded-md bg-verified px-4 text-[13px] font-bold text-white disabled:opacity-50">
                    <Check className="h-4 w-4" strokeWidth={3} aria-hidden="true" /> Aprobar y activar
                  </button>
                  {p.review && (
                    <button type="button" onClick={() => setReturnTarget(p)} className="inline-flex min-h-11 items-center gap-1.5 rounded-md border border-outline-variant px-3 text-[13px] font-bold text-on-surface hover:bg-surface-container">
                      <Undo2 className="h-4 w-4" aria-hidden="true" /> Devolver datos
                    </button>
                  )}
                  <button type="button" onClick={() => setRejectTarget(p)} className="inline-flex min-h-11 items-center gap-1.5 rounded-md border border-error/40 px-3 text-[13px] font-bold text-error hover:bg-error/5">
                    <X className="h-4 w-4" aria-hidden="true" /> Rechazar pago
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {returnTarget && <ReturnDataModal payment={returnTarget} pending={returnData.isPending} onSubmit={returnData.mutate} onCancel={() => setReturnTarget(null)} />}

      <ConfirmModal
        open={!!rejectTarget}
        title="Rechazar el pago"
        message={`${rejectTarget?.vendor?.companyName ?? "La tienda"} verá este motivo y podrá corregir y reenviar el pago sin perder su plan.`}
        confirmLabel="Rechazar y avisar"
        danger
        confirmDisabled={reason.trim().length < 5 || reject.isPending}
        onConfirm={() => reject.mutate({ id: rejectTarget.id, reason: reason.trim() })}
        onCancel={() => {
          setRejectTarget(null);
          setReason("");
        }}
      >
        <textarea
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          rows={3}
          maxLength={300}
          placeholder="Ej: el monto transferido no coincide, o la captura no se ve."
          className="mt-3 w-full rounded-md border border-outline-variant bg-surface px-3 py-2 text-[13.5px] text-on-surface"
          aria-label="Motivo del rechazo"
        />
      </ConfirmModal>
    </div>
  );
}
