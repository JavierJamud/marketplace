import { useEffect, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, MapPin } from "lucide-react";
import { api } from "../../lib/api.js";
import toast from "../../lib/toast.jsx";
import { ConfirmModal } from "../ConfirmModal.jsx";
import { MapPinField, MAP_PIN_WARNING } from "../map/MapPinField.jsx";

// "Ubicación en el mapa" de la tienda: el dueño fija o mueve el pin exacto. Con pin y al menos un producto a la vista, la tienda sale
// en el mapa público. Mover un pin que ya estaba puesto pide confirmación: el mapa cambia en tiempo real. Se guarda aparte del
// resto de la configuración (no depende de los datos que se bloquean al verificar).
export function MapPinCard({ vendor, disabled = false }) {
  const queryClient = useQueryClient();
  const saved = vendor?.latitude != null && vendor?.longitude != null ? { lat: vendor.latitude, lng: vendor.longitude } : null;
  const [pos, setPos] = useState(saved);
  const [confirming, setConfirming] = useState(false);
  useEffect(() => setPos(saved), [vendor?.latitude, vendor?.longitude]); // eslint-disable-line react-hooks/exhaustive-deps
  const changed = (pos?.lat ?? null) !== (saved?.lat ?? null) || (pos?.lng ?? null) !== (saved?.lng ?? null);

  const save = useMutation({
    mutationFn: async () => (await api.patch("/vendors/me", { latitude: pos ? Number(pos.lat.toFixed(6)) : null, longitude: pos ? Number(pos.lng.toFixed(6)) : null })).data,
    onSuccess: () => {
      toast.success(pos ? "Ubicación guardada. Ya se ve en el mapa." : "Ubicación quitada del mapa.");
      setConfirming(false);
      queryClient.invalidateQueries({ queryKey: ["my-vendor"] });
      queryClient.invalidateQueries({ queryKey: ["my-vendor-settings"] });
      queryClient.invalidateQueries({ queryKey: ["map-vendors"] });
    },
    onError: (err) => {
      setConfirming(false);
      toast.error(err.response?.data?.error ?? "No se pudo guardar la ubicación.");
    },
  });

  // Poner el primer pin se guarda directo; mover o quitar uno que ya estaba pide confirmación.
  const onSave = () => (saved ? setConfirming(true) : save.mutate());

  return (
    <div className="mb-5 rounded-2xl border border-surface-container-high bg-surface-container-lowest p-6 shadow-sm">
      <div className="mb-1 flex items-center gap-2 text-[17px] font-bold leading-snug text-on-surface sm:text-title-lg">
        <MapPin className="h-5 w-5 text-tertiary-accent" aria-hidden="true" /> Ubicación en el mapa
      </div>
      <p className="mb-3 text-[12.5px] text-outline">
        Fija el pin donde está tu negocio. Con el pin puesto, tu tienda sale en el mapa público de Baznova y los clientes cercanos te encuentran.
      </p>
      <p className="mb-4 flex items-start gap-2 rounded-xl bg-secondary-container/20 px-3 py-2.5 text-[12.5px] text-on-surface">
        <AlertTriangle className="mt-0.5 h-4 w-4 flex-shrink-0 text-secondary" aria-hidden="true" />
        {MAP_PIN_WARNING}
      </p>
      <MapPinField value={pos} onChange={setPos} disabled={disabled} logoUrl={vendor?.logoUrl} verified={vendor?.verificationStatus === "VERIFIED"} />
      <button type="button" onClick={onSave} disabled={disabled || !changed || save.isPending} className="mt-3 inline-flex min-h-11 items-center rounded-xl bg-primary px-5 text-[13px] font-bold text-on-primary disabled:opacity-50">
        {save.isPending ? "Guardando…" : "Guardar ubicación"}
      </button>
      <ConfirmModal
        open={confirming}
        title={pos ? "¿Mover tu ubicación en el mapa?" : "¿Quitar tu tienda del mapa?"}
        message={pos ? "El cambio se ve al instante en el mapa público. Los clientes que busquen tu local te encontrarán en el lugar nuevo. ¿Está bien puesto el pin?" : "Tu tienda dejará de aparecer en el mapa público, y los clientes cercanos ya no te encontrarán ahí."}
        confirmLabel={pos ? "Sí, moverla" : "Sí, quitarla"}
        cancelLabel="Revisar"
        onConfirm={() => save.mutate()}
        onCancel={() => setConfirming(false)}
      />
    </div>
  );
}
