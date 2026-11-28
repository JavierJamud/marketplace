import { shareOrigin } from "./seo.js";

// Enlace público de una tienda. `punto`: id de un punto de venta, "todos" (la tienda con todos sus puntos) o nada (cada
// visitante ve el punto que le corresponde por su lugar). Store.jsx lo lee de la dirección y el servidor arma con él la
// vista previa para WhatsApp y Facebook.
export const ALL_POINTS = "todos";

export function storeShareUrl(slug, punto) {
  return `${shareOrigin()}/tienda/${encodeURIComponent(slug)}${punto ? `?punto=${encodeURIComponent(punto)}` : ""}`;
}
