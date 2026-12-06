import { useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { LocateFixed, MapPin, Store as StoreIcon } from "lucide-react";
import { api } from "../../lib/api.js";
import { imgUrl } from "../../lib/imgUrl.js";
import { Breadcrumbs } from "../../components/Breadcrumbs.jsx";
import { VerifiedBadge } from "../../components/ui/VerifiedBadge.jsx";
import { L, TILE_URL, TILE_ATTRIBUTION, CUBA_CENTER, CUBA_ZOOM, pinIcon } from "../../components/map/mapPin.js";

// Mapa público: los negocios que fijaron su pin, con filtro por tipo de negocio y "cerca de mí". Los negocios van apareciendo a
// medida que cada tienda pone su ubicación en su panel.
const toRad = (d) => (d * Math.PI) / 180;
function km(a, b) {
  const h = Math.sin(toRad(b.lat - a.lat) / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(toRad(b.lng - a.lng) / 2) ** 2;
  return 6371 * 2 * Math.asin(Math.sqrt(h));
}
const fmtKm = (v) => (v < 1 ? `${Math.max(50, Math.round(v * 10) * 100)} m` : `${v < 10 ? v.toFixed(1) : Math.round(v)} km`);

// Contenido del globo al tocar un pin: se arma con nodos (textContent), nunca con HTML, porque el nombre lo escribe la tienda.
function popupNode(v) {
  const box = document.createElement("div");
  box.style.minWidth = "160px";
  const name = document.createElement("strong");
  name.textContent = v.companyName;
  name.style.display = "block";
  box.appendChild(name);
  const sub = document.createElement("span");
  sub.textContent = [v.businessCategory?.name, v.place].filter(Boolean).join(" · ");
  sub.style.cssText = "display:block;font-size:12px;color:#5b6470;margin:2px 0 8px";
  box.appendChild(sub);
  const link = document.createElement("a");
  link.href = `/tienda/${encodeURIComponent(v.slug)}`;
  link.textContent = "Ver tienda";
  link.style.cssText = "display:inline-block;background:#0e1a28;color:#fff;padding:8px 14px;border-radius:10px;font-weight:700;font-size:12.5px;text-decoration:none";
  box.appendChild(link);
  return box;
}

export default function MapPage() {
  const box = useRef(null);
  const map = useRef(null);
  const layer = useRef(null);
  const me = useRef(null);
  const [category, setCategory] = useState("");
  const [here, setHere] = useState(null);
  const [locating, setLocating] = useState(false);
  const [geoError, setGeoError] = useState("");

  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ["map-vendors"],
    queryFn: async () => (await api.get("/vendors/map")).data,
    staleTime: 60 * 1000,
  });
  const vendors = data?.vendors ?? [];
  const categories = useMemo(() => {
    const seen = new Map();
    for (const v of vendors) if (v.businessCategory && !seen.has(v.businessCategory.id)) seen.set(v.businessCategory.id, v.businessCategory.name);
    return [...seen].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name, "es"));
  }, [vendors]);
  const shown = useMemo(() => (category ? vendors.filter((v) => v.businessCategory?.id === category) : vendors), [vendors, category]);
  const nearby = useMemo(
    () => (here ? shown.map((v) => ({ ...v, distance: km(here, { lat: v.latitude, lng: v.longitude }) })).sort((a, b) => a.distance - b.distance).slice(0, 12) : []),
    [shown, here]
  );

  useEffect(() => {
    const m = L.map(box.current, { center: CUBA_CENTER, zoom: CUBA_ZOOM, scrollWheelZoom: false });
    L.tileLayer(TILE_URL, { attribution: TILE_ATTRIBUTION, maxZoom: 19 }).addTo(m);
    layer.current = L.layerGroup().addTo(m);
    map.current = m;
    // El mapa se recalcula cuando cambia el tamaño de su caja (girar el teléfono, abrir o cerrar la barra del navegador).
    const watch = new ResizeObserver(() => m.invalidateSize());
    watch.observe(box.current);
    return () => {
      watch.disconnect();
      m.remove();
      map.current = null;
    };
  }, []);

  // Pines: se redibujan al cambiar el filtro; al primer dibujado el mapa se ajusta a todos los negocios.
  const fitted = useRef(false);
  useEffect(() => {
    if (!layer.current) return;
    layer.current.clearLayers();
    for (const v of shown) {
      L.marker([v.latitude, v.longitude], { icon: pinIcon({ verified: v.isVerified, logoUrl: v.logoUrl }), title: v.companyName, keyboard: true }).bindPopup(() => popupNode(v)).addTo(layer.current);
    }
    if (shown.length && (!fitted.current || category)) {
      if (!here || category) map.current.fitBounds(L.latLngBounds(shown.map((v) => [v.latitude, v.longitude])), { padding: [40, 40], maxZoom: 15 });
      fitted.current = true;
    }
  }, [shown, category]); // eslint-disable-line react-hooks/exhaustive-deps

  const locate = () => {
    setGeoError("");
    if (!navigator.geolocation) return setGeoError("Tu dispositivo no permite saber dónde estás.");
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      (p) => {
        const at = { lat: p.coords.latitude, lng: p.coords.longitude };
        setHere(at);
        setLocating(false);
        me.current?.remove();
        me.current = L.circleMarker([at.lat, at.lng], { radius: 9, color: "#fff", weight: 3, fillColor: "#2563eb", fillOpacity: 1 }).addTo(map.current);
        map.current.setView([at.lat, at.lng], 13);
      },
      () => {
        setLocating(false);
        setGeoError("No pudimos leer tu ubicación. Revisa el permiso del navegador o mueve el mapa a mano.");
      },
      { enableHighAccuracy: true, timeout: 10000 }
    );
  };

  const chip = (active) => `min-h-11 flex-shrink-0 rounded-full border px-4 text-[13px] font-bold transition-colors ${active ? "border-primary bg-primary text-on-primary" : "border-outline-variant text-on-surface hover:border-primary/60"}`;

  return (
    <div className="container-app py-6">
      <Breadcrumbs className="mb-2" items={[{ label: "Mapa de negocios" }]} />
      <h1 className="font-display text-headline-lg-mobile text-on-surface md:text-headline-lg">Negocios cerca de ti</h1>
      <p className="mt-1.5 max-w-2xl text-label-sm text-outline">Los negocios de Baznova que ya pusieron su ubicación. Toca un pin para ver la tienda.</p>

      <div className="mt-4 flex items-center gap-2 overflow-x-auto pb-1" role="group" aria-label="Tipo de negocio">
        <button type="button" onClick={locate} disabled={locating} className="inline-flex min-h-11 flex-shrink-0 items-center gap-2 rounded-full bg-secondary-container px-4 text-[13px] font-bold text-on-secondary-container disabled:opacity-60">
          <LocateFixed className="h-4 w-4" aria-hidden="true" /> {locating ? "Buscando…" : "Cerca de mí"}
        </button>
        <button type="button" onClick={() => setCategory("")} aria-pressed={!category} className={chip(!category)}>Todos</button>
        {categories.map((c) => (
          <button key={c.id} type="button" onClick={() => setCategory(c.id)} aria-pressed={category === c.id} className={chip(category === c.id)}>{c.name}</button>
        ))}
      </div>
      {geoError && <p role="alert" className="mt-2 text-[12.5px] font-semibold text-error">{geoError}</p>}

      <div className="mt-4 grid gap-5 lg:grid-cols-[minmax(0,1fr)_340px]">
        <div className="relative">
          <div ref={box} className="z-0 h-[55vh] min-h-[320px] w-full overflow-hidden rounded-3xl border border-surface-container-high bg-surface-container lg:h-[620px]" role="application" aria-label="Mapa de negocios" />
          {!isLoading && !isError && vendors.length === 0 && (
            <div className="pointer-events-none absolute inset-0 z-[500] flex items-center justify-center p-6">
              <p className="rounded-2xl bg-surface-container-lowest/95 px-5 py-4 text-center text-[13.5px] font-semibold text-on-surface shadow-lg">Todavía no hay negocios en el mapa. Pronto irán apareciendo.</p>
            </div>
          )}
          {isError && (
            <div className="absolute inset-0 z-[500] flex items-center justify-center p-6">
              <div className="rounded-2xl bg-surface-container-lowest p-5 text-center shadow-lg">
                <p className="text-body-md text-error">No se pudo cargar el mapa.</p>
                <button type="button" onClick={() => refetch()} className="mt-2 min-h-11 px-4 font-bold text-tertiary-accent underline">Reintentar</button>
              </div>
            </div>
          )}
        </div>

        <aside aria-label="Negocios" className="min-w-0">
          <h2 className="mb-2 text-[15px] font-extrabold text-on-surface">{here ? "Los más cercanos a ti" : `${shown.length} ${shown.length === 1 ? "negocio" : "negocios"} en el mapa`}</h2>
          {!here && <p className="mb-3 text-[12.5px] text-on-surface-variant">Toca "Cerca de mí" para ordenarlos por distancia.</p>}
          <ul className="flex max-h-[560px] flex-col gap-2 overflow-y-auto">
            {(here ? nearby : shown.slice(0, 30)).map((v) => (
              <li key={v.id}>
                <Link to={`/tienda/${v.slug}`} className="flex min-h-14 items-center gap-3 rounded-2xl border border-surface-container-high bg-surface-container-lowest p-2.5 hover:border-primary/50">
                  <span className="flex h-11 w-11 flex-shrink-0 items-center justify-center overflow-hidden rounded-xl bg-surface-container">
                    {v.logoUrl ? <img src={imgUrl(v.logoUrl)} alt="" loading="lazy" className="h-full w-full object-cover" /> : <StoreIcon className="h-5 w-5 text-outline" aria-hidden="true" />}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-1.5 text-[13.5px] font-bold text-on-surface">
                      <span className="truncate">{v.companyName}</span>
                      {v.isVerified && <VerifiedBadge size="sm" />}
                    </span>
                    <span className="flex items-center gap-1 truncate text-[12px] text-on-surface-variant">
                      <MapPin className="h-3 w-3 flex-shrink-0" aria-hidden="true" />
                      <span className="truncate">{[v.businessCategory?.name, v.place].filter(Boolean).join(" · ") || "Cuba"}</span>
                    </span>
                  </span>
                  {v.distance != null && <span className="flex-shrink-0 text-[12px] font-bold text-tertiary-accent">{fmtKm(v.distance)}</span>}
                </Link>
              </li>
            ))}
          </ul>
        </aside>
      </div>
    </div>
  );
}
