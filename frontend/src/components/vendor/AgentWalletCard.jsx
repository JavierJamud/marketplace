import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../../lib/api.js";
import toast from "../../lib/toast.jsx";
import { formatPrice } from "../../lib/format.js";
import { Button } from "../ui/Button.jsx";

const KIND = { COMMISSION: "Comisión", FUNDS: "Fondos de la tienda", REVERSAL: "Pedido anulado", PAYOUT: "Pago recibido", ADJUSTMENT: "Ajuste de la tienda", BLOCKED: "Comisión no acreditada" };
const REQ_STATUS = {
  PENDING: { label: "Esperando a la tienda", style: { background: "rgba(255,159,0,0.2)", color: "#7a4a00" } },
  PAID: { label: "Pagado", style: { background: "rgba(12,174,83,0.12)", color: "#087A38" } },
  REJECTED: { label: "Rechazado", style: { background: "rgba(186,26,26,0.1)", color: "#ba1a1a" } },
  CANCELLED: { label: "Retirado", style: { background: "rgba(100,100,100,0.12)", color: "#444" } },
};
const day = (iso) => new Date(iso).toLocaleDateString("es-CU", { day: "2-digit", month: "short" });
const signed = (n, cur) => (n === 0 ? formatPrice(0, cur) : `${n > 0 ? "+" : "−"}${formatPrice(Math.abs(n), cur)}`);

// Historial de movimientos (compartido por el agente y por la tienda): qué ganó, de qué pedido, de qué producto y a qué cliente.
export function WalletHistory({ entries }) {
  if (!entries.length) {
    return <p className="rounded-xl border border-dashed border-outline-variant p-5 text-center text-[13px] text-on-surface-variant">Todavía no hay movimientos.</p>;
  }
  return (
    <ul className="flex flex-col gap-2">
      {entries.map((e) => (
        <li key={e.id} className="rounded-xl border border-surface-container-high bg-surface-container-lowest px-3.5 py-2.5">
          <div className="flex items-start justify-between gap-3">
            <p className="min-w-0 text-[13.5px] font-bold text-on-surface">
              {KIND[e.kind] ?? e.kind} <span className="font-normal text-outline">· {day(e.createdAt)}</span>
            </p>
            <p className={`flex-shrink-0 text-[14px] font-extrabold ${e.amount > 0 ? "text-verified-dark" : e.amount < 0 ? "text-error" : "text-outline"}`}>{signed(e.amount, e.currency)}</p>
          </div>
          {(e.orderCode || e.productName) && (
            <p className="mt-0.5 break-words text-[12.5px] text-on-surface-variant">
              {e.orderCode && <>Pedido {e.orderCode}</>}
              {e.productName && <> · {e.quantity ? `${e.quantity} × ` : ""}{e.productName}</>}
              {e.customerName && <> · Cliente: {e.customerName}</>}
            </p>
          )}
          {e.processing && (
            <p className="mt-1 w-fit rounded-full bg-secondary-container/70 px-2.5 py-0.5 text-[11.5px] font-bold text-on-secondary-container">
              En proceso · se libera el {new Date(e.availableAt).toLocaleDateString("es-CU", { day: "numeric", month: "short" })}
            </p>
          )}
          {e.note && <p className="mt-0.5 text-[12.5px] text-on-surface-variant">{e.note}</p>}
          {(e.kind === "PAYOUT" || e.kind === "ADJUSTMENT" || e.kind === "FUNDS") && <p className="mt-0.5 text-[11.5px] text-outline">Registrado por {e.registeredBy ?? "la tienda"}</p>}
        </li>
      ))}
    </ul>
  );
}

// Solicitudes agrupadas por envío: una sola línea con todos los montos y un único estado.
function groupRequests(requests) {
  const groups = new Map();
  for (const r of requests) {
    const key = r.batchId ?? r.id;
    const g = groups.get(key) ?? { id: r.id, status: r.status, createdAt: r.createdAt, note: r.note, items: [] };
    g.items.push(r);
    groups.set(key, g);
  }
  return [...groups.values()];
}

// Saldos del agente por moneda y el único botón para pedir todo el fondo.
export function AgentBalances() {
  const queryClient = useQueryClient();
  const { data } = useQuery({
    queryKey: ["my-agent-wallet"],
    queryFn: async () => (await api.get("/vendor-staff/me/wallet")).data,
    refetchInterval: 15000,
    refetchOnMount: "always",
  });
  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: ["my-agent-wallet"] });
    queryClient.invalidateQueries({ queryKey: ["my-wallet-summary"] });
  };
  const request = useMutation({
    mutationFn: async () => (await api.post("/vendor-staff/me/wallet/payout", {})).data,
    onSuccess: () => {
      toast.success("Avisamos a la tienda: pediste todo tu fondo.");
      refresh();
    },
    onError: (err) => {
      toast.error(err.response?.data?.error ?? "No se pudo enviar la solicitud.");
      refresh();
    },
  });
  const cancel = useMutation({
    mutationFn: async (id) => (await api.post(`/vendor-staff/me/wallet/payout/${id}/cancel`)).data,
    onSuccess: () => {
      toast.success("Retiraste la solicitud.");
      refresh();
    },
    onError: (err) => {
      toast.error(err.response?.data?.error ?? "No se pudo retirar la solicitud.");
      refresh();
    },
  });

  if (!data) return null;
  const { balances, requests, payoutDay } = data;
  const payoutOpen = payoutDay?.open !== false;
  const canAsk = payoutOpen && balances.some((b) => b.available > 0);
  const groups = groupRequests(requests);

  return (
    <div>
      {balances.length === 0 ? (
        <p className="rounded-xl border border-dashed border-outline-variant p-5 text-[13.5px] text-on-surface-variant">
          Todavía no tienes comisiones. {data.commissionPercent > 0 ? `Ganas el ${data.commissionPercent} % de cada venta hecha con tu código cuando el pedido llega a Entregado.` : "Ganas cuando un pedido atendido por ti llega a Entregado."}
        </p>
      ) : (
        <div className="mb-3 rounded-2xl border border-surface-container-high bg-surface-container-lowest p-4">
          {data.commissionPercent > 0 && <p className="mb-2 text-[12.5px] font-semibold text-on-surface-variant">Ganas el {data.commissionPercent} % de cada venta hecha con tu código.</p>}
          <ul className="mb-3 divide-y divide-surface-container-high">
            {balances.map((b) => (
              <li key={b.currency} className="py-2">
                <div className="flex items-baseline justify-between gap-3">
                  <span className="text-[22px] font-extrabold leading-tight text-on-surface">{formatPrice(b.available, b.currency)}</span>
                  <span className="text-right text-[12px] text-outline">
                    {b.reserved > 0 ? `${formatPrice(b.reserved, b.currency)} ya pedidos` : "disponible"}
                  </span>
                </div>
                {b.processing > 0 && (
                  <p className="mt-1 flex flex-wrap items-center justify-between gap-x-3 gap-y-0.5 rounded-lg bg-secondary-container/60 px-2.5 py-1.5 text-[12.5px] text-on-secondary-container">
                    <span className="font-bold">{formatPrice(b.processing, b.currency)} en proceso</span>
                    <span>se libera el {new Date(b.releaseAt).toLocaleDateString("es-CU", { day: "numeric", month: "short" })}</span>
                  </p>
                )}
              </li>
            ))}
          </ul>
          <Button className="w-full" disabled={!canAsk || request.isPending} onClick={() => request.mutate()}>
            {request.isPending ? "Enviando..." : "Pedir todo mi fondo"}
          </Button>
          <p className="mt-2 text-[12px] text-outline">
            {canAsk
              ? "Pides el total de todas tus monedas de una vez. La tienda te lo paga y lo registra."
              : !payoutOpen
                ? `El fondo se pide los sábados. El próximo: ${payoutDay.nextLabel}. Te avisamos por WhatsApp ese día.`
                : "No tienes saldo libre para pedir ahora."}
          </p>
          {balances.some((b) => b.processing > 0) && (
            <p className="mt-2 text-[12px] text-outline">
              Lo que ganas se ve al instante, pero queda en proceso hasta que pase el plazo de reclamo de la tienda, contado desde que se entrega el pedido. Así, si el cliente devuelve el producto o reclama, no se te quita dinero ya cobrado. Cada comisión se libera sola en su fecha.
            </p>
          )}
        </div>
      )}

      {groups.length > 0 && (
        <div className="mb-4">
          <h3 className="mb-1.5 text-[13.5px] font-bold text-on-surface">Mis solicitudes de pago</h3>
          <ul className="flex flex-col gap-1.5">
            {groups.slice(0, 8).map((g) => (
              <li key={g.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-surface-container/50 px-3 py-2 text-[13px]">
                <span className="text-on-surface">
                  <span className="font-bold">{g.items.map((i) => formatPrice(i.amount, i.currency)).join(" + ")}</span> · {day(g.createdAt)}
                  {g.note && <span className="block text-[12px] text-on-surface-variant">{g.note}</span>}
                </span>
                <span className="flex items-center gap-2">
                  <span className="rounded-full px-2.5 py-0.5 text-[10.5px] font-bold" style={REQ_STATUS[g.status]?.style}>
                    {REQ_STATUS[g.status]?.label ?? g.status}
                  </span>
                  {g.status === "PENDING" && (
                    <button type="button" onClick={() => cancel.mutate(g.id)} disabled={cancel.isPending} className="min-h-11 px-1 text-[12.5px] font-bold text-tertiary-accent disabled:opacity-50">
                      Retirar
                    </button>
                  )}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

// Historial completo de movimientos de la billetera del agente.
export function AgentHistory() {
  const { data } = useQuery({ queryKey: ["my-agent-wallet"], queryFn: async () => (await api.get("/vendor-staff/me/wallet")).data, refetchInterval: 15000 });
  if (!data) return null;
  return <WalletHistory entries={data.entries} />;
}
