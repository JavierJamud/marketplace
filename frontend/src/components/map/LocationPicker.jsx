import { useEffect, useRef } from "react";
import { L, TILE_URL, TILE_ATTRIBUTION, CUBA_CENTER, CUBA_ZOOM, pinSvg } from "./mapPin.js";

// Mapa para fijar la posición exacta del negocio. El pin queda FIJO en el centro de la pantalla y se desliza el mapa por debajo: lo
// que queda bajo la punta del pin es la ubicación. `value` = { lat, lng } o null (sin pin todavía: el pin no se guarda hasta que la
// persona mueve el mapa). `logoUrl`: el logo del negocio va dentro del pin.
export default function LocationPicker({ value, onChange, disabled = false, flyTo = null, logoUrl = null, verified = false }) {
  const box = useRef(null);
  const map = useRef(null);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;

  useEffect(() => {
    const m = L.map(box.current, { center: value ? [value.lat, value.lng] : CUBA_CENTER, zoom: value ? 17 : CUBA_ZOOM, scrollWheelZoom: "center", doubleClickZoom: "center", touchZoom: "center", dragging: !disabled });
    L.tileLayer(TILE_URL, { attribution: TILE_ATTRIBUTION, maxZoom: 19 }).addTo(m);
    // Solo cuando la persona arrastra: mover el mapa por código (ir a "mi ubicación") no cuenta como cambio por sí solo.
    m.on("dragend", () => {
      const c = m.getCenter();
      onChangeRef.current({ lat: c.lat, lng: c.lng });
    });
    map.current = m;
    const watch = new ResizeObserver(() => m.invalidateSize());
    watch.observe(box.current);
    return () => {
      watch.disconnect();
      m.remove();
      map.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!map.current) return;
    if (disabled) map.current.dragging.disable();
    else map.current.dragging.enable();
  }, [disabled]);

  // Salto a una posición pedida desde fuera ("Usar mi ubicación"): el mapa se centra ahí y el pin queda sobre ese punto.
  useEffect(() => {
    if (flyTo && map.current) map.current.setView([flyTo.lat, flyTo.lng], 18);
  }, [flyTo]);

  // Si el valor cambia desde fuera (guardar, quitar), el mapa lo sigue solo cuando se aleja del centro actual.
  useEffect(() => {
    const m = map.current;
    if (!m || !value) return;
    const c = m.getCenter();
    if (Math.abs(c.lat - value.lat) > 1e-6 || Math.abs(c.lng - value.lng) > 1e-6) m.setView([value.lat, value.lng], Math.max(m.getZoom(), 16), { animate: false });
  }, [value?.lat, value?.lng]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="relative">
      <div ref={box} className="z-0 h-[320px] w-full touch-pan-y overflow-hidden rounded-2xl border border-surface-container-high bg-surface-container sm:h-[380px]" role="application" aria-label="Mapa para fijar la ubicación del negocio. Desliza el mapa hasta que el pin quede sobre tu local." />
      {/* Pin fijo: su punta cae justo en el centro del mapa. No recibe toques, así el mapa se arrastra desde cualquier parte. */}
      <div className="pointer-events-none absolute left-1/2 top-1/2 z-[450] -translate-x-1/2" style={{ marginTop: "-66px" }} aria-hidden="true">
        <span className="block drop-shadow-[0_6px_6px_rgba(0,0,0,0.3)]" dangerouslySetInnerHTML={{ __html: pinSvg({ logoUrl, verified, size: 54 }) }} />
      </div>
      <span className="pointer-events-none absolute left-1/2 top-1/2 z-[440] block h-1.5 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full bg-black/35 blur-[1px]" aria-hidden="true" />
    </div>
  );
}
