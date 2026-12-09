import { useState } from "react";
import { Link } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Store, MessageCircle, Clock, ChevronDown } from "lucide-react";
import toast from "../../lib/toast.jsx";
import { api } from "../../lib/api.js";
import { Button } from "../../components/ui/Button.jsx";
import { Input } from "../../components/ui/Input.jsx";
import { ListSkeleton } from "../../components/ui/Skeleton.jsx";
import { AgentOrderList } from "../../components/AgentOrderList.jsx";

// Ganancias por tienda. No hay un saldo único: cada tienda tiene el suyo, en su moneda y con su método de pago. El agente le pide a
// ESA tienda lo que ha ganado con ella, solo los sábados, completo o en parte. Nunca se muestran el total del pedido ni el cliente.
const KEY = ["sales-agent-earnings"];
const money = (n, c) => `${Number(n).toLocaleString("es-CU", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${c}`;
const when = (iso) => new Date(iso).toLocaleDateString("es-CU", { day: "numeric", month: "short" });
const KIND = { COMMISSION: "Comisión", REVERSAL: "Pedido anulado", PAYOUT: "Pago recibido", ADJUSTMENT: "Ajuste de la tienda" };
const REQ_STATUS = { PENDING: "Esperando pago", PAID: "Pagado", REJECTED: "Rechazado", CANCELLED: "Retirado" };

function logoUrl(path) {
  if (!path) return null;
  return /^https?:\/\//.test(path) ? path : `${api.defaults.baseURL}${path}`;
}

function wa(phone, text) {
  const digits = String(phone ?? "").replace(/\D/g, "");
  return digits.length >= 8 ? `https://wa.me/${digits}?text=${encodeURIComponent(text)}` : null;
}

function Entries({ membershipId }) {
  const { data, isLoading } = useQuery({ queryKey: ["sales-agent-entries", membershipId], queryFn: async () => (await api.get(`/sales-agents/memberships/${membershipId}/entries`)).data.entries });
  if (isLoading) return <p className="mt-2 text-[12.5px] text-outline">Cargando...</p>;
  if (!data?.length) return <p className="mt-2 text-[12.5px] text-outline">Todavía no hay movimientos con esta tienda.</p>;
  return (
    <ul className="mt-2 divide-y divide-surface-container-high rounded-lg border border-surface-container-high">
      {data.map((e) => (
        <li key={e.id} className="flex items-center justify-between gap-3 px-3 py-2 text-[12.5px]">
          <div className="min-w-0">
            <p className="truncate font-semibold text-on-surface">{KIND[e.kind] ?? e.kind}{e.orderCode ? ` · ${e.orderCode}` : ""}</p>
            <p className="text-[11.5px] text-outline">
              {when(e.createdAt)}
              {e.processing ? ` · se libera el ${when(e.availableAt)}` : ""}
              {e.note ? ` · ${e.note}` : ""}
            </p>
          </div>
          <span className={`flex-shrink-0 font-bold tabular-nums ${e.amount < 0 ? "text-error" : "text-verified"}`}>{e.amount > 0 ? "+" : ""}{money(e.amount, e.currency)}</span>
        </li>
      ))}
    </ul>
  );
}

function PayoutForm({ store, balance, onDone }) {
  const [partial, setPartial] = useState(false);
  const [amount, setAmount] = useState("");
  const queryClient = useQueryClient();
  const n = Number(String(amount).replace(",", "."));
  const valid = !partial || (Number.isFinite(n) && n > 0 && n <= balance.available);
  const send = useMutation({
    mutationFn: async () => (await api.post(`/sales-agents/memberships/${store.id}/payout`, { currency: balance.currency, ...(partial ? { amount: n } : {}) })).data,
    onSuccess: () => {
      toast.success("Pedido enviado. La tienda recibe un aviso y te paga con el método acordado.");
      queryClient.invalidateQueries({ queryKey: KEY });
      onDone();
    },
    onError: (err) => toast.error(err.response?.data?.error ?? "No se pudo enviar el pedido."),
  });
  return (
    <form className="mt-2 space-y-2 rounded-lg bg-surface-container p-3" onSubmit={(e) => { e.preventDefault(); if (valid) send.mutate(); }}>
      <div className="flex flex-wrap gap-1.5">
        <button type="button" onClick={() => setPartial(false)} aria-pressed={!partial} className={`min-h-9 rounded-full border px-3 text-[12.5px] font-semibold ${!partial ? "border-primary-container bg-primary-container text-white" : "border-surface-container-high bg-surface-container-lowest text-on-surface-variant"}`}>
          Todo ({money(balance.available, balance.currency)})
        </button>
        <button type="button" onClick={() => setPartial(true)} aria-pressed={partial} className={`min-h-9 rounded-full border px-3 text-[12.5px] font-semibold ${partial ? "border-primary-container bg-primary-container text-white" : "border-surface-container-high bg-surface-container-lowest text-on-surface-variant"}`}>
          Otro monto
        </button>
      </div>
      {partial && (
        <Input label={`Monto en ${balance.currency}`} inputMode="decimal" maxLength={12} value={amount} onChange={(e) => setAmount(e.target.value.replace(/[^0-9.,]/g, ""))} error={amount !== "" && !valid ? `Entre 0 y ${money(balance.available, balance.currency)}.` : undefined} />
      )}
      <div className="flex justify-end gap-2">
        <Button type="button" size="sm" variant="ghost" onClick={onDone}>Cancelar</Button>
        <Button type="submit" size="sm" disabled={!valid || send.isPending || (partial && amount === "")}>{send.isPending ? "Enviando..." : "Pedir pago"}</Button>
      </div>
    </form>
  );
}

function StoreCard({ s, payday }) {
  const queryClient = useQueryClient();
  const [asking, setAsking] = useState(null); // moneda con el formulario abierto
  const [showEntries, setShowEntries] = useState(false);
  const src = logoUrl(s.store.logoUrl);
  const chat = wa(s.contactWhatsapp, `Hola, soy agente de ventas en ${s.store.name}. Quería ponerme de acuerdo contigo sobre mi pago.`);
  const cancel = useMutation({
    mutationFn: async (id) => api.post(`/sales-agents/payouts/${id}/cancel`),
    onSuccess: () => {
      toast.success("Pedido retirado.");
      queryClient.invalidateQueries({ queryKey: KEY });
    },
    onError: (err) => toast.error(err.response?.data?.error ?? "No se pudo retirar."),
  });
  const open = s.requests.filter((r) => r.status === "PENDING");
  const past = s.requests.filter((r) => r.status !== "PENDING").slice(0, 3);

  return (
    <li className="rounded-xl border border-surface-container-high bg-surface-container-lowest p-3.5">
      <div className="flex items-center gap-3">
        {src ? (
          <img src={src} alt="" className="h-10 w-10 flex-shrink-0 rounded-lg border border-surface-container-high object-cover" />
        ) : (
          <div className="flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-lg bg-surface-container text-on-surface-variant"><Store className="h-5 w-5" aria-hidden="true" /></div>
        )}
        <div className="min-w-0 flex-1">
          <p className="line-clamp-2 break-words text-[14.5px] font-bold leading-tight text-on-surface">{s.store.name}</p>
          <p className="mt-0.5 text-[12px] text-outline">{s.orders} {s.orders === 1 ? "pedido" : "pedidos"}{s.inProgress > 0 ? ` (${s.inProgress} en camino)` : ""} · {s.terms.text || "Sin condiciones"}</p>
        </div>
        {chat && (
          <a href={chat} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-9 flex-shrink-0 items-center gap-1.5 rounded border border-outline px-3 text-[12.5px] font-semibold text-on-surface hover:bg-surface-container">
            <MessageCircle className="h-4 w-4" aria-hidden="true" /> Contactar
          </a>
        )}
      </div>

      {s.balances.length === 0 ? (
        <p className="mt-3 rounded-lg bg-surface-container px-3 py-2.5 text-[12.5px] text-on-surface-variant">Todavía no has ganado nada con esta tienda. Cuando un cliente compre con tu código y el pedido se entregue, lo verás aquí.</p>
      ) : (
        <ul className="mt-3 space-y-2">
          {s.balances.map((b) => (
            <li key={b.currency} className="rounded-lg bg-surface-container px-3 py-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="text-[11.5px] font-semibold uppercase tracking-wide text-outline">Disponible</p>
                  <p className="font-display text-[20px] font-extrabold leading-none text-on-surface">{money(b.available, b.currency)}</p>
                </div>
                <Button size="sm" disabled={!payday.open || b.available <= 0 || open.some((r) => r.currency === b.currency)} onClick={() => setAsking(asking === b.currency ? null : b.currency)} title={payday.open ? undefined : `Se pide los sábados. Próximo: ${payday.nextLabel}`}>
                  Pedir pago
                </Button>
              </div>
              <p className="mt-1.5 text-[12px] text-on-surface-variant">
                {b.processing > 0 ? `${money(b.processing, b.currency)} en proceso (se libera el ${when(b.releaseAt)}) · ` : ""}
                {b.reserved > 0 ? `${money(b.reserved, b.currency)} pedidos · ` : ""}
                Ganado en total: {money(b.earned, b.currency)}
              </p>
              {asking === b.currency && <PayoutForm store={s} balance={b} onDone={() => setAsking(null)} />}
            </li>
          ))}
        </ul>
      )}
      {!payday.open && s.balances.some((b) => b.available > 0) && (
        <p className="mt-2 flex items-center gap-1.5 text-[12px] text-on-surface-variant"><Clock className="h-3.5 w-3.5 flex-shrink-0" aria-hidden="true" /> Los pagos se piden los sábados. Próximo: {payday.nextLabel}.</p>
      )}

      {open.map((r) => (
        <div key={r.id} className="mt-2 flex items-center justify-between gap-2 rounded-lg bg-[#fff1d6] px-3 py-2 text-[12.5px] text-[#4a3000]">
          <span>Pediste {money(r.amount, r.currency)}. Esperando que la tienda te pague.</span>
          <Button size="sm" variant="outline" disabled={cancel.isPending} onClick={() => cancel.mutate(r.id)}>Retirar</Button>
        </div>
      ))}
      {past.length > 0 && (
        <ul className="mt-2 space-y-1 text-[12px] text-on-surface-variant">
          {past.map((r) => (
            <li key={r.id}>
              {REQ_STATUS[r.status]} · {money(r.amount, r.currency)} · {when(r.resolvedAt ?? r.createdAt)}{r.status === "REJECTED" && r.note ? ` · “${r.note}”` : ""}
            </li>
          ))}
        </ul>
      )}

      <button type="button" onClick={() => setShowEntries((v) => !v)} aria-expanded={showEntries} className="mt-3 inline-flex min-h-9 items-center gap-1 text-[12.5px] font-semibold text-tertiary-accent hover:underline">
        {showEntries ? "Ocultar pedidos y movimientos" : "Ver pedidos y movimientos"} <ChevronDown className={`h-4 w-4 transition-transform ${showEntries ? "rotate-180" : ""}`} aria-hidden="true" />
      </button>
      {showEntries && (
        <>
          <AgentOrderList url={`/sales-agents/memberships/${s.id}/entries`} queryKey={["sales-agent-orders", s.id]} />
          <Entries membershipId={s.id} />
        </>
      )}
    </li>
  );
}

export default function AgentEarnings() {
  const { data, isLoading, isError } = useQuery({ queryKey: KEY, queryFn: async () => (await api.get("/sales-agents/me/earnings")).data });
  const stores = data?.stores ?? [];
  const payday = data?.payoutDay ?? { open: false, nextLabel: "el próximo sábado" };

  return (
    <div className="max-w-[760px] space-y-4">
      <div>
        <h1 className="font-display text-[22px] font-extrabold tracking-tight text-on-surface">Mis ganancias</h1>
        <p className="mt-0.5 text-[13.5px] text-on-surface-variant">Cada tienda tiene su propio saldo, en su moneda y con su método de pago. Le pides lo tuyo a la tienda que corresponde.</p>
      </div>
      <p role="status" className={`rounded-xl px-3 py-2.5 text-[12.5px] ${payday.open ? "bg-verified/10 text-verified" : "bg-surface-container text-on-surface-variant"}`}>
        {payday.open ? "Hoy es sábado: ya puedes pedir tu pago completo o en parte." : `Los pagos se piden los sábados. El próximo es el ${payday.nextLabel}.`}
      </p>
      {isLoading ? (
        <ListSkeleton rows={3} />
      ) : isError ? (
        <p className="text-[13px] text-error">No se pudo cargar. Recarga la página.</p>
      ) : stores.length === 0 ? (
        <p className="rounded-xl border border-dashed border-surface-container-high p-6 text-center text-[13.5px] text-on-surface-variant">
          Aún no trabajas con ninguna tienda. <Link to="/agente/tiendas" className="font-bold text-tertiary-accent underline">Pide trabajar con una</Link> y aquí verás lo que ganas con cada una.
        </p>
      ) : (
        <ul className="space-y-2.5">{stores.map((s) => <StoreCard key={s.id} s={s} payday={payday} />)}</ul>
      )}
    </div>
  );
}
