import { prisma } from "./prisma.js";
import { AppError } from "../utils/AppError.js";
import { optionsFor, pointServes, pointsOfVendors } from "./salePointPublic.js";
import { shippingZone } from "./shipping.js";

// Pedidos de tiendas con puntos de venta (Bloque 162, fase 2): un pedido sale de un solo punto. Aquí se elige (o se
// comprueba) ese punto y se toman de él el precio, la moneda y las existencias. Nada viene del navegador salvo qué punto y si
// el cliente recoge o quiere entrega.

const lineKey = (i) => `${i.productId}|${i.size ?? ""}`;

// Cada producto tal como se vende en ese punto (null si no se vende ahí). Los precios por cantidad solo valen para el precio
// general.
export function productsAtPoint(point, products, rows) {
  return Object.fromEntries(
    products.map((product) => {
      const [option] = optionsFor(product, [point], rows.filter((r) => r.productId === product.id));
      if (!option) return [product.id, null];
      return [product.id, {
        ...product,
        price: option.price,
        currency: option.currency,
        stock: option.stock,
        unlimitedStock: option.unlimitedStock,
        sizeStock: option.sizeStock,
        priceTiers: option.ownPrice ? [] : product.priceTiers,
      }];
    }),
  );
}

function hasStock(at, items) {
  const wanted = new Map();
  for (const i of items) wanted.set(lineKey(i), (wanted.get(lineKey(i)) ?? 0) + i.quantity);
  return [...wanted].every(([key, quantity]) => {
    const [productId, size] = key.split("|");
    const p = at[productId];
    if (!p) return false;
    if (p.unlimitedStock) return true;
    return quantity <= (size ? Number(p.sizeStock?.[size] ?? 0) : p.stock);
  });
}

// Devuelve null si la tienda no tiene puntos (el pedido sigue como siempre). Si los tiene: { point, productById, fulfillment }.
// `pointId` puede no venir (API de socios, carritos viejos): se elige el que tenga todo y sirva a la provincia.
export async function resolveOrderPoint({ vendorId, products, items, pointId = null, fulfillment = null, provinceId = null }) {
  const points = (await pointsOfVendors([vendorId])).get(vendorId);
  if (!points?.length) {
    if (fulfillment === "PICKUP") throw new AppError("Esta tienda no ofrece recogida por la web. Elige entrega a domicilio.", 400);
    return null;
  }
  const rows = await prisma.productPoint.findMany({ where: { productId: { in: products.map((p) => p.id) } } });
  const at = new Map(points.map((p) => [p.pointId, productsAtPoint(p, products, rows)]));
  const missingAt = (point) => products.find((p) => !at.get(point.pointId)[p.id]);
  const offersWay = (point) => (fulfillment === "PICKUP" ? point.pickup : fulfillment === "DELIVERY" ? point.delivery : true);
  const reaches = (point) => fulfillment === "PICKUP" || !provinceId || pointServes(point, { provinceId });

  let point;
  if (pointId) {
    point = points.find((p) => p.pointId === pointId);
    if (!point) throw new AppError("Ese punto de venta ya no está disponible. Vuelve a elegirlo.", 409, { salePoint: true });
    const missing = missingAt(point);
    if (missing) throw new AppError(`"${missing.name}" no se vende en ${point.name}. Elige otro punto o pídelo por separado.`, 409, { salePoint: true });
    if (!offersWay(point)) throw new AppError(`En ${point.name} no hay ${fulfillment === "PICKUP" ? "recogida" : "entrega a domicilio"}.`, 400, { salePoint: true });
    if (!reaches(point)) throw new AppError(`${point.name} no entrega en esa provincia.`, 400, { salePoint: true });
  } else {
    const complete = points.filter((p) => !missingAt(p));
    if (!complete.length) throw new AppError("Estos productos no están juntos en un mismo punto de venta. Pídelos por separado.", 409, { salePoint: true });
    const usable = complete.filter((p) => offersWay(p) && reaches(p));
    if (!usable.length) throw new AppError("Ningún punto de venta con estos productos llega allí. Elige otra provincia o recógelos en la tienda.", 400, { salePoint: true });
    point = usable.find((p) => hasStock(at.get(p.pointId), items) && p.provinceId === provinceId)
      ?? usable.find((p) => hasStock(at.get(p.pointId), items))
      ?? usable[0];
  }
  const way = fulfillment ?? (point.delivery ? "DELIVERY" : "PICKUP");
  return { point, fulfillment: way, productById: at.get(point.pointId) };
}

// Punto de un pedido que ya existe (al cambiar sus productos). null si el pedido no salió de un punto que siga existiendo.
export async function pointOfOrder(order, products) {
  if (!order.pointId) return null;
  const points = (await pointsOfVendors([order.vendorId])).get(order.vendorId) ?? [];
  const point = points.find((p) => p.pointId === order.pointId);
  if (!point) return null;
  const rows = await prisma.productPoint.findMany({ where: { productId: { in: products.map((p) => p.id) } } });
  const productById = productsAtPoint(point, products, rows);
  const missing = products.find((p) => !productById[p.id]);
  if (missing) throw new AppError(`"${missing.name}" no se vende en ${point.name}, que es de donde sale este pedido.`, 400);
  return { point, fulfillment: order.fulfillment ?? "DELIVERY", productById };
}

// Con qué se calcula el envío de un pedido de un punto: si recoge, no hay envío; si no, desde la provincia del punto y, si el
// punto tiene envío propio, con el suyo (manda sobre el de la tienda y el de cada producto).
export function pointShipping(vendor, point, fulfillment, provinceId) {
  if (fulfillment === "PICKUP") return { pickup: true };
  const own = point.shipping;
  return {
    pickup: false,
    vendor: own
      ? { ...vendor, storeShippingMode: own.mode, storeShippingLocal: own.local, storeShippingOther: own.other, storeShippingCurrency: own.currency }
      : vendor,
    zone: shippingZone(point.provinceId, provinceId ?? null),
  };
}

// Dirección que queda en el pedido cuando el cliente recoge: así sale en correos, PDF y paneles sin cambiarlos uno a uno.
export function pickupAddress(point) {
  return [`Recogida en ${point.name}`, point.address, point.municipalityName].filter(Boolean).join(", ");
}
