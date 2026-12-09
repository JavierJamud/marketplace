import { useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus } from "lucide-react";
import toast from "../../lib/toast.jsx";
import { api } from "../../lib/api.js";
import { Button } from "../../components/ui/Button.jsx";
import { Input } from "../../components/ui/Input.jsx";
import { Select } from "../../components/ui/Select.jsx";
import { ListSkeleton } from "../../components/ui/Skeleton.jsx";
import { ManualOrderModal } from "../../components/vendor/ManualOrderModal.jsx";

// Pedidos del agente con cada tienda. Siempre ve los que llegan con su código (código, estado y productos, nunca el total ni el cliente).
// Crear pedidos y aprobar/rechazar los que llegan solo se puede si la tienda se lo permitió; el dueño lo cambia cuando quiera.
const STATUS = { NEW: ["Por aprobar", "bg-[#fff1d6] text-[#4a3000]"], PREPARING: ["En preparación", "bg-surface-container text-on-surface"], READY: ["Enviado", "bg-surface-container text-on-surface"], DELIVERED: ["Entregado", "bg-verified/10 text-verified"], CANCELLED: ["Cancelado", "bg-error/10 text-error"] };
const when = (iso) => new Date(iso).toLocaleDateString("es-CU", { day: "numeric", month: "short" });

export default function AgentOrders() {
  const queryClient = useQueryClient();
  const [params, setParams] = useSearchParams();
  const [creating, setCreating] = useState(false);
  const [rejecting, setRejecting] = useState(null);
  const [reason, setReason] = useState("");
  const mine = useQuery({ queryKey: ["sales-agent-memberships"], queryFn: async () => (await api.get("/sales-agents/me/memberships")).data.memberships });
  const approved = (mine.data ?? []).filter((m) => m.status === "APPROVED");
  const current = approved.find((m) => m.store.slug === params.get("tienda")) ?? approved[0] ?? null;
  const key = ["sales-agent-orders-list", current?.id];
  const orders = useQuery({ queryKey: key, queryFn: async () => (await api.get(`/sales-agents/memberships/${current.id}/orders`)).data, enabled: !!current, refetchInterval: 30_000 });

  const act = useMutation({
    mutationFn: async ({ id, kind, body }) => (await api.post(`/sales-agents/memberships/${current.id}/orders/${id}/${kind}`, body)).data,
    onSuccess: (_r, v) => {
      toast.success(v.kind === "approve" ? "Pedido aprobado. Se descontó de las existencias." : "Pedido rechazado.");
      setRejecting(null);
      setReason("");
      queryClient.invalidateQueries({ queryKey: key });
    },
    onError: (err) => toast.error(err.response?.data?.error ?? "No se pudo guardar."),
  });

  if (mine.isLoading) return <ListSkeleton rows={3} />;
  if (!current) return <p className="max-w-[760px] rounded-xl border border-dashed border-surface-container-high p-6 text-center text-[13.5px] text-on-surface-variant">Cuando una tienda te apruebe, aquí verás los pedidos que lleguen con tu código.</p>;
  const canCreate = orders.data?.canCreate ?? current.permissions?.canCreateOrders;
  const canManage = orders.data?.canManage ?? current.permissions?.canManageOrders;

  return (
    <div className="max-w-[760px] space-y-4">
      <div>
        <h1 className="font-display text-[22px] font-extrabold tracking-tight text-on-surface">Pedidos</h1>
        <p className="mt-0.5 text-[13.5px] text-on-surface-variant">Los pedidos que llegan con tu código. {canCreate ? "La tienda te deja crear pedidos" : "Crear pedidos lo decide cada tienda"}{canManage ? " y aprobar los que llegan." : "."}</p>
      </div>
      <div className="flex flex-wrap items-end gap-3">
        <div className="min-w-[200px] flex-1">
          <Select label="Tienda" value={current.store.slug} onChange={(e) => setParams({ tienda: e.target.value }, { replace: true })}>
            {approved.map((m) => <option key={m.id} value={m.store.slug}>{m.store.name}</option>)}
          </Select>
        </div>
        {canCreate && <Button size="sm" onClick={() => setCreating(true)}><Plus className="h-4 w-4" aria-hidden="true" /> Crear pedido</Button>}
      </div>

      {orders.isLoading ? <ListSkeleton rows={3} /> : (orders.data?.orders ?? []).length === 0 ? (
        <p className="rounded-xl border border-dashed border-surface-container-high p-6 text-center text-[13.5px] text-on-surface-variant">Todavía no hay pedidos con tu código en esta tienda.</p>
      ) : (
        <ul className="space-y-2">
          {orders.data.orders.map((o) => {
            const [label, tone] = STATUS[o.status] ?? STATUS.NEW;
            return (
              <li key={o.id} className="rounded-xl border border-surface-container-high bg-surface-container-lowest p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-[13.5px] font-bold text-on-surface">{o.code} <span className="font-normal text-outline">· {when(o.createdAt)}</span></p>
                  <span className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${tone}`}>{label}</span>
                </div>
                <ul className="mt-1.5 text-[12.5px] text-on-surface-variant">{o.items.map((i, k) => <li key={k}>{i.quantity} × {i.name}</li>)}</ul>
                {canManage && o.status === "NEW" && (
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    <Button size="sm" disabled={act.isPending} onClick={() => act.mutate({ id: o.id, kind: "approve" })}>Aprobar</Button>
                    <Button size="sm" variant="outline" onClick={() => setRejecting(rejecting === o.id ? null : o.id)}>Rechazar</Button>
                  </div>
                )}
                {rejecting === o.id && (
                  <form className="mt-2 space-y-2" onSubmit={(e) => { e.preventDefault(); if (reason.trim().length >= 3) act.mutate({ id: o.id, kind: "reject", body: { reason: reason.trim() } }); }}>
                    <Input label="Motivo" required maxLength={200} value={reason} onChange={(e) => setReason(e.target.value)} />
                    <div className="flex justify-end gap-2">
                      <Button type="button" size="sm" variant="ghost" onClick={() => setRejecting(null)}>Cancelar</Button>
                      <Button type="submit" size="sm" variant="danger" disabled={reason.trim().length < 3 || act.isPending}>Rechazar pedido</Button>
                    </div>
                  </form>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {creating && <ManualOrderModal mode="salesAgent" membershipId={current.id} onClose={() => setCreating(false)} onDone={() => { setCreating(false); queryClient.invalidateQueries({ queryKey: key }); }} />}
    </div>
  );
}
