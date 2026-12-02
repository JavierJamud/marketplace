import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../../lib/api.js";
import toast from "../../lib/toast.jsx";
import { Button } from "../ui/Button.jsx";

const day = (iso) => new Date(iso).toLocaleString("es-CU", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });

// Pedidos que propusieron los agentes. No son pedidos hasta que la tienda los aprueba; al aprobarlos se crean con las reglas de
// siempre (stock, zona de entrega, formas de pago). Rechazar pide un motivo, que el agente ve.
export function AgentDraftsPanel() {
  const queryClient = useQueryClient();
  const { data } = useQuery({
    queryKey: ["agent-drafts"],
    queryFn: async () => (await api.get("/orders/agent-drafts")).data,
    refetchInterval: 15000,
  });
  const [rejecting, setRejecting] = useState(null);
  const [reason, setReason] = useState("");

  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: ["agent-drafts"] });
    queryClient.invalidateQueries({ queryKey: ["my-orders"] });
  };
  const approve = useMutation({
    mutationFn: async (id) => (await api.post(`/orders/agent-drafts/${id}/approve`)).data,
    onSuccess: (d) => {
      toast.success(`Pedido ${d.order.code} creado.`);
      refresh();
    },
    onError: (err) => {
      toast.error(err.response?.data?.error ?? "No se pudo aprobar el pedido.");
      refresh();
    },
  });
  const reject = useMutation({
    mutationFn: async () => (await api.post(`/orders/agent-drafts/${rejecting}/reject`, { reason: reason.trim() })).data,
    onSuccess: () => {
      toast.success("Rechazaste el pedido. Se lo avisamos al agente.");
      setRejecting(null);
      setReason("");
      refresh();
    },
    onError: (err) => toast.error(err.response?.data?.error ?? "No se pudo rechazar el pedido."),
  });

  const pending = (data?.drafts ?? []).filter((d) => d.status === "PENDING");
  if (!pending.length) return null;

  return (
    <section className="mb-5 rounded-2xl border border-[#f1c46b] bg-[#fff8e8] p-4" aria-label="Pedidos propuestos por agentes">
      <h2 className="mb-0.5 text-[16px] font-bold text-[#4a3000]">
        {pending.length === 1 ? "Un agente propone un pedido" : `${pending.length} pedidos propuestos por agentes`}
      </h2>
      <p className="mb-3 text-[12.5px] text-[#4a3000]">Todavía no son pedidos: no tocan stock ni ventas hasta que los apruebes.</p>
      <div className="flex flex-col gap-3">
        {pending.map((d) => (
          <article key={d.id} className="rounded-xl bg-surface-container-lowest p-3.5">
            <p className="text-[14px] font-bold text-on-surface">
              {d.customerName} <span className="font-normal text-outline">· {d.customerPhone}</span>
            </p>
            <p className="text-[12.5px] text-on-surface-variant">
              Lo propone {d.agentName} ({d.agentCode}) · {day(d.createdAt)}
            </p>
            <ul className="mt-1.5 text-[13px] text-on-surface">
              {d.items.map((i, idx) => (
                <li key={idx}>
                  {i.quantity} × {i.name}
                  {i.size ? ` (talla ${i.size})` : ""}
                </li>
              ))}
            </ul>
            {d.address && <p className="mt-1 text-[12.5px] text-on-surface-variant">Entrega: {d.address}</p>}
            {rejecting === d.id ? (
              <div className="mt-3">
                <label className="block">
                  <span className="mb-1 block text-[12.5px] text-on-surface-variant">Motivo (lo ve el agente)</span>
                  <textarea value={reason} maxLength={300} rows={2} onChange={(e) => setReason(e.target.value)} className="w-full rounded border border-outline-variant bg-surface-container-lowest px-3 py-2 text-[14px] outline-none focus:border-primary-container" />
                </label>
                <div className="mt-2 flex gap-2">
                  <Button size="sm" disabled={reason.trim().length < 3 || reject.isPending} onClick={() => reject.mutate()}>
                    {reject.isPending ? "Enviando..." : "Rechazar pedido"}
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => setRejecting(null)}>
                    Cancelar
                  </Button>
                </div>
              </div>
            ) : (
              <div className="mt-3 flex flex-wrap gap-2">
                <Button size="sm" disabled={approve.isPending} onClick={() => approve.mutate(d.id)}>
                  {approve.isPending && approve.variables === d.id ? "Creando..." : "Aprobar y crear pedido"}
                </Button>
                <Button size="sm" variant="outline" onClick={() => { setRejecting(d.id); setReason(""); }}>
                  Rechazar
                </Button>
              </div>
            )}
          </article>
        ))}
      </div>
    </section>
  );
}
