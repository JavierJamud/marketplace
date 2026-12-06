import { useEffect, useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import toast from "../../lib/toast.jsx";
import { RotateCcw, Search } from "lucide-react";
import { api } from "../../lib/api.js";
import PayerAccount from "./PayerAccount.jsx";
import { useAuth } from "../../context/AuthContext.jsx";
import { ConfirmModal } from "../ConfirmModal.jsx";
import { ListSkeleton } from "../ui/Skeleton.jsx";

const fmtDate = (iso) => new Date(iso).toLocaleDateString("es-CU", { day: "numeric", month: "short", year: "numeric" });
const money = (n, c) => `${Number(n).toLocaleString("es-CU", { maximumFractionDigits: 2 })} ${c}`;
const METHOD = { CARD: "Tarjeta (Stripe)", CUP_TRANSFER: "Transferencia CUP", MANUAL: "Registrado a mano" };

// Pagos de suscripción ya aprobados, con todo lo que la tienda indicó al pagar (nombre, cuenta o tarjeta de origen, teléfono,
// comprobante) y las referencias de Stripe cuando fue con tarjeta, y el reembolso según la política de /reembolsos. El monto lo
// propone el sistema y el administrador lo puede bajar; registrar la devolución pide el código de acción y termina el plan donde
// corresponde. El dinero se devuelve por la misma vía del pago (en Stripe, o por transferencia a la cuenta que indicó la tienda).
export function PaymentsRefunds() {
  const { user } = useAuth();
  const canRefund = user?.adminLevel !== "SUPPORT";
  const queryClient = useQueryClient();
  const [q, setQ] = useState("");
  const [search, setSearch] = useState("");
  const [target, setTarget] = useState(null);
  const [amount, setAmount] = useState("");
  const [note, setNote] = useState("");

  useEffect(() => {
    const t = setTimeout(() => setSearch(q.trim()), 350);
    return () => clearTimeout(t);
  }, [q]);

  const { data: payments, isLoading } = useQuery({
    queryKey: ["admin-confirmed-payments", search],
    queryFn: async () => (await api.get("/admin/subscription-payments", { params: { q: search || undefined } })).data.payments,
  });
  const { data: quote, isFetching: quoting } = useQuery({
    queryKey: ["admin-refund-quote", target?.id],
    enabled: !!target,
    queryFn: async () => (await api.get(`/admin/subscription-payments/${target.id}/refund-quote`)).data.quote,
  });
  useEffect(() => {
    if (quote?.refundable) setAmount(String(quote.amount));
  }, [quote]);

  const close = () => {
    setTarget(null);
    setAmount("");
    setNote("");
  };
  const refund = useMutation({
    mutationFn: async () => (await api.post(`/admin/subscription-payments/${target.id}/refund`, { amount: Number(amount), note: note.trim() })).data,
    onSuccess: () => {
      toast.success("Reembolso registrado", "Recuerda hacer la devolución por la misma vía del pago.");
      queryClient.invalidateQueries({ queryKey: ["admin-confirmed-payments"] });
      close();
    },
    onError: (err) => toast.error(err.response?.data?.error ?? "No se pudo registrar el reembolso."),
  });

  return (
    <section className="mt-8" aria-labelledby="pagos-reembolsos">
      <h2 id="pagos-reembolsos" className="mb-1 text-[16px] font-bold text-on-surface">Pagos y reembolsos</h2>
      <p className="mb-3 text-[12.5px] text-on-surface-variant">
        Los últimos pagos aprobados con los datos que dio la tienda al pagar. La política de reembolso está en{" "}
        <a href="/reembolsos" target="_blank" rel="noreferrer" className="font-semibold text-tertiary-accent hover:underline">/reembolsos</a>.
      </p>
      <label className="relative mb-3 block max-w-[360px]">
        <span className="sr-only">Buscar por tienda</span>
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-outline" aria-hidden="true" />
        <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar por nombre de tienda" className="min-h-11 w-full rounded-md border border-outline-variant bg-surface pl-9 pr-3 text-[13.5px] text-on-surface" />
      </label>

      {isLoading ? (
        <ListSkeleton rows={3} />
      ) : !payments?.length ? (
        <p className="rounded-2xl border border-surface-container-high/70 bg-surface-container-lowest p-5 text-[13.5px] text-on-surface-variant">No hay pagos aprobados que coincidan.</p>
      ) : (
        <ul className="flex flex-col gap-3">
          {payments.map((p) => (
            <li key={p.id} className="rounded-2xl border border-surface-container-high/70 bg-surface-container-lowest p-4">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="truncate text-[14.5px] font-bold text-on-surface">{p.vendor.companyName}</p>
                  <p className="text-[12.5px] text-on-surface-variant">
                    {p.planName ?? "Plan"} · {p.months} {p.months === 1 ? "mes" : "meses"} · {p.amount != null ? money(p.amount, p.currency) : "sin monto"} · {METHOD[p.paymentMethod] ?? p.paymentMethod}
                  </p>
                </div>
                {p.refundedAt ? (
                  <span className="rounded-full bg-surface-container px-2.5 py-1 text-[11.5px] font-bold text-on-surface-variant">Reembolsado {money(p.refundAmount, p.currency)}</span>
                ) : (
                  canRefund && p.amount != null && (
                    <button type="button" onClick={() => setTarget(p)} className="inline-flex min-h-11 items-center gap-1.5 rounded-md border border-outline-variant px-3 text-[12.5px] font-bold text-on-surface hover:bg-surface-container">
                      <RotateCcw className="h-4 w-4" aria-hidden="true" /> Reembolso
                    </button>
                  )
                )}
              </div>
              <dl className="mt-2 grid grid-cols-1 gap-x-6 gap-y-0.5 text-[12px] text-on-surface-variant sm:grid-cols-2">
                <div>Aprobado: <span className="text-on-surface">{fmtDate(p.confirmedAt)}</span></div>
                <div>Cubre: <span className="text-on-surface">{p.periodStart ? `${fmtDate(p.periodStart)} a ${fmtDate(p.periodEnd)}` : "aún no empieza"}</span></div>
                {p.payerName && <div>Pagó: <span className="text-on-surface">{p.payerName}</span></div>}
                {p.payerAccountNumber && <div>Cuenta o tarjeta de origen: <span className="text-on-surface"><PayerAccount value={p.payerAccountNumber} masked={p.payerAccountMasked} url={`/admin/subscription-payments/${p.id}/payer-account`} /></span></div>}
                {p.payerPhone && <div>Teléfono: <span className="text-on-surface">{p.payerPhone}</span></div>}
                {p.payerCardLast4 && <div>Tarjeta terminada en: <span className="text-on-surface">{p.payerCardLast4}</span></div>}
                {p.stripePaymentIntentId && <div className="break-all">Stripe (cobro): <span className="text-on-surface">{p.stripePaymentIntentId}</span></div>}
                {p.refundNote && <div className="sm:col-span-2">Nota del reembolso: <span className="text-on-surface">{p.refundNote}</span></div>}
              </dl>
            </li>
          ))}
        </ul>
      )}

      <ConfirmModal
        open={!!target}
        title="Registrar un reembolso"
        message={target ? `${target.vendor.companyName} · ${target.planName ?? "Plan"} · pagó ${money(target.amount, target.currency)}.` : ""}
        confirmLabel={refund.isPending ? "Registrando..." : "Registrar reembolso"}
        danger
        confirmDisabled={!quote?.refundable || !(Number(amount) > 0) || note.trim().length < 3 || refund.isPending}
        onConfirm={() => refund.mutate()}
        onCancel={close}
      >
        <div className="mt-3 text-[13px] text-on-surface-variant">
          {quoting ? (
            <p>Calculando según la política...</p>
          ) : quote?.refundable ? (
            <>
              <p>{quote.reason}</p>
              <label className="mt-3 block text-[12.5px] font-semibold text-on-surface">
                Monto a devolver ({target?.currency})
                <input type="number" min="0" max={quote.paid} step="0.01" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} className="mt-1 min-h-11 w-full rounded-md border border-outline-variant bg-surface px-3 text-[13.5px] text-on-surface" />
              </label>
              <label className="mt-3 block text-[12.5px] font-semibold text-on-surface">
                Referencia de la devolución
                <textarea value={note} onChange={(e) => setNote(e.target.value)} rows={2} maxLength={300} placeholder="Ej: devuelto por transferencia el 12/12, referencia 1234, o reembolso hecho en Stripe." className="mt-1 w-full rounded-md border border-outline-variant bg-surface px-3 py-2 text-[13.5px] text-on-surface" />
              </label>
              <p className="mt-2 text-[12px] text-outline">
                {target?.paymentMethod === "CARD" ? "Hazlo también en Stripe: este registro no mueve dinero." : "Devuélvelo a la cuenta que la tienda indicó al pagar: este registro no mueve dinero."}
              </p>
            </>
          ) : (
            <p role="alert" className="text-error">{quote?.reason ?? "Este pago no se puede reembolsar."}</p>
          )}
        </div>
      </ConfirmModal>
    </section>
  );
}
