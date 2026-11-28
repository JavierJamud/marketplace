// Lo que un visitante ve en la página de una tienda y sus secciones por punto de venta. Lo usan la tienda pública y la vista
// previa del enlace compartido (seoPages y og), para que las dos digan lo mismo.
import { prisma } from "./prisma.js";
import { pointsOfVendors, presentProducts } from "./salePointPublic.js";

// Productos que un visitante puede ver en la página de la tienda. Bloque 157: hiddenFromStore = "solo por pedido de mesa".
// overQuota = fuera del cupo del plan. Bloque 208: si el menú digital es solo por QR, los productos del menú no salen de
// este endpoint (antes se filtraban después de traer los 200 candidatos, y una tienda con mucho menú se quedaba con
// menos candidatos de los que tocaban). getTableByToken (el QR real) consulta sus productos por su cuenta.
export function storeProductsWhere(vendor, point = null) {
  return {
    ...(point ? (point.isMain ? { soldAtMain: true } : { pointOffers: { some: { pointId: point.id } } }) : {}),
    vendorId: vendor.id,
    isActive: true,
    hiddenFromStore: false,
    overQuota: false,
    ...(vendor.menuPublic ? {} : { availableForTableMenu: false }),
  };
}

// Cada punto visible con cuántos productos tiene. Vacío si la tienda vende desde un solo lugar. `vendor`: id y menuPublic.
export async function storeSections(vendor) {
  const points = (await pointsOfVendors([vendor.id])).get(vendor.id) ?? [];
  if (points.length < 2) return [];
  const counted = await Promise.all(
    points.map((p) => prisma.product.count({ where: storeProductsWhere(vendor, { id: p.pointId, isMain: p.isMain }) })),
  );
  return points.map((p, i) => ({ ...p, productCount: counted[i] })).filter((p) => p.productCount > 0);
}

// El enlace compartido de una tienda con puntos de venta lleva ?punto=<id> o ?punto=todos. Devuelve lo que ese enlace
// muestra, o null si el enlace va sin punto, la tienda no tiene secciones o el punto ya no está a la vista.
export const ALL_POINTS = "todos";
export async function sharedSelection(vendor, requested) {
  if (typeof requested !== "string" || !requested) return null;
  const sections = await storeSections(vendor);
  // Con una sola sección la tienda no muestra el selector (Store.jsx): tampoco hay punto que anunciar.
  if (sections.length < 2) return null;
  if (requested === ALL_POINTS) return { key: ALL_POINTS, point: null, sections };
  const point = sections.find((p) => p.pointId === requested);
  return point ? { key: point.pointId, point, sections } : null;
}

// Lugar de un punto, solo si dice algo más que su nombre.
const wherePoint = (point) => {
  const place = [point.municipalityName, point.provinceName ?? point.countryName].filter((x, i, a) => x && a.indexOf(x) === i).join(", ");
  return place && place !== point.name ? place : "";
};

// El enlace compartido de un producto lleva ?punto=<id>. Devuelve ese punto con el precio, las existencias y el envío del
// producto allí, o null si el enlace va sin punto o ese punto no lo vende. `product`: lo que pide presentProducts.
export async function sharedProductPoint(product, requested) {
  if (typeof requested !== "string" || !requested) return null;
  const [shown] = await presentProducts([product], {}, { pointId: requested });
  const point = shown.salePoints?.find((o) => o.pointId === requested);
  return point ? { ...point, label: `Punto de venta: ${point.name}`, where: wherePoint(point) } : null;
}

const joinNames = (names) => (names.length > 1 ? `${names.slice(0, -1).join(", ")} y ${names[names.length - 1]}` : names[0] ?? "");

// Textos de la vista previa: la etiqueta ("Punto de venta: La Habana") y dónde queda.
export function selectionTexts({ point, sections }) {
  if (!point) return { label: "Todos los puntos de venta", where: joinNames(sections.map((p) => p.name)) };
  return { label: `Punto de venta: ${point.name}`, where: wherePoint(point) };
}
