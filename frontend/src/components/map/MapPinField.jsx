import { Suspense, useState } from "react";
import { LocateFixed, Trash2 } from "lucide-react";
import { lazyRetry } from "../../lib/lazyRetry.js";
import toast from "../../lib/toast.jsx";

const LocationPicker = lazyRetry(() => import("./LocationPicker.jsx"));

// Mapa + botones para fijar el pin del negocio. Lo usan el registro de la tienda y Configuración. `value` = { lat, lng } o null.
export function MapPinField({ value, onChange, disabled = false, logoUrl = null, verified = false }) {
  const [flyTo, setFlyTo] = useState(null);
  const [locating, setLocating] = useState(false);

  const useMyLocation = () => {
    if (!navigator.geolocation) return toast.error("Tu dispositivo no permite saber dónde estás.");
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      (p) => {
        const next = { lat: p.coords.latitude, lng: p.coords.longitude };
        onChange(next);
        setFlyTo({ ...next, t: Date.now() });
        setLocating(false);
      },
      () => {
        setLocating(false);
        toast.error("No pudimos leer tu ubicación. Desliza el mapa hasta tu local para poner el pin a mano.");
      },
      { enableHighAccuracy: true, timeout: 10000 }
    );
  };

  return (
    <div>
      <Suspense fallback={<div className="h-[280px] w-full animate-pulse rounded-2xl bg-surface-container sm:h-[340px]" aria-busy="true" />}>
        <LocationPicker value={value} onChange={onChange} disabled={disabled} flyTo={flyTo} logoUrl={logoUrl} verified={verified} />
      </Suspense>
      <p className="mt-2 text-[12px] text-on-surface-variant" aria-live="polite">
        {value ? "Desliza el mapa hasta que la punta del pin quede justo sobre tu local." : "El pin está fijo en el centro: desliza el mapa hasta tu local, o usa tu ubicación actual."}
      </p>
      <div className="mt-3 flex flex-wrap gap-2">
        <button type="button" onClick={useMyLocation} disabled={disabled || locating} className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-outline-variant px-4 text-[13px] font-semibold text-on-surface hover:border-primary/60 disabled:opacity-50">
          <LocateFixed className="h-4 w-4" aria-hidden="true" /> {locating ? "Buscando…" : "Usar mi ubicación"}
        </button>
        {value && (
          <button type="button" onClick={() => onChange(null)} disabled={disabled} className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-outline-variant px-4 text-[13px] font-semibold text-on-surface-variant hover:border-error/60 disabled:opacity-50">
            <Trash2 className="h-4 w-4" aria-hidden="true" /> Quitar pin
          </button>
        )}
      </div>
    </div>
  );
}

// Aviso que acompaña al pin en todas las pantallas donde se fija o se mueve.
export const MAP_PIN_WARNING = "El mapa se actualiza en tiempo real: si cambias el pin, los clientes que busquen tu local te verán en el lugar nuevo y pueden dejar de encontrarte donde estabas. Ponlo lo más preciso que puedas.";
