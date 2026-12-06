import { useEffect, useRef } from "react";
import { L, TILE_URL, TILE_ATTRIBUTION, CUBA_CENTER, CUBA_ZOOM, pinIcon } from "./mapPin.js";

// Mapa para fijar la posición exacta del negocio: se toca el mapa o se arrastra el pin. `value` = { lat, lng } o null.
export default function LocationPicker({ value, onChange, disabled = false, flyTo = null }) {
  const box = useRef(null);
  const map = useRef(null);
  const marker = useRef(null);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const disabledRef = useRef(disabled);
  disabledRef.current = disabled;

  useEffect(() => {
    const m = L.map(box.current, { center: value ? [value.lat, value.lng] : CUBA_CENTER, zoom: value ? 16 : CUBA_ZOOM, scrollWheelZoom: false });
    L.tileLayer(TILE_URL, { attribution: TILE_ATTRIBUTION, maxZoom: 19 }).addTo(m);
    m.on("click", (e) => {
      if (!disabledRef.current) onChangeRef.current({ lat: e.latlng.lat, lng: e.latlng.lng });
    });
    map.current = m;
    const watch = new ResizeObserver(() => m.invalidateSize());
    watch.observe(box.current);
    return () => {
      watch.disconnect();
      m.remove();
      map.current = null;
      marker.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const m = map.current;
    if (!m) return;
    if (!value) {
      marker.current?.remove();
      marker.current = null;
      return;
    }
    const at = [value.lat, value.lng];
    if (!marker.current) {
      marker.current = L.marker(at, { icon: pinIcon(), draggable: !disabled, keyboard: true, title: "Tu negocio" }).addTo(m);
      marker.current.on("dragend", () => {
        const p = marker.current.getLatLng();
        onChangeRef.current({ lat: p.lat, lng: p.lng });
      });
    } else marker.current.setLatLng(at);
    if (marker.current.dragging) (disabled ? marker.current.dragging.disable() : marker.current.dragging.enable());
  }, [value?.lat, value?.lng, disabled]);

  // Salto a una posición pedida desde fuera ("Usar mi ubicación").
  useEffect(() => {
    if (flyTo && map.current) map.current.setView([flyTo.lat, flyTo.lng], 17);
  }, [flyTo]);

  return <div ref={box} className="z-0 h-[280px] w-full overflow-hidden rounded-2xl border border-surface-container-high bg-surface-container sm:h-[340px]" role="application" aria-label="Mapa para fijar la ubicación del negocio" />;
}
