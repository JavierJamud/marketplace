import { useEffect, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { PauseCircle, Truck } from "lucide-react";
import { api } from "../../lib/api.js";
import toast from "../../lib/toast.jsx";
import ToggleSwitch from "../admin/ToggleSwitch.jsx";

// Pausar los pedidos con entrega sin tocar la configuración de envíos ni de zonas (vacaciones, sin repartidor, mal tiempo). Aplica al
// instante, sin pasar por "Guardar cambios". Los clientes ven el aviso y el checkout no deja pedir con entrega; recoger en un punto
// de venta sigue disponible y la tienda puede registrar pedidos a mano.
export function DeliveryPauseCard({ vendor, disabled = false }) {
  const queryClient = useQueryClient();
  const paused = !!vendor?.deliveryPausedAt;
  const [note, setNote] = useState(vendor?.deliveryPausedNote ?? "");
  useEffect(() => setNote(vendor?.deliveryPausedNote ?? ""), [vendor?.deliveryPausedNote]);

  const save = useMutation({
    mutationFn: async (body) => (await api.patch("/vendors/me", body)).data,
    onSuccess: (_d, body) => {
      toast.success(body.deliveryPaused === false ? "Volviste a recibir pedidos con entrega." : body.deliveryPaused ? "Pedidos con entrega en pausa." : "Aviso guardado.");
      queryClient.invalidateQueries({ queryKey: ["my-vendor"] });
      queryClient.invalidateQueries({ queryKey: ["my-vendor-settings"] });
    },
    onError: (err) => toast.error(err.response?.data?.error ?? "No se pudo guardar."),
  });

  return (
    <div className="mb-5 rounded-2xl border border-surface-container-high bg-surface-container-lowest p-6 shadow-sm">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="mb-1 flex items-center gap-2 text-[17px] font-bold leading-snug text-on-surface sm:text-title-lg">
            {paused ? <PauseCircle className="h-5 w-5 text-error" aria-hidden="true" /> : <Truck className="h-5 w-5 text-tertiary-accent" aria-hidden="true" />}
            Pausar pedidos con entrega
          </div>
          <p className="text-[12.5px] text-outline">
            {paused
              ? "Tus clientes no pueden pedir con entrega por ahora. Tu configuración de envíos y zonas sigue guardada."
              : "Detén los pedidos con entrega cuando no puedas atenderlos. No se borra nada: lo vuelves a encender cuando quieras."}
          </p>
        </div>
        <ToggleSwitch isActive={paused} label="Pausar pedidos con entrega" disabled={disabled || save.isPending} onToggle={() => save.mutate(paused ? { deliveryPaused: false } : { deliveryPaused: true, deliveryPausedNote: note.trim() || null })} />
      </div>
      {paused && (
        <div className="mt-3 flex flex-wrap items-end gap-2">
          <label className="min-w-0 flex-1 text-[12.5px] font-semibold text-on-surface">
            Mensaje para tus clientes (opcional)
            <input value={note} maxLength={200} onChange={(e) => setNote(e.target.value)} placeholder="Ej.: Volvemos a repartir el lunes." disabled={disabled} className="mt-1 min-h-11 w-full rounded-md border border-outline-variant bg-surface px-3 text-[14px] font-normal text-on-surface" />
          </label>
          <button type="button" disabled={disabled || save.isPending || note.trim() === (vendor?.deliveryPausedNote ?? "")} onClick={() => save.mutate({ deliveryPausedNote: note.trim() || null })} className="min-h-11 rounded-md bg-primary px-4 text-[13px] font-bold text-on-primary disabled:opacity-50">
            Guardar mensaje
          </button>
        </div>
      )}
    </div>
  );
}
