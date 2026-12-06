import L from "leaflet";
import "leaflet/dist/leaflet.css";

// Mapa base y marcador compartidos por el selector de ubicación y el mapa público.
export const TILE_URL = "https://tile.openstreetmap.org/{z}/{x}/{y}.png";
export const TILE_ATTRIBUTION = '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap</a>';
// Centro de Cuba, para cuando todavía no hay ninguna posición.
export const CUBA_CENTER = [21.6, -79.5];
export const CUBA_ZOOM = 6;

// Marcador: un pin con una tienda de toldo adentro (dibujo propio, sin archivos: los íconos por defecto de Leaflet son imágenes que
// el empaquetador no encuentra). Una tienda verificada lleva un aro dorado alrededor de la tienda.
const NAVY = "#0e1a28";
export function pinIcon({ color = NAVY, verified = false, size = 44 } = {}) {
  const ring = verified ? `<circle cx="24" cy="22" r="14.4" fill="none" stroke="#f59e0b" stroke-width="2.4"/>` : "";
  const svg = `<svg width="${size}" height="${Math.round(size * 1.25)}" viewBox="0 0 48 60" aria-hidden="true" focusable="false">
    <path d="M24 59C24 59 3 37 3 22a21 21 0 1 1 42 0c0 15-21 37-21 37z" fill="${color}" stroke="#fff" stroke-width="1.6"/>
    <circle cx="24" cy="22" r="14" fill="#fff"/>${ring}
    <path d="M16.5 12.5h15l3.5 6.5H13z" fill="${color}"/>
    <path d="M12 19a3 3 0 0 0 6 0a3 3 0 0 0 6 0a3 3 0 0 0 6 0a3 3 0 0 0 6 0z" fill="${color}"/>
    <rect x="15" y="22" width="18" height="9.5" fill="${color}"/>
    <rect x="22" y="24" width="4" height="7.5" fill="#fff"/><rect x="16.5" y="24" width="4" height="4" fill="#fff"/><rect x="27.5" y="24" width="4" height="4" fill="#fff"/>
    <rect x="13" y="32" width="22" height="1.6" fill="${color}"/>
  </svg>`;
  const h = Math.round(size * 1.25);
  return L.divIcon({ className: "baznova-pin", html: svg, iconSize: [size, h], iconAnchor: [size / 2, h - 2], popupAnchor: [0, -h + 8] });
}

export { L };
