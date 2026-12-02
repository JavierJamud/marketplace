import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useSearchParams } from "react-router-dom";
import { Copy, Plus, Share2 } from "lucide-react";
import { api } from "../../lib/api.js";
import toast from "../../lib/toast.jsx";
import { Button } from "../../components/ui/Button.jsx";
import { Tabs } from "../../components/ui/Tabs.jsx";
import { PanelSkeleton } from "../../components/ui/Skeleton.jsx";
import { ManualOrderModal } from "../../components/vendor/ManualOrderModal.jsx";
import { AgentBalances, AgentHistory } from "../../components/vendor/AgentWalletCard.jsx";
import { formatPrice } from "../../lib/format.js";

const ORDER_STATUS = {
  NEW: { label: "Pendiente", style: { background: "rgba(255,159,0,0.16)", color: "#7a4a00" } },
  PREPARING: { label: "En preparación", style: { background: "rgba(51,116,117,0.14)", color: "#25595a" } },
  READY: { label: "Listo", style: { background: "rgba(51,116,117,0.14)", color: "#25595a" } },
  DELIVERED: { label: "Entregado", style: { background: "rgba(12,174,83,0.12)", color: "#087A38" } },
  CANCELLED: { label: "Anulado", style: { background: "rgba(186,26,26,0.1)", color: "#ba1a1a" } },
};
const DRAFT_STATUS = {
  PENDING: { label: "Esperando a la tienda", style: { background: "rgba(255,159,0,0.2)", color: "#7a4a00" } },
  APPROVED: { label: "Aprobado", style: { background: "rgba(12,174,83,0.12)", color: "#087A38" } },
  REJECTED: { label: "Rechazado", style: { background: "rgba(186,26,26,0.1)", color: "#ba1a1a" } },
  CANCELLED: { label: "Retirado", style: { background: "rgba(100,100,100,0.12)", color: "#444" } },
};
const SOURCE_LABEL = { WEB: "Con tu código", MANUAL: "Pedido manual", AGENT: "Pedido tuyo aprobado" };

const day = (iso) => new Date(iso).toLocaleDateString("es-CU", { day: "2-digit", month: "short" });

function Chip({ map, status }) {
  const c = map[status] ?? { label: status, style: {} };
  return (
    <span className="flex-shrink-0 rounded-full px-2.5 py-0.5 text-[10.5px] font-bold" style={c.style}>
      {c.label}
    </span>
  );
}

// Panel del agente: su código, su fondo (billetera), sus pedidos (solo lectura: el estado lo cambia la tienda) y los pedidos que
// propone. Todo está organizado en pestañas; el fondo siempre se ve también en el menú.
export default function AgentPanel() {
  const queryClient = useQueryClient();
  // Los avisos de pedido abren la pestaña de pedidos (?tab=pedidos).
  const [searchParams] = useSearchParams();
  const [tab, setTab] = useState(["fondo", "pedidos", "propuestas"].includes(searchParams.get("tab")) ? searchParams.get("tab") : "fondo");
  const [proposing, setProposing] = useState(false);
  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ["my-agent-panel"],
    queryFn: async () => (await api.get("/vendor-staff/me/agent")).data,
    refetchInterval: 15000,
    refetchOnMount: "always",
  });

  const cancel = useMutation({
    mutationFn: async (id) => (await api.post(`/vendor-staff/me/agent/orders/${id}/cancel`)).data,
    onSuccess: () => {
      toast.success("Retiraste el pedido.");
      queryClient.invalidateQueries({ queryKey: ["my-agent-panel"] });
    },
    onError: (err) => {
      toast.error(err.response?.data?.error ?? "No se pudo retirar el pedido.");
      queryClient.invalidateQueries({ queryKey: ["my-agent-panel"] });
    },
  });

  if (isLoading) return <PanelSkeleton />;
  if (isError || !data) {
    return (
      <div className="py-10 text-center">
        <p className="mb-3 text-[14px] text-on-surface">No pudimos cargar tus datos.</p>
        <Button onClick={() => refetch()}>Reintentar</Button>
      </div>
    );
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(data.agentCode);
      toast.success("Código copiado.");
    } catch {
      toast.error("No se pudo copiar. Mantén pulsado el código para copiarlo.");
    }
  }
  const shareText = `Cuando compres en ${data.vendorName} en Baznova, escribe mi código de agente ${data.agentCode} en el carrito para que quede a mi nombre.`;
  async function share() {
    if (navigator.share) {
      try {
        await navigator.share({ text: shareText });
        return;
      } catch {
        /* el usuario cerró el menú de compartir */
      }
    }
    window.open(`https://wa.me/?text=${encodeURIComponent(shareText)}`, "_blank", "noopener,noreferrer");
  }

  const pendingDrafts = data.drafts.filter((d) => d.status === "PENDING").length;
  const tabs = [
    { id: "fondo", label: "Mi fondo" },
    { id: "pedidos", label: "Mis pedidos", count: data.counts.open },
    { id: "propuestas", label: "Propuestas", count: pendingDrafts },
  ];

  return (
    <div className="mx-auto max-w-2xl">
      <h1 className="mb-1 font-display text-[22px] font-extrabold leading-tight tracking-tight text-on-surface sm:text-[26px]">Mis ventas</h1>
      <p className="mb-4 text-[13.5px] text-outline">Tu código, tu fondo de comisiones y los pedidos hechos con tu código. La tienda controla y registra todo lo que se mueve.</p>

      <section className="mb-4 rounded-2xl border border-surface-container-high bg-surface-container-lowest p-4" aria-label="Tu código de agente">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="text-[12px] font-semibold text-on-surface-variant">Tu código de agente</p>
            <p className="select-all break-all font-display text-[28px] font-extrabold leading-tight tracking-wider text-on-surface">{data.agentCode}</p>
          </div>
          <div className="flex gap-2">
            <Button size="sm" variant="outline" onClick={copy}>
              <Copy className="h-4 w-4" aria-hidden="true" /> Copiar
            </Button>
            <Button size="sm" variant="outline" onClick={share}>
              <Share2 className="h-4 w-4" aria-hidden="true" /> Compartir
            </Button>
          </div>
        </div>
        <p className="mt-1.5 text-[12px] text-on-surface-variant">El cliente lo escribe al comprar en {data.vendorName}. No da descuento: solo dice quién lo atendió.</p>
      </section>

      <Tabs tabs={tabs} value={tab} onChange={setTab} className="mb-4" />

      {tab === "fondo" && (
        <section aria-label="Mi fondo">
          <AgentBalances />
          <h3 className="mb-1.5 text-[13.5px] font-bold text-on-surface">Historial de movimientos</h3>
          <AgentHistory />
        </section>
      )}

      {tab === "pedidos" && (
        <section aria-label="Pedidos hechos con tu código">
          <div className="mb-3 grid grid-cols-3 gap-2.5 text-center">
            {[
              ["En curso", data.counts.open],
              ["Entregados", data.counts.delivered],
              ["Anulados", data.counts.cancelled],
            ].map(([label, n]) => (
              <div key={label} className="rounded-xl border border-surface-container-high bg-surface-container-lowest px-2 py-3">
                <p className="text-[22px] font-extrabold text-on-surface">{n}</p>
                <p className="text-[11.5px] text-outline">{label}</p>
              </div>
            ))}
          </div>
          {data.orders.length === 0 ? (
            <p className="rounded-xl border border-dashed border-outline-variant p-6 text-center text-[13.5px] text-on-surface-variant">Todavía no hay pedidos con tu código. Compártelo con tus clientes.</p>
          ) : (
            <ul className="flex flex-col gap-2">
              {data.orders.map((o) => (
                <li key={o.id} className="rounded-xl border border-surface-container-high bg-surface-container-lowest p-3.5">
                  <div className="flex items-start justify-between gap-2">
                    <p className="min-w-0 text-[14px] font-bold text-on-surface">
                      {o.code} <span className="font-normal text-outline">· {o.customerName} · {day(o.createdAt)}</span>
                    </p>
                    <Chip map={ORDER_STATUS} status={o.status} />
                  </div>
                  <p className="mt-0.5 break-words text-[12.5px] text-on-surface-variant">{o.items}</p>
                  <p className="mt-0.5 text-[12px] text-outline">
                    {SOURCE_LABEL[o.source] ?? ""}
                    {o.currencies.length === 1 ? ` · ${formatPrice(o.total, o.currencies[0])}` : ""}
                  </p>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      {tab === "propuestas" && (
        <section aria-label="Pedidos que propusiste">
          {data.canCreateOrders ? (
            <div className="mb-4">
              <Button onClick={() => setProposing(true)}>
                <Plus className="h-4 w-4" aria-hidden="true" /> Proponer un pedido
              </Button>
              <p className="mt-1.5 text-[12px] text-outline">La tienda lo revisa y, si lo aprueba, se convierte en un pedido.</p>
            </div>
          ) : (
            <p className="mb-4 rounded-xl bg-surface-container px-3.5 py-3 text-[13px] text-on-surface-variant">La tienda no te dio permiso para proponer pedidos. Pídeselo si lo necesitas.</p>
          )}
          {data.drafts.length === 0 ? (
            <p className="rounded-xl border border-dashed border-outline-variant p-6 text-center text-[13.5px] text-on-surface-variant">Todavía no propusiste ningún pedido.</p>
          ) : (
            <ul className="flex flex-col gap-2">
              {data.drafts.map((d) => (
                <li key={d.id} className="rounded-xl border border-surface-container-high bg-surface-container-lowest p-3.5">
                  <div className="flex items-start justify-between gap-2">
                    <p className="min-w-0 text-[14px] font-bold text-on-surface">
                      {d.customerName} <span className="font-normal text-outline">· {day(d.createdAt)}</span>
                    </p>
                    <Chip map={DRAFT_STATUS} status={d.status} />
                  </div>
                  <p className="mt-0.5 text-[12.5px] text-on-surface-variant">{d.summary}</p>
                  {d.status === "REJECTED" && d.rejectReason && <p className="mt-1 text-[12.5px] text-error">Motivo: {d.rejectReason}</p>}
                  {d.status === "APPROVED" && d.orderCode && <p className="mt-1 text-[12.5px] text-on-surface-variant">Pedido {d.orderCode}</p>}
                  {d.status === "PENDING" && (
                    <button type="button" onClick={() => cancel.mutate(d.id)} disabled={cancel.isPending} className="mt-1 min-h-11 text-[13px] font-bold text-tertiary-accent disabled:opacity-50">
                      Retirar este pedido
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      {proposing && (
        <ManualOrderModal
          mode="agent"
          onClose={() => setProposing(false)}
          onDone={() => {
            setProposing(false);
            setTab("propuestas");
            refetch();
          }}
        />
      )}
    </div>
  );
}
