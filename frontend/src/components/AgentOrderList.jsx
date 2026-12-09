import { useQuery } from "@tanstack/react-query";
import { api } from "../lib/api.js";

// Pedidos hechos con el código de un agente en UNA tienda, con lo que ganó por cada producto y si ya se le pagó. El estado cambia solo:
// cuando la tienda marca un pago, los pedidos más antiguos pasan a "Pagado" sin tocar nada más. No muestra el total del pedido ni al cliente.
const money = (n, c) => `${Number(n).toLocaleString("es-CU", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${c}`;
const when = (iso) => new Date(iso).toLocaleDateString("es-CU", { day: "numeric", month: "short" });
const STATUS = {
  PAID: ["Pagado", "bg-verified/10 text-verified"],
  PARTIAL: ["Pagado en parte", "bg-[#fff1d6] text-[#4a3000]"],
  PENDING: ["Por pagar", "bg-surface-container text-on-surface"],
  PROCESSING: ["En proceso", "bg-surface-container text-on-surface-variant"],
  CANCELLED: ["Anulado", "bg-error/10 text-error"],
  BLOCKED: ["Sin comisión", "bg-surface-container text-outline"],
};

export function AgentOrderList({ url, queryKey }) {
  const { data, isLoading } = useQuery({ queryKey, queryFn: async () => (await api.get(url)).data.orders });
  if (isLoading) return <p className="mt-2 text-[12.5px] text-outline">Cargando...</p>;
  if (!data?.length) return <p className="mt-2 text-[12.5px] text-outline">Todavía no hay pedidos con este código.</p>;
  return (
    <ul className="mt-2 space-y-2">
      {data.map((o) => {
        const [label, tone] = STATUS[o.status] ?? STATUS.PENDING;
        return (
          <li key={`${o.orderCode}-${o.currency}`} className="rounded-lg border border-surface-container-high px-3 py-2 text-[12.5px]">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="font-semibold text-on-surface">{o.orderCode} <span className="font-normal text-outline">· {when(o.createdAt)}</span></p>
              <span className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${tone}`}>{label}</span>
            </div>
            {o.lines.length > 0 && (
              <ul className="mt-1.5 space-y-0.5 text-on-surface-variant">
                {o.lines.map((l, i) => (
                  <li key={i} className="flex justify-between gap-3">
                    <span className="min-w-0 truncate">{l.quantity} × {l.name}</span>
                    {l.amount != null && <span className="flex-shrink-0 tabular-nums">+{money(l.amount, o.currency)}</span>}
                  </li>
                ))}
              </ul>
            )}
            <p className="mt-1.5 flex justify-between font-bold text-on-surface">
              <span>{o.status === "BLOCKED" ? "Compra propia" : "Ganancia del pedido"}</span>
              <span className="tabular-nums">{money(o.amount, o.currency)}</span>
            </p>
            {o.status === "PARTIAL" && <p className="text-[11.5px] text-outline">Te han pagado {money(o.paidAmount, o.currency)} de este pedido.</p>}
            {o.status === "PROCESSING" && o.availableAt && <p className="text-[11.5px] text-outline">Se libera el {when(o.availableAt)}.</p>}
          </li>
        );
      })}
    </ul>
  );
}
