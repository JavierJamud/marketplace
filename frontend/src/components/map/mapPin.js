import L from "leaflet";
import "leaflet/dist/leaflet.css";
import { imgUrl } from "../../lib/imgUrl.js";

// Mapa base y marcador compartidos por el selector de ubicación y el mapa público.
export const TILE_URL = "https://tile.openstreetmap.org/{z}/{x}/{y}.png";
export const TILE_ATTRIBUTION = '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap</a>';
// Centro de Cuba, para cuando todavía no hay ninguna posición.
export const CUBA_CENTER = [21.6, -79.5];
export const CUBA_ZOOM = 6;

const NAVY = "#0e1a28";
const uid = (() => {
  let n = 0;
  return () => `pin${++n}`;
})();

// Dibujo del pin (SVG en texto): una gota con el logo del negocio adentro; sin logo, una tienda de toldo. Una tienda verificada
// lleva un aro dorado. El logo viene de la base: solo se acepta una ruta http(s) o de la propia API y se escapa antes de usarlo.
export function pinSvg({ logoUrl = null, verified = false, size = 54, color = NAVY } = {}) {
  const id = uid();
  const src = logoUrl ? imgUrl(logoUrl) : null;
  const safe = src && /^https?:\/\//.test(src) ? encodeURI(src).replace(/"/g, "%22").replace(/'/g, "%27") : null;
  const ring = verified ? `<circle cx="24" cy="22" r="14.6" fill="none" stroke="#f59e0b" stroke-width="2.6"/>` : "";
  const inside = safe
    ? `<clipPath id="${id}"><circle cx="24" cy="22" r="13.6"/></clipPath><image href="${safe}" x="10" y="8" width="28" height="28" preserveAspectRatio="xMidYMid slice" clip-path="url(#${id})"/>`
    : `<path d="M16.5 12.5h15l3.5 6.5H13z" fill="${color}"/>
       <path d="M12 19a3 3 0 0 0 6 0a3 3 0 0 0 6 0a3 3 0 0 0 6 0a3 3 0 0 0 6 0z" fill="${color}"/>
       <rect x="15" y="22" width="18" height="9.5" fill="${color}"/>
       <rect x="22" y="24" width="4" height="7.5" fill="#fff"/><rect x="16.5" y="24" width="4" height="4" fill="#fff"/><rect x="27.5" y="24" width="4" height="4" fill="#fff"/>
       <rect x="13" y="32" width="22" height="1.6" fill="${color}"/>`;
  return `<svg width="${size}" height="${Math.round(size * 1.25)}" viewBox="0 0 48 60" aria-hidden="true" focusable="false">
    <path d="M24 59C24 59 3 37 3 22a21 21 0 1 1 42 0c0 15-21 37-21 37z" fill="${color}" stroke="#fff" stroke-width="1.6"/>
    <circle cx="24" cy="22" r="14" fill="#fff"/>${ring}${inside}
  </svg>`;
}

export function pinIcon({ logoUrl = null, verified = false, size = 54, color = NAVY } = {}) {
  const h = Math.round(size * 1.25);
  return L.divIcon({ className: "baznova-pin", html: pinSvg({ logoUrl, verified, size, color }), iconSize: [size, h], iconAnchor: [size / 2, h - 2], popupAnchor: [0, -h + 8] });
}

export { L };
