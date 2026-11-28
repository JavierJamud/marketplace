// Puntos de venta (Bloque 162): ayudas compartidas por Configuración y Productos del panel de la tienda.

export const SALE_POINTS_KEY = ["sale-points"];

// ¿Se vende "disponible siempre" en algún punto? Si no, la suma de existencias de todos.
export function productStockSummary(p) {
  const offers = p.pointOffers ?? [];
  const atMain = p.soldAtMain !== false;
  const unlimited = (atMain && p.unlimitedStock) || offers.some((o) => o.unlimitedStock);
  const units = (atMain ? Number(p.stock) || 0 : 0) + offers.reduce((sum, o) => sum + (Number(o.stock) || 0), 0);
  const places = (atMain ? 1 : 0) + offers.length;
  return { unlimited, units, places };
}

// Los sitios donde se vende un producto, con sus existencias (los puntos apagados o en pausa no cuentan).
export function productPlaces(p, mainName = null) {
  const places = p.soldAtMain === false ? [] : [{ name: mainName, stock: Number(p.stock) || 0, unlimited: !!p.unlimitedStock }];
  for (const o of p.pointOffers ?? []) {
    if (o.point && (!o.point.isActive || o.point.pausedByPlan)) continue;
    places.push({ name: o.point?.name ?? null, stock: Number(o.stock) || 0, unlimited: !!o.unlimitedStock });
  }
  return places;
}

// "Agotado en La Habana. Quedan 2 en Santiago", o null si no hay nada que avisar o la tienda no tiene puntos.
export function lowPlacesText(p, mainName, threshold) {
  if (!p.pointOffers?.length && p.soldAtMain !== false) return null;
  const low = productPlaces(p, mainName).filter((x) => x.name && !x.unlimited && x.stock <= threshold);
  return low.length ? low.map((x) => (x.stock <= 0 ? `Agotado en ${x.name}` : `${x.stock} en ${x.name}`)).join(" · ") : null;
}

const num = (v) => (v === "" || v === null || v === undefined ? null : Number(v));

// Estado del formulario para los puntos que no son el principal, a partir de lo guardado.
export function pointDraftFrom(offer, currency) {
  return {
    enabled: !!offer,
    stock: offer ? String(offer.stock) : "0",
    unlimitedStock: offer?.unlimitedStock ?? false,
    sizeStock: offer?.sizeStock ?? {},
    ownPrice: offer?.price != null,
    price: offer?.price != null ? String(Number(offer.price)) : "",
    oldPrice: offer?.oldPrice != null ? String(Number(offer.oldPrice)) : "",
    currency: offer?.currency ?? currency,
  };
}

// Lo que se manda al guardar el producto.
export function pointOffersPayload(drafts, points, { sizesEnabled, sizes, currency }) {
  return points
    .filter((p) => !p.isMain && drafts[p.id]?.enabled)
    .map((p) => {
      const d = drafts[p.id];
      return {
        pointId: p.id,
        stock: d.unlimitedStock || sizesEnabled ? 0 : Number(d.stock) || 0,
        unlimitedStock: !sizesEnabled && d.unlimitedStock,
        sizeStock: sizesEnabled ? Object.fromEntries(sizes.map((s) => [s, Number(d.sizeStock?.[s]) || 0])) : null,
        price: d.ownPrice ? num(d.price) : null,
        oldPrice: d.ownPrice ? num(d.oldPrice) : null,
        currency: d.ownPrice && d.currency !== currency ? d.currency : null,
      };
    });
}
