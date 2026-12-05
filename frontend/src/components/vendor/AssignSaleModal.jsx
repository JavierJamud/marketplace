import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../../lib/api.js";
import toast from "../../lib/toast.jsx";
import { formatPrice } from "../../lib/format.js";
import { Button } from "../ui/Button.jsx";
import { Select } from "../ui/Select.jsx";
import { Modal } from "./invoices/Modal.jsx";

const STATUS = { NEW: "Pendiente", PREPARING: "Vendido", READY: "Enviado o recolectado", DELIVERED: "Entregado" };
const when = (iso) => new Date(iso).toLocaleDateString("es-CU", { day: "numeric", month: "short" });

// Asignar una venta (un pedido ya hecho) a un usuario del equipo. El usuario gana su porcentaje cuando el pedido se entrega; si ya
// está entregado, la comisión se acredita en ese momento. `staffList`: usuarios activos; `staffId`: el elegido de antes (opcional).
// `order`: si ya se sabe cuál pedido (desde la lista de Pedidos), no se pide elegirlo.
export function AssignSaleModal({ staffList, staffId = "", order = null, onClose }) {
  const queryClient = useQueryClient();
  const people = staffList.filter((s) => s.isActive && s.agentCode);
  const [who, setWho] = useState(staffId || "");
  const [orderId, setOrderId] = useState(order?.id ?? "");

  const orders = useQuery({
    queryKey: ["assignable-orders"],
    queryFn: async () => (await api.get("/orders/assignable")).data.orders,
    staleTime: 10_000,
    enabled: !order,
  });
  const assign = useMutation({
    mutationFn: async () => (await api.post(`/orders/${orderId}/assign-agent`, { agentId: who })).data,
    onSuccess: (r) => {
      toast.success("Venta asignada.", `${r.agentName} ganará su porcentaje cuando el pedido se entregue.`);
      queryClient.invalidateQueries({ queryKey: ["assignable-orders"] });
      queryClient.invalidateQueries({ queryKey: ["team-funds"] });
      queryClient.invalidateQueries({ queryKey: ["my-orders"] });
      onClose();
    },
    onError: (err) => toast.error(err.response?.data?.error ?? "No se pudo asignar la venta."),
  });
  const person = people.find((p) => p.id === who);

  return (
    <Modal
      title="Asignar una venta"
      onClose={onClose}
      z="z-[60]"
      footer={
        <>
          <Button type="button" variant="outline" onClick={onClose}>Cancelar</Button>
          <Button type="button" disabled={!who || !orderId || assign.isPending} onClick={() => assign.mutate()}>{assign.isPending ? "Asignando..." : "Asignar venta"}</Button>
        </>
      }
    >
      <p className="mb-3 text-[13px] text-on-surface-variant">
        Elige a quién se le atribuye un pedido que ya existe. Gana su porcentaje de lo realmente cobrado cuando el pedido se entrega.
      </p>
      <Select label="Usuario" value={who} onChange={(e) => setWho(e.target.value)}>
        <option value="">Elige un usuario</option>
        {people.map((p) => (
          <option key={p.id} value={p.id}>
            {p.fullName}
            {p.commissionPercent != null ? ` · ${Number(p.commissionPercent)} %` : ""}
          </option>
        ))}
      </Select>
      {person && person.commissionPercent == null && (
        <p className="mt-1.5 rounded-lg bg-[#fff1d6] px-2.5 py-1.5 text-[12px] text-[#4a3000]">Este usuario no tiene porcentaje definido: ganará según la comisión de cada producto. Defínele uno al editarlo.</p>
      )}

      <p className="mb-1.5 mt-4 text-[13px] font-bold text-on-surface">{order ? "Pedido" : "Pedido sin usuario"}</p>
      {order ? (
        <p className="rounded-xl border-2 border-tertiary-accent bg-tertiary-accent/10 px-3 py-2 text-[13.5px] font-bold text-on-surface">
          {order.code}{order.customerName ? ` · ${order.customerName}` : ""}
          {order.agentName && <span className="block text-[12px] font-normal text-on-surface-variant">Hoy está a nombre de {order.agentName}.</span>}
        </p>
      ) : orders.isPending ? (
        <p className="text-[13px] text-on-surface-variant">Buscando pedidos...</p>
      ) : (orders.data ?? []).length === 0 ? (
        <p className="rounded-xl border border-dashed border-outline-variant p-4 text-[13px] text-on-surface-variant">No hay pedidos recientes sin usuario.</p>
      ) : (
        <ul className="flex max-h-72 flex-col gap-1.5 overflow-y-auto" role="radiogroup" aria-label="Pedidos sin usuario">
          {orders.data.map((o) => (
            <li key={o.id}>
              <button
                type="button"
                role="radio"
                aria-checked={orderId === o.id}
                onClick={() => setOrderId(o.id)}
                className={`w-full rounded-xl border-2 px-3 py-2 text-left ${orderId === o.id ? "border-tertiary-accent bg-tertiary-accent/10" : "border-outline-variant hover:bg-surface-container"}`}
              >
                <span className="flex items-baseline justify-between gap-2">
                  <span className="text-[13.5px] font-bold text-on-surface">{o.code} · {o.customerName}</span>
                  <span className="flex-shrink-0 text-[13px] font-extrabold text-on-surface">{formatPrice(o.total, o.currency)}</span>
                </span>
                <span className="block break-words text-[12px] text-on-surface-variant">{o.items}</span>
                <span className="block text-[11.5px] text-outline">{STATUS[o.status] ?? o.status} · {when(o.createdAt)}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </Modal>
  );
}
