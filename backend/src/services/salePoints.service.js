import { z } from "zod";
import { prisma } from "../lib/prisma.js";
import { AppError } from "../utils/AppError.js";
import { getPlanConfig, recalcVendorPoints } from "../lib/planConfig.js";
import { fixedShippingError } from "../lib/shipping.js";
import { plansOffering, plansSentence } from "../lib/planUpsell.js";
import { vendorProvinceKey } from "./vendorZoneSync.service.js";
import { assertActiveCurrency } from "../lib/catalog.js";

// Puntos de venta (Bloque 162): los lugares desde donde vende una tienda.
//  - Una tienda con un solo punto no tiene filas: su punto es la propia tienda (zonas, dirección, WhatsApp, existencias).
//  - Al crear el segundo se crea también el "principal" con los datos de la tienda. Sus existencias y precios siguen en
//    Product, así la caja, las mesas, el personal y todo lo que ya existía descuentan de él sin cambiar.
//  - Los demás puntos guardan existencia y, si la tienda quiere, precio y moneda propios en ProductPoint.
//  - La ubicación y las zonas de entrega de un punto salen de las zonas de la tienda (VendorLocation): el tope de provincias
//    del plan sigue mandando y la tienda aparece en los filtros como hasta ahora.
//  - El tope de puntos del plan (maxSalePoints) cuenta el principal. Los que sobran quedan en pausa, sin borrarse.

const POINT_INCLUDE = {
  country: { select: { id: true, name: true } },
  province: { select: { id: true, name: true, countryId: true, country: { select: { id: true, name: true } } } },
  municipality: { select: { id: true, name: true } },
  zones: { include: { country: { select: { id: true, name: true } }, province: { select: { id: true, name: true, countryId: true } } } },
};
const OPEN_ORDER_STATUSES = ["NEW", "PREPARING", "READY"];

export const zoneKeyOf = (z) => vendorProvinceKey(z);

// Las zonas donde la tienda vende, una por provincia o estado, con sus municipios si los limitó.
export async function storeZones(vendorId) {
  const rows = await prisma.vendorLocation.findMany({
    where: { vendorId },
    include: { country: true, province: { include: { country: true } }, municipality: true },
  });
  const zones = new Map();
  for (const l of rows) {
    const key = zoneKeyOf(l);
    const country = l.province?.country ?? l.country ?? null;
    const place = l.province?.name ?? l.stateOther ?? country?.name ?? l.countryOther ?? null;
    if (!place) continue;
    if (!zones.has(key)) {
      zones.set(key, {
        key,
        countryId: l.province?.countryId ?? l.countryId ?? null,
        provinceId: l.provinceId ?? null,
        stateOther: l.stateOther ?? null,
        name: place,
        countryName: country?.name ?? l.countryOther ?? null,
        // Las provincias se dividen en municipios; los estados, en ciudades.
        isState: l.province ? l.province.type === "STATE" : true,
        wholeProvince: false,
        municipalities: [],
      });
    }
    const zone = zones.get(key);
    if (l.municipality) zone.municipalities.push({ id: l.municipality.id, name: l.municipality.name });
    else if (!l.municipalityOther) zone.wholeProvince = true;
  }
  const list = [...zones.values()];
  for (const zone of list) zone.municipalities.sort((a, b) => a.name.localeCompare(b.name, "es"));
  return list.sort((a, b) => `${a.countryName} ${a.name}`.localeCompare(`${b.countryName} ${b.name}`, "es"));
}

const sortPoints = (points) =>
  [...points].sort((a, b) => Number(b.isMain) - Number(a.isMain) || a.sortOrder - b.sortOrder || a.createdAt - b.createdAt);

// Cuáles quedan en pausa por el tope del plan: los últimos de la lista. El principal nunca.
export function pausedByPlan(points, limit) {
  if (limit === null || limit === undefined) return new Set();
  return new Set(sortPoints(points).slice(Math.max(1, limit)).map((p) => p.id));
}

export async function pointLimit(vendor) {
  const plan = await getPlanConfig(vendor.planType);
  return { limit: plan?.maxSalePoints ?? null, planName: plan?.displayName ?? "" };
}

export async function listPoints(vendor) {
  const [points, zones, { limit, planName }] = await Promise.all([
    prisma.salePoint.findMany({ where: { vendorId: vendor.id }, include: POINT_INCLUDE }),
    storeZones(vendor.id),
    pointLimit(vendor),
  ]);
  const ids = points.map((p) => p.id);
  const offers = ids.length
    ? await prisma.productPoint.groupBy({ by: ["pointId"], where: { pointId: { in: ids } }, _count: { _all: true }, _sum: { stock: true } })
    : [];
  const byPoint = new Map(offers.map((o) => [o.pointId, o]));
  const mainStats = points.length
    ? await prisma.product.aggregate({ where: { vendorId: vendor.id, soldAtMain: true }, _count: { _all: true }, _sum: { stock: true } })
    : null;
  const paused = pausedByPlan(points, limit);
  const zoneKeys = new Set(zones.map((z) => z.key));
  return {
    limit,
    planName,
    zones,
    points: sortPoints(points).map((p) => ({
      ...p,
      paused: paused.has(p.id),
      // La tienda quitó de sus zonas el lugar de este punto: no se puede mostrar hasta que lo arregle.
      outOfZone: !zoneKeys.has(zoneKeyOf(p)),
      zones: p.zones.map((z) => ({ ...z, key: zoneKeyOf(z) })),
      zoneKey: zoneKeyOf(p),
      productCount: p.isMain ? mainStats?._count._all ?? 0 : byPoint.get(p.id)?._count._all ?? 0,
      units: p.isMain ? mainStats?._sum.stock ?? 0 : byPoint.get(p.id)?._sum.stock ?? 0,
    })),
  };
}

const text = (max) => z.string().trim().max(max).nullable().optional().transform((v) => (v === undefined ? undefined : v || null));
export const pointSchema = z.object({
  name: z.string().trim().min(2, "Ponle un nombre al punto (mínimo 2 letras).").max(60),
  zoneKey: z.string().min(1, "Elige dónde está el punto.").max(200),
  municipalityId: text(40),
  address: text(200),
  whatsapp: text(30).refine((v) => !v || /^\+?[\d\s-]{7,20}$/.test(v), "Escribe el WhatsApp con números, con el código del país si es de fuera."),
  pickupEnabled: z.boolean().optional(),
  deliveryEnabled: z.boolean().optional(),
  deliveryZoneKeys: z.array(z.string().min(1).max(200)).max(300).optional(),
  isActive: z.boolean().optional(),
  // Envío propio del punto; null = el de la tienda o el de cada producto.
  shippingMode: z.enum(["FREE", "FIXED", "COORDINATE"]).nullable().optional(),
  shippingLocal: z.number().min(0).max(1_000_000).nullable().optional(),
  shippingOther: z.number().min(0).max(1_000_000).nullable().optional(),
  shippingCurrency: z.string().trim().max(12).nullable().optional(),
});

// Comprueba los datos contra las zonas de la tienda y los deja listos para guardar.
async function resolvePointData(vendor, data, existing = null) {
  const zones = await storeZones(vendor.id);
  const byKey = new Map(zones.map((zone) => [zone.key, zone]));
  const out = {};
  if (data.name !== undefined) {
    const clash = await prisma.salePoint.findFirst({
      where: { vendorId: vendor.id, name: { equals: data.name, mode: "insensitive" }, ...(existing ? { id: { not: existing.id } } : {}) },
      select: { id: true },
    });
    if (clash) throw new AppError(`Ya tienes un punto llamado "${data.name}".`, 409);
    out.name = data.name;
  }
  const key = data.zoneKey ?? (existing ? zoneKeyOf(existing) : null);
  const zone = byKey.get(key);
  if (data.zoneKey !== undefined) {
    if (!zone) throw new AppError("Ese lugar no está entre las zonas de tu tienda. Agrégalo primero en Configuración.", 400);
    Object.assign(out, { countryId: zone.countryId, provinceId: zone.provinceId, stateOther: zone.provinceId ? null : zone.stateOther });
  }
  const municipalityId = data.municipalityId !== undefined ? data.municipalityId : data.zoneKey !== undefined && existing && zoneKeyOf(existing) !== key ? null : undefined;
  if (municipalityId !== undefined) {
    if (municipalityId) {
      const m = await prisma.municipality.findUnique({ where: { id: municipalityId }, select: { provinceId: true } });
      const provinceId = zone?.provinceId ?? null;
      if (!m || m.provinceId !== provinceId) throw new AppError("Ese municipio no pertenece al lugar elegido.", 400);
      if (zone && !zone.wholeProvince && zone.municipalities.length && !zone.municipalities.some((x) => x.id === municipalityId)) {
        throw new AppError("Ese municipio no está entre las zonas de tu tienda.", 400);
      }
    }
    out.municipalityId = municipalityId;
  }
  for (const field of ["address", "whatsapp", "pickupEnabled", "deliveryEnabled", "isActive"]) {
    if (data[field] !== undefined) out[field] = data[field];
  }
  const pickup = out.pickupEnabled ?? existing?.pickupEnabled ?? true;
  const delivery = out.deliveryEnabled ?? existing?.deliveryEnabled ?? true;
  if (!pickup && !delivery) throw new AppError("El punto tiene que ofrecer recogida, entrega a domicilio o las dos.", 400);

  if (data.shippingMode !== undefined) {
    if (data.shippingMode !== "FIXED") {
      Object.assign(out, { shippingMode: data.shippingMode, shippingLocal: null, shippingOther: null, shippingCurrency: null });
    } else {
      const error = fixedShippingError({ mode: "FIXED", local: data.shippingLocal, other: data.shippingOther, currency: data.shippingCurrency });
      if (error) throw new AppError(error, 400);
      if (data.shippingCurrency !== existing?.shippingCurrency) await assertActiveCurrency(data.shippingCurrency);
      Object.assign(out, { shippingMode: "FIXED", shippingLocal: data.shippingLocal, shippingOther: data.shippingOther, shippingCurrency: data.shippingCurrency });
    }
  }

  let deliveryZones;
  if (data.deliveryZoneKeys !== undefined) {
    deliveryZones = [...new Set(data.deliveryZoneKeys)].map((k) => {
      const z2 = byKey.get(k);
      if (!z2) throw new AppError("Una zona de entrega no está entre las zonas de tu tienda.", 400);
      return { countryId: z2.countryId, provinceId: z2.provinceId, stateOther: z2.provinceId ? null : z2.stateOther };
    });
  }
  return { out, deliveryZones, zones };
}

// Datos del punto principal a partir de la tienda. Su lugar es la provincia desde donde ya se calcula su envío (la elegida
// en Configuración o, si no, la primera que agregó, igual que en orders.controller.js) y entrega en todas sus zonas, como
// antes de tener puntos. La tienda lo puede cambiar después.
async function mainPointFrom(vendor, zones, takenName) {
  const originId = vendor.shippingOriginProvinceId
    ?? (await prisma.vendorLocation.findFirst({ where: { vendorId: vendor.id, provinceId: { not: null } }, orderBy: { id: "asc" }, select: { provinceId: true } }))?.provinceId;
  const home = zones.find((zone) => zone.provinceId && zone.provinceId === originId) ?? zones[0];
  let name = home.name;
  if (name.toLowerCase() === takenName.toLowerCase()) name = `${home.name} (principal)`;
  return {
    vendorId: vendor.id,
    name,
    isMain: true,
    countryId: home.countryId,
    provinceId: home.provinceId,
    stateOther: home.provinceId ? null : home.stateOther,
    municipalityId: !home.wholeProvince && home.municipalities.length === 1 ? home.municipalities[0].id : null,
    address: vendor.companyAddress ?? null,
    zones: { create: zones.map((zone) => ({ countryId: zone.countryId, provinceId: zone.provinceId, stateOther: zone.provinceId ? null : zone.stateOther })) },
  };
}

export async function createPoint(vendor, data) {
  const parsed = pointSchema.parse(data);
  const { out, deliveryZones, zones } = await resolvePointData(vendor, parsed);
  const existing = await prisma.salePoint.findMany({ where: { vendorId: vendor.id }, select: { id: true, sortOrder: true } });
  const { limit, planName } = await pointLimit(vendor);
  // Sin filas la tienda ya tiene un punto (el suyo): el nuevo sería el segundo.
  const total = Math.max(1, existing.length);
  if (limit !== null && total >= limit) {
    const more = plansSentence(await plansOffering(null, { limitKey: "maxSalePoints", above: limit }), {
      one: "Para tener más puntos, cámbiate al plan",
      many: "Para tener más puntos, cámbiate a uno de estos planes:",
    });
    throw new AppError([`Tu plan ${planName} permite ${limit <= 1 ? "un solo punto de venta" : `hasta ${limit} puntos de venta`}.`, more].filter(Boolean).join(" "), 403);
  }
  const mainData = existing.length === 0 ? await mainPointFrom(vendor, zones, out.name) : null;
  await prisma.$transaction(async (tx) => {
    if (mainData) await tx.salePoint.create({ data: mainData });
    // Ese lugar ya tiene su propio punto: el principal deja de entregar ahí, para que lo que solo hay en el principal no se
    // ofrezca donde no está. La tienda puede volver a marcarlo al editar el principal (la ventana de crear lo avisa).
    const main = await tx.salePoint.findFirst({ where: { vendorId: vendor.id, isMain: true }, include: { zones: true } });
    const newKey = zoneKeyOf(out);
    if (main && zoneKeyOf(main) !== newKey) {
      const drop = main.zones.filter((zone) => zoneKeyOf(zone) === newKey).map((zone) => zone.id);
      if (drop.length) await tx.salePointZone.deleteMany({ where: { id: { in: drop } } });
    }
    const nextOrder = existing.reduce((max, p) => Math.max(max, p.sortOrder), 0) + 1;
    await tx.salePoint.create({
      data: { ...out, vendorId: vendor.id, sortOrder: nextOrder, zones: { create: deliveryZones ?? [] } },
    });
  });
  await recalcVendorPoints(vendor.id);
  return listPoints(vendor);
}

async function ownPoint(vendor, id) {
  const point = await prisma.salePoint.findUnique({ where: { id } });
  if (!point || point.vendorId !== vendor.id) throw new AppError("Punto de venta no encontrado.", 404);
  return point;
}

export async function updatePoint(vendor, id, data) {
  const point = await ownPoint(vendor, id);
  const parsed = pointSchema.partial().parse(data);
  if (point.isMain && parsed.isActive === false) throw new AppError("El punto principal no se puede apagar.", 400);
  const { out, deliveryZones } = await resolvePointData(vendor, parsed, point);
  await prisma.$transaction(async (tx) => {
    if (deliveryZones) {
      await tx.salePointZone.deleteMany({ where: { pointId: id } });
      if (deliveryZones.length) await tx.salePointZone.createMany({ data: deliveryZones.map((zone) => ({ ...zone, pointId: id })) });
    }
    await tx.salePoint.update({ where: { id }, data: out });
  });
  return listPoints(vendor);
}

const addSizes = (a, b) => {
  const out = { ...(a ?? {}) };
  for (const [size, n] of Object.entries(b ?? {})) out[size] = Number(out[size] ?? 0) + Number(n ?? 0);
  return out;
};
const sizeTotal = (sizeStock) => Object.values(sizeStock ?? {}).reduce((sum, n) => sum + Number(n ?? 0), 0);

// Pasa las existencias de una fila de punto al principal (Product) o a otro punto.
async function moveOffer(tx, offer, target) {
  const product = await tx.product.findUnique({
    where: { id: offer.productId },
    select: { stock: true, sizeStock: true, unlimitedStock: true, soldAtMain: true, sizes: true },
  });
  if (!product) return;
  const bySize = product.sizes.length > 0;
  if (target.isMain) {
    const unlimited = offer.unlimitedStock || (product.soldAtMain && product.unlimitedStock);
    const sizeStock = bySize ? (product.soldAtMain ? addSizes(product.sizeStock, offer.sizeStock) : offer.sizeStock ?? product.sizeStock) : null;
    const stock = bySize ? sizeTotal(sizeStock) : (product.soldAtMain ? product.stock : 0) + offer.stock;
    await tx.product.update({ where: { id: offer.productId }, data: { soldAtMain: true, unlimitedStock: unlimited, stock, ...(bySize ? { sizeStock } : {}) } });
    return;
  }
  const where = { productId_pointId: { productId: offer.productId, pointId: target.id } };
  const there = await tx.productPoint.findUnique({ where });
  if (!there) {
    await tx.productPoint.create({
      data: {
        productId: offer.productId, pointId: target.id, stock: offer.stock, unlimitedStock: offer.unlimitedStock,
        sizeStock: offer.sizeStock ?? undefined, price: offer.price, oldPrice: offer.oldPrice, currency: offer.currency,
      },
    });
    return;
  }
  const sizeStock = bySize ? addSizes(there.sizeStock, offer.sizeStock) : null;
  await tx.productPoint.update({
    where,
    data: { unlimitedStock: there.unlimitedStock || offer.unlimitedStock, stock: bySize ? sizeTotal(sizeStock) : there.stock + offer.stock, ...(bySize ? { sizeStock } : {}) },
  });
}

// Borrar un punto. Con mercancía hay que decir a dónde pasa (moveStockTo = id de otro punto). Con pedidos sin cerrar no se
// borra. Al borrar el último punto extra, la tienda vuelve a tener un solo punto y las filas desaparecen.
export async function deletePoint(vendor, id, moveStockTo = null) {
  const point = await ownPoint(vendor, id);
  if (point.isMain) throw new AppError("El punto principal no se puede borrar. Borra los demás y la tienda vuelve a tener un solo lugar.", 400);
  const openOrders = await prisma.order.count({ where: { pointId: id, status: { in: OPEN_ORDER_STATUSES } } });
  if (openOrders) {
    throw new AppError(`Este punto tiene ${openOrders} ${openOrders === 1 ? "pedido sin cerrar" : "pedidos sin cerrar"}. Entrégalos o anúlalos antes de borrarlo.`, 409);
  }
  // Borrarlo dejaría a su personal con acceso a toda la tienda sin que nadie lo decida.
  const assigned = await prisma.vendorStaff.count({ where: { pointId: id } });
  if (assigned) {
    throw new AppError(`Este punto tiene ${assigned === 1 ? "un usuario del equipo asignado" : `${assigned} usuarios del equipo asignados`} (cuentan también los desactivados). Cámbialos en Usuarios antes de borrarlo.`, 409);
  }
  const openSales = await prisma.posSale.count({ where: { pointId: id, OR: [{ status: "PENDING_TABLE" }, { status: "OPEN", total: { gt: 0 } }] } });
  if (openSales) {
    throw new AppError(`La caja de este punto tiene ${openSales === 1 ? "una venta sin cobrar" : `${openSales} ventas sin cobrar`}. Cóbralas o anúlalas antes de borrarlo.`, 409);
  }
  const offers = await prisma.productPoint.findMany({ where: { pointId: id } });
  const withStock = offers.filter((o) => o.stock > 0 || o.unlimitedStock);
  let target = null;
  if (moveStockTo) {
    target = await ownPoint(vendor, moveStockTo);
    if (target.id === id) throw new AppError("Elige otro punto para la mercancía.", 400);
  }
  if (withStock.length && !target) {
    throw new AppError(
      `Este punto tiene existencias de ${withStock.length} ${withStock.length === 1 ? "producto" : "productos"}. Elige a qué punto pasan.`,
      409,
      { needsMove: true, products: withStock.length },
    );
  }
  await prisma.$transaction(async (tx) => {
    if (target) for (const offer of offers) await moveOffer(tx, offer, target);
    // Las ventas vacías de su caja se cierran: sin punto pasarían a verse como del principal.
    await tx.posSale.updateMany({ where: { pointId: id, status: "OPEN" }, data: { status: "CANCELLED" } });
    await tx.salePoint.delete({ where: { id } });
    // Un producto que solo se vendía aquí (y no se movió) vuelve al principal, sin existencias: nunca queda "en ningún sitio".
    const extrasLeft = await tx.salePoint.count({ where: { vendorId: vendor.id, isMain: false } });
    await tx.product.updateMany({ where: { vendorId: vendor.id, soldAtMain: false, ...(extrasLeft ? { pointOffers: { none: {} } } : {}) }, data: { soldAtMain: true } });
    if (!extrasLeft) await tx.salePoint.deleteMany({ where: { vendorId: vendor.id } });
  });
  // Al liberar un lugar, un punto en pausa puede volver a verse.
  await recalcVendorPoints(vendor.id);
  return listPoints(vendor);
}

export const pointOfferSchema = z.object({
  pointId: z.string().min(1).max(40),
  stock: z.number().int().min(0).max(1_000_000).default(0),
  unlimitedStock: z.boolean().default(false),
  sizeStock: z.record(z.string(), z.number().int().min(0).max(1_000_000)).nullable().optional(),
  price: z.number().positive().max(100_000_000).nullable().optional(),
  oldPrice: z.number().positive().max(100_000_000).nullable().optional(),
  currency: z.string().trim().max(12).nullable().optional(),
});

// Revisa en qué puntos queda un producto y devuelve las filas de ProductPoint listas para guardar.
// `sizes`, `price`, `currency`: los finales del producto. `existing`: sus filas actuales (para conservar una moneda que el
// admin desactivó después, igual que con la moneda general del producto).
export async function resolvePointOffers(vendor, { offers, soldAtMain, sizes = [], price, currency, existing = [] }) {
  const points = await prisma.salePoint.findMany({ where: { vendorId: vendor.id }, select: { id: true, name: true, isMain: true } });
  const extras = new Map(points.filter((p) => !p.isMain).map((p) => [p.id, p]));
  const before = new Map(existing.map((o) => [o.pointId, o]));
  const seen = new Set();
  const rows = [];
  for (const offer of offers) {
    const point = extras.get(offer.pointId);
    if (!point) throw new AppError("Uno de los puntos de venta ya no existe. Actualiza la página e inténtalo de nuevo.", 400);
    if (seen.has(point.id)) throw new AppError(`El punto "${point.name}" aparece dos veces.`, 400);
    seen.add(point.id);
    const bySize = sizes.length > 0;
    if (bySize && offer.unlimitedStock) throw new AppError(`En "${point.name}": un producto con tallas lleva existencias por talla, no puede ser "disponible siempre".`, 400);
    const sizeStock = bySize ? Object.fromEntries(sizes.map((s) => [s, Math.max(0, Math.trunc(Number(offer.sizeStock?.[s] ?? 0)))])) : null;
    const ownPrice = offer.price ?? null;
    let ownCurrency = offer.currency || null;
    if (ownCurrency && ownCurrency === currency) ownCurrency = null;
    // Otra moneda sin precio propio no significa nada: el precio general está en la moneda general.
    if (ownCurrency && ownPrice === null) throw new AppError(`En "${point.name}": para vender en otra moneda escribe también el precio.`, 400);
    if (ownCurrency && ownCurrency !== before.get(point.id)?.currency) await assertActiveCurrency(ownCurrency);
    const oldPrice = ownPrice === null ? null : offer.oldPrice ?? null;
    if (oldPrice !== null && oldPrice <= ownPrice) throw new AppError(`En "${point.name}": el precio anterior tiene que ser mayor que el precio actual.`, 400);
    rows.push({
      pointId: point.id,
      // Editar el producto no repite el aviso de poco stock: lo limpia la tarea diaria cuando se repone.
      lowStockNotifiedAt: before.get(point.id)?.lowStockNotifiedAt ?? null,
      unlimitedStock: !!offer.unlimitedStock,
      stock: offer.unlimitedStock ? 0 : bySize ? sizeTotal(sizeStock) : offer.stock ?? 0,
      sizeStock: sizeStock ?? undefined,
      price: ownPrice,
      oldPrice,
      currency: ownCurrency,
    });
  }
  if (soldAtMain === false && rows.length === 0) throw new AppError("Marca al menos un punto donde se vende este producto.", 400);
  return rows;
}

// Lo que se guarda en el punto principal cuando el producto no se vende ahí: sin existencias.
export function emptyMainStock(sizes = []) {
  return { stock: 0, unlimitedStock: false, ...(sizes.length ? { sizeStock: Object.fromEntries(sizes.map((s) => [s, 0])) } : {}) };
}
