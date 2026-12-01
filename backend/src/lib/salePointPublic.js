import { prisma } from "./prisma.js";
import { offerPrice } from "./offerPrice.js";

// Qué ve el comprador cuando una tienda vende desde varios puntos (Bloque 162, fase 2). Es el único lugar que decide:
//  - dónde está disponible un producto (filtros de base de datos: productPlaceWhere y vendorPlaceWhere), y
//  - con qué precio, moneda y existencias se muestra (presentProducts).
// Una tienda sin puntos no cambia en nada: sus productos salen según las zonas de la tienda, como siempre.

const IN_STOCK = [{ unlimitedStock: true }, { stock: { gt: 0 } }];
const VISIBLE_POINT = { isActive: true, pausedByPlan: false };
const str = (v) => (v ? String(v) : null);

// Condición sobre SalePoint: "este punto sirve al lugar que eligió el comprador" (está allí o entrega allí). null = sin lugar.
// El municipio lo sigue filtrando la zona de la tienda (vendorZoneWhere).
export function pointServesWhere({ countryId, provinceId } = {}) {
  const province = str(provinceId);
  const country = str(countryId);
  if (province) return { OR: [{ provinceId: province }, { deliveryEnabled: true, zones: { some: { provinceId: province } } }] };
  if (country) {
    const inCountry = { OR: [{ countryId: country }, { province: { countryId: country } }] };
    return { OR: [{ countryId: country }, { province: { countryId: country } }, { deliveryEnabled: true, zones: { some: inCountry } }] };
  }
  return null;
}

// Condición para Product: disponible en algún punto que sirva al lugar. `inStock` false = a la venta allí aunque esté agotado.
// Se combina con AND (no pisar otros OR de la consulta). Devuelve null cuando no hay nada que filtrar.
export function productPlaceWhere(zone = {}, { inStock = true } = {}) {
  const stock = inStock ? { OR: IN_STOCK } : {};
  const serves = pointServesWhere(zone);
  if (!serves) {
    if (!inStock) return null;
    return { OR: [{ soldAtMain: true, ...stock }, { pointOffers: { some: { ...stock, point: VISIBLE_POINT } } }] };
  }
  return {
    OR: [
      { soldAtMain: true, ...stock, vendor: { salePoints: { none: {} } } },
      { soldAtMain: true, ...stock, vendor: { salePoints: { some: { isMain: true, AND: [serves] } } } },
      { pointOffers: { some: { ...stock, point: { ...VISIBLE_POINT, AND: [serves] } } } },
    ],
  };
}

// Condición para Vendor al elegir un lugar: una tienda con puntos sale solo si alguno de sus productos publicados se vende en
// un punto que sirve a ese lugar. `productWhere`: lo que hace visible un producto en esa página.
export function vendorPlaceWhere(zone = {}, productWhere = { isActive: true, hiddenFromStore: false, overQuota: false }) {
  if (!pointServesWhere(zone)) return null;
  return { OR: [{ salePoints: { none: {} } }, { products: { some: { ...productWhere, AND: [productPlaceWhere(zone, { inStock: false })] } } }] };
}

// Condición para Product por precio, moneda y "con descuento": los puede cumplir su precio general (donde se vende con él) o
// el propio de alguno de sus puntos. Devuelve una lista para poner en AND (vacía si no hay nada que filtrar). La base solo
// preselecciona: cuando importa el precio que se muestra, se comprueba después.
export function priceWhere({ minPrice, maxPrice, currency, discount } = {}) {
  const has = (v) => v !== undefined && v !== null && v !== "";
  const range = has(minPrice) || has(maxPrice) ? { gte: has(minPrice) ? Number(minPrice) : undefined, lte: has(maxPrice) ? Number(maxPrice) : undefined } : undefined;
  if (!range && !currency && !discount) return [];
  // "Con descuento": el precio anterior tiene que ser mayor que el actual, no solo existir.
  const general = { price: range, currency: currency || undefined, oldPrice: discount ? { gt: prisma.product.fields.price } : undefined };
  const own = { price: range ?? { not: null }, oldPrice: discount ? { gt: prisma.productPoint.fields.price } : undefined, point: VISIBLE_POINT };
  return [
    {
      OR: [
        { soldAtMain: true, ...general },
        { pointOffers: { some: currency ? { ...own, OR: [{ currency }, { currency: null, product: { currency } }] } : own } },
        // Puntos sin precio propio: venden con el general.
        { pointOffers: { some: { price: null, point: VISIBLE_POINT, product: general } } },
      ],
    },
  ];
}

const POINT_SELECT = {
  id: true, vendorId: true, name: true, isMain: true, isActive: true, pausedByPlan: true, sortOrder: true, createdAt: true,
  countryId: true, provinceId: true, stateOther: true, municipalityId: true, address: true, whatsapp: true,
  pickupEnabled: true, deliveryEnabled: true, shippingMode: true, shippingLocal: true, shippingOther: true, shippingCurrency: true,
  country: { select: { name: true } },
  province: { select: { name: true, countryId: true, country: { select: { name: true } } } },
  municipality: { select: { name: true } },
  zones: { select: { countryId: true, provinceId: true, stateOther: true, country: { select: { name: true } }, province: { select: { name: true, countryId: true, country: { select: { name: true } } } } } },
};

const countryOf = (z) => z.province?.countryId ?? z.countryId ?? null;

// Un punto ya con la forma en que lo recibe la web (sin datos internos).
export function publicPoint(p) {
  const places = [p, ...(p.deliveryEnabled ? p.zones : [])];
  const seen = new Map();
  for (const z of places) {
    const key = z.provinceId ?? `${countryOf(z) ?? ""}:${z.stateOther ?? ""}`;
    if (!seen.has(key)) seen.set(key, { countryId: countryOf(z), provinceId: z.provinceId ?? null, name: z.province?.name ?? z.stateOther ?? z.country?.name ?? "" });
  }
  return {
    pointId: p.id,
    name: p.name,
    isMain: p.isMain,
    countryId: countryOf(p),
    countryName: p.province?.country?.name ?? p.country?.name ?? null,
    provinceId: p.provinceId ?? null,
    provinceName: p.province?.name ?? p.stateOther ?? null,
    municipalityId: p.municipalityId ?? null,
    municipalityName: p.municipality?.name ?? null,
    address: p.address ?? null,
    whatsapp: p.whatsapp ?? null,
    pickup: p.pickupEnabled,
    delivery: p.deliveryEnabled,
    // A dónde llega: donde está y, si entrega, sus zonas.
    covers: [...seen.values()],
    shipping: p.shippingMode ? { mode: p.shippingMode, local: p.shippingLocal, other: p.shippingOther, currency: p.shippingCurrency } : null,
  };
}

export function pointServes(point, { countryId, provinceId } = {}) {
  const province = str(provinceId);
  const country = str(countryId);
  if (province) return point.covers.some((c) => c.provinceId === province);
  if (country) return point.covers.some((c) => c.countryId === country);
  return true;
}

// Puntos visibles de varias tiendas: Map vendorId -> [punto público], en orden (principal primero). Solo aparecen las tiendas
// que tienen puntos. El principal siempre se ve; los demás, si están encendidos y dentro del plan.
export async function pointsOfVendors(vendorIds, db = prisma) {
  const ids = [...new Set(vendorIds.filter(Boolean))];
  if (!ids.length) return new Map();
  const rows = await db.salePoint.findMany({ where: { vendorId: { in: ids } }, select: POINT_SELECT });
  rows.sort((a, b) => Number(b.isMain) - Number(a.isMain) || a.sortOrder - b.sortOrder || a.createdAt - b.createdAt);
  const out = new Map();
  for (const row of rows) {
    if (!out.has(row.vendorId)) out.set(row.vendorId, []);
    if (row.isMain || (row.isActive && !row.pausedByPlan)) out.get(row.vendorId).push(publicPoint(row));
  }
  return out;
}

const num = (v) => (v === null || v === undefined ? null : Number(v));

// Las ofertas de un producto: en qué puntos está y con qué precio y existencias. `rows`: sus filas de ProductPoint.
export function optionsFor(product, points, rows) {
  const byPoint = new Map(rows.map((r) => [r.pointId, r]));
  const options = [];
  for (const point of points) {
    const row = point.isMain ? null : byPoint.get(point.pointId);
    if (point.isMain ? product.soldAtMain === false : !row) continue;
    const ownPrice = row && row.price !== null;
    const stockSource = point.isMain ? product : row;
    const unlimitedStock = !!stockSource.unlimitedStock;
    const stock = Number(stockSource.stock) || 0;
    options.push({
      ...point,
      price: ownPrice ? row.price : product.price,
      oldPrice: offerPrice(ownPrice ? row.price : product.price, ownPrice ? row.oldPrice : product.oldPrice),
      currency: ownPrice ? row.currency ?? product.currency : product.currency,
      ownPrice: !!ownPrice,
      stock,
      unlimitedStock,
      sizeStock: stockSource.sizeStock ?? null,
      inStock: unlimitedStock || stock > 0,
    });
  }
  return options;
}

// De las opciones, la que se muestra: la pedida; si no, entre las que sirven al lugar del comprador, la que está en su
// provincia y tiene existencias; después cualquiera con existencias; después la primera.
export function chooseOption(options, zone = {}, pointId = null) {
  if (!options.length) return null;
  if (pointId) {
    const asked = options.find((o) => o.pointId === pointId);
    if (asked) return asked;
  }
  const serving = options.filter((o) => pointServes(o, zone));
  const pool = serving.length ? serving : options;
  const here = str(zone.provinceId);
  return pool.find((o) => o.inStock && here && o.provinceId === here) ?? pool.find((o) => o.inStock) ?? pool.find((o) => here && o.provinceId === here) ?? pool[0];
}

// Prepara productos para la web. A los de tiendas con puntos les pone el precio, la moneda y las existencias del punto que le
// corresponde al comprador, y la lista `salePoints` para elegir. Los demás vuelven igual. Los productos necesitan vendorId.
export async function presentProducts(products, zone = {}, { pointId = null } = {}) {
  if (!products.length) return products;
  const points = await pointsOfVendors(products.map((p) => p.vendorId));
  const clean = (p) => {
    const shown = "oldPrice" in p ? { ...p, oldPrice: offerPrice(p.price, p.oldPrice) } : p;
    if (!("pointOffers" in shown)) return shown;
    const { pointOffers: _internal, ...rest } = shown;
    return rest;
  };
  if (!points.size) return products.map(clean);
  const rows = await prisma.productPoint.findMany({ where: { productId: { in: products.filter((p) => points.has(p.vendorId)).map((p) => p.id) } } });
  const byProduct = new Map();
  for (const row of rows) {
    if (!byProduct.has(row.productId)) byProduct.set(row.productId, []);
    byProduct.get(row.productId).push(row);
  }
  return products.map((product) => {
    const vendorPoints = points.get(product.vendorId);
    if (!vendorPoints) return clean(product);
    const options = optionsFor(product, vendorPoints, byProduct.get(product.id) ?? []);
    const chosen = chooseOption(options, zone, pointId);
    const base = clean(product);
    // Sin ningún punto visible que lo tenga (todos en pausa o apagados): se muestra agotado.
    if (!chosen) return { ...base, stock: 0, unlimitedStock: false, salePoints: [], pointId: null, availableInZone: false };
    return {
      ...base,
      price: chosen.price,
      oldPrice: offerPrice(chosen.price, chosen.oldPrice),
      currency: chosen.currency,
      stock: chosen.stock,
      unlimitedStock: chosen.unlimitedStock,
      ...(base.sizes?.length ? { sizeStock: chosen.sizeStock ?? {} } : {}),
      // Los precios por cantidad son del precio general: en un punto con precio propio no aplican. Van aparte para cuando el
      // cliente cambia a un punto con el precio general.
      ...(base.priceTiers ? { generalPriceTiers: base.priceTiers, priceTiers: chosen.ownPrice ? [] : base.priceTiers } : {}),
      pointId: chosen.pointId,
      salePoints: options.map((o) => ({ ...o, servesZone: pointServes(o, zone) })),
      availableInZone: options.some((o) => pointServes(o, zone)),
    };
  });
}

export const zoneFromQuery = (query = {}) => ({ countryId: str(query.countryId), provinceId: str(query.provinceId), municipalityId: str(query.municipalityId) });
