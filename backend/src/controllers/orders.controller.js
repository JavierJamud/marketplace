import { orderWhereAtPoint, ownOrdersAgentId, staffPointOfRequest } from "../lib/staffPoint.js";
import { notifyAgentOfOrder } from "../lib/agentOrderNotices.js";
import { pickupAddress, pointOfOrder, pointShipping, resolveOrderPoint } from "../lib/salePointOrder.js";
import { extraPointOf, returnPointStock, takePointStock } from "../lib/pointStock.js";
import { decrementSizeStock, incrementSizeStock } from "../lib/productStock.js";
import { z } from "zod";
import { Prisma } from "@prisma/client";
import { computeShipping, shippingZone } from "../lib/shipping.js";
import { resolveSessionUser } from "../middleware/auth.js";
import { activeCodes } from "../lib/catalog.js";
import { withItemCurrencies } from "../lib/tableAccount.js";
import { prisma } from "../lib/prisma.js";
import { policySnapshot } from "../lib/storePolicy.js";
import { releaseOrderUnits, sellOrderUnits } from "../lib/productUnits.js";
import { AppError } from "../utils/AppError.js";
import { resolveMyVendor } from "../utils/resolveVendor.js";
import { orderNoticeDetail, itemsLine, isValidIdNumber } from "../lib/orderSummary.js";
import { notifyUsers } from "../lib/notify.js";
import { sendOrderConfirmationEmail, sendNewOrderVendorEmail, sendOrderStatusEmail, sendManualOrderEmail, sendOrderCancelledVendorEmail } from "../lib/email.js";
import { resolveDiscountForOrder } from "./discountCodes.controller.js";
import { redeemForOrder, recordRedemption, awardOrderPoints, reverseOrderLoyalty } from "../services/loyalty.service.js";
import { resolveUnitPrice } from "../lib/pricing.js";
import { logActivity, actorRoleForVendorAction } from "../lib/activityLog.js";
import { recordOrderEvent } from "../lib/orderEvents.js";
import { AUTO_DELIVER_HOURS, isPickupOrder } from "../lib/orderStatus.js";
import { captureOrderRequest, clientInfoSchema } from "../lib/orderRequestInfo.js";
import { upsertVendorCustomer } from "./vendorCustomers.controller.js";
import { getPlanLimit, planAllows } from "../lib/planConfig.js";
import { assertPlanAllowsWithUpsell, plansOffering, plansSentence } from "../lib/planUpsell.js";
import { getOrderFollowUpPolicy } from "./settings.controller.js";
import { projectedAutoCancelAt, reactivateBlocker, reactivateAutoCancelledOrder, resolveOrderNotices } from "../services/orderFollowUp.service.js";
import { assertVendorAcceptsOrders } from "../services/planBilling.service.js";
import { findAgentByCode, findSalesAgentByCode } from "../lib/agentCode.js";
import { notifySalesAgentOfOrder } from "../lib/agentLedger.js";
import { ruleForAgent, syncOrderCommissions } from "../lib/agentWallet.js";

// Transiciones válidas de estado de pedido — no se puede saltar pasos
// (ej. de NEW directo a DELIVERED) ni revivir un pedido terminal.
// Bloque 29: NEW -> PREPARING quedó AFUERA de este mapa a propósito — esa
// transición puntual es la que descuenta stock real (ver confirmOrderSale),
// así que solo puede pasar por esa acción dedicada, nunca por este endpoint
// genérico. Si se dejara acá, un vendedor podría "confirmar" un pedido sin
// que el stock se mueva nunca, dejando el sistema inconsistente.
const VALID_TRANSITIONS = {
  NEW: ["CANCELLED"],
  PREPARING: ["READY", "DELIVERED", "CANCELLED"],
  READY: ["DELIVERED"],
  DELIVERED: [],
  CANCELLED: [],
};

// E.164 laxo (+5355512345) — el frontend arma el string completo con
// PhoneInput/toE164(), esto solo valida la forma del lado servidor.
const E164_REGEX = /^\+\d{7,15}$/;
const PERSON_NAME_REGEX = /^[\p{L}\p{M} '’.-]+$/u;

// La tienda necesita poder contactar al cliente sí o sí — todos los campos
// de contacto/entrega son obligatorios, sin excepción (Bloque 6).
// Forma de cobro: código del catálogo del admin (cod, online, cash o las que agregue) o "table" para los pedidos de mesa.
export const createOrderSchema = z.object({
  vendorId: z.string().min(1).max(40),
  channel: z.string().trim().regex(/^[a-z0-9_]{1,40}$/, "Elige una forma de pago."),
  // Nombre de persona: letras, espacios, apóstrofo, guion y punto (mismo filtro que el formulario).
  customerName: z.string().trim().min(2, "Falta el nombre del cliente.").max(80).regex(PERSON_NAME_REGEX, "El nombre solo puede llevar letras."),
  customerPhone: z.string().regex(E164_REGEX, "Falta un teléfono válido con código de país."),
  // Quien recibe, si no es quien compra. Si viene uno, tienen que venir los dos.
  recipientName: z.string().trim().min(2, "Falta el nombre de quien recibe.").max(80).regex(PERSON_NAME_REGEX, "El nombre de quien recibe solo puede llevar letras.").optional(),
  recipientPhone: z.string().regex(E164_REGEX, "Falta un teléfono válido de quien recibe.").optional(),
  recipientIdType: z.enum(["CU_ID", "PASSPORT", "OTHER"]).optional(),
  recipientIdNumber: z.string().trim().max(30).optional(),
  customerEmail: z.string().email("Falta un correo válido.").max(254),
  // Documento de quien compra y recibe. En el carrito web es obligatorio si recibe él mismo (createOrder); en pedidos manuales y
  // de socios es opcional.
  customerIdType: z.enum(["CU_ID", "PASSPORT", "OTHER"]).optional(),
  customerIdNumber: z.string().trim().max(30).optional(),
  // Topes de tamaño en todo lo que escribe el cliente: es una ruta pública. Sin ellos un pedido podía traer miles de líneas,
  // una dirección o unas opciones de cualquier tamaño (se guardan en el pedido y salen en correos y PDF), o una cantidad
  // mayor que la columna Int en un producto "disponible siempre" (500 en vez de un aviso). La API de socios ya tenía topes.
  // Dirección y provincia: obligatorias salvo que el cliente recoja en un punto de venta (se comprueba en placeOrder).
  shippingAddress: z.string().min(1, "Falta la dirección.").max(500, "La dirección puede tener hasta 500 caracteres.").optional(),
  shippingProvinceId: z.string().min(1, "Falta la provincia.").max(40).optional(),
  // Tiendas con puntos de venta: de cuál sale el pedido y si el cliente recoge o quiere entrega.
  pointId: z.string().min(1).max(40).optional(),
  fulfillment: z.enum(["PICKUP", "DELIVERY"]).optional(),
  shippingMunicipalityId: z.string().max(40).optional(),
  tableNumber: z.number().int().positive().max(100000).optional(),
  items: z
    .array(
      z.object({
        productId: z.string().min(1).max(40),
        quantity: z.number().int().positive().max(99999, "La cantidad de un producto puede ser hasta 99 999."),
        // Lo que eligió el cliente en el producto ({ "Punto": "Tres cuartos", "Extras": ["Queso", "Bacon"] }): texto, número,
        // sí/no o una lista corta. Nunca objetos anidados (OrderDetailModal y el PDF los muestran como texto).
        selectedOptions: z
          .record(
            z.string().max(60),
            z.union([z.string().max(200), z.number(), z.boolean(), z.null(), z.array(z.union([z.string().max(200), z.number()])).max(30)])
          )
          .refine((o) => Object.keys(o).length <= 20, "Un producto puede llevar hasta 20 opciones.")
          .optional(),
        // Bloque 52: talla elegida, solo si el producto tiene Product.sizes
        // cargadas — validado contra esa lista más abajo (nunca se confía en
        // que el string que manda el cliente sea una talla real del producto).
        size: z.string().max(100).optional(),
      })
    )
    .min(1, "El pedido necesita al menos un producto")
    .max(100, "Un pedido puede tener hasta 100 productos distintos."),
  // Bloque 52: código de descuento del vendedor aplicado en el carrito —
  // opcional, se revalida por completo acá (nunca se confía en el monto que
  // pudo haber mostrado el preview de /discount-codes/validate).
  discountCode: z.string().trim().max(60).optional(),
  // Código del agente de ventas que atendió al cliente (opcional). No da descuento: solo ata el pedido a ese agente.
  agentCode: z.string().trim().max(30).optional(),
  // Puntos del programa de la tienda que el cliente quiere usar. Solo la cantidad: el valor y los topes los calcula el servidor.
  loyaltyPoints: z.number().int().min(1).max(10_000_000).optional(),
  // Zona horaria, pantalla e idioma que informa el navegador; solo lo ve el admin (lib/orderRequestInfo.js).
  clientInfo: clientInfoSchema,
});

// `whose`: "de quien recibe" o "tuyo", para que el aviso diga de quién es el documento.
function assertValidId(type, number, whose) {
  if (!String(number ?? "").trim()) throw new AppError(`Falta el número del documento de identidad ${whose} (carné o pasaporte): va en la factura.`, 400);
  if (!type || !isValidIdNumber(type, number)) {
    throw new AppError(
      type === "CU_ID"
        ? `El carné de identidad ${whose} no es válido: son 11 números y los 6 primeros, la fecha de nacimiento.`
        : `Escribe un documento de identidad ${whose} válido (6 a 20 letras o números).`,
      400
    );
  }
}

// La factura necesita el documento de quien recibe el pedido: si recibe otra persona, el suyo (con su nombre y teléfono, los tres
// juntos); si recibe quien compra, el de quien compra. Sin él no se crea el pedido: la tienda no tendría que pedirlo después.
// `self`: cómo se nombra a quien compra en el aviso ("tuyo" en el carrito, "del cliente" cuando lo registra la tienda).
export function assertOrderIdentity(data, { self = "tuyo" } = {}) {
  if (data.recipientName || data.recipientPhone || data.recipientIdNumber) {
    if (!data.recipientName || !data.recipientPhone) throw new AppError("Completa el nombre y el teléfono de quien recibe.", 400);
    assertValidId(data.recipientIdType, data.recipientIdNumber, "de quien recibe");
    data.customerIdType = undefined;
    data.customerIdNumber = undefined;
  } else {
    assertValidId(data.customerIdType, data.customerIdNumber, self);
  }
}

// En el pedido se guarda en mayúsculas (COD, ONLINE, CASH, TABLE...), como siempre.
export const channelFor = (code) => code.toUpperCase();

// Sin Stripe/PayPal ni ninguna pasarela: el pago se coordina siempre directo
// entre cliente y vendedor (contra entrega, en línea con la tienda, o
// efectivo). Esta ruta solo registra el pedido, nunca cobra nada.
export async function createOrder(req, res) {
  // Cliente y vendedor son cuentas separadas (lib/accountRealm.js): con la sesión de una cuenta de negocio (vendedor,
  // personal, socio o admin) no se compra. Va antes de revisar el formulario para que el aviso sea este y no "faltan datos".
  // Así un pedido nunca queda a nombre de una cuenta que no es de cliente.
  const sessionUser = await resolveSessionUser(req);
  if (sessionUser && sessionUser.role !== "CUSTOMER") {
    throw new AppError("Estás con una cuenta de vendedor o de administración. Para comprar, cierra sesión y entra con tu cuenta de cliente.", 403, { notCustomer: true });
  }
  const data = createOrderSchema.parse(req.body);
  assertOrderIdentity(data);

  // Autenticación opcional: si viene una sesión viva, asocia el pedido al cliente (ver resolveSessionUser: el token
  // de reto 2FA o el de una sesión cerrada no cuentan, así nadie gasta puntos ajenos sin el segundo factor).
  const customerId = sessionUser?.id;

  const order = await placeOrder(data, { customerId, requestInfo: captureOrderRequest(req, data.clientInfo, "WEB") });
  // Al cliente no se le manda quién registró el pedido ni el id interno del agente.
  const { createdByUserId: _by, agentId: _agent, salesAgentMembershipId: _membership, agentCommissionRule: _rule, ...publicOrder } = order;
  // Hasta cuándo espera la tienda antes de que el sistema cierre solo el pedido (se le dice al cliente).
  const autoCancelAt = projectedAutoCancelAt(order, await getOrderFollowUpPolicy());
  res.status(201).json({ order: { ...publicOrder, autoCancelAt } });
}

// Bloque 300: el registro del pedido vive aquí para que la web de Baznova y la API de socios
// (POST /partner/v1/orders) pasen por exactamente las mismas reglas, avisos y descuentos.
// Envío de un pedido (ver lib/shipping.js). Completa el envío de cada línea en `orderItems` (solo con envío por producto)
// y devuelve los campos del pedido. Se usa al crearlo y al cambiar sus productos: siempre con la configuración actual.
async function applyShipping(vendor, orderItems, productById, zone) {
  // Recoge en un punto: no hay envío que cobrar.
  if (zone === "PICKUP") {
    for (const item of orderItems) Object.assign(item, { shippingMode: null, shippingAmount: null, shippingCurrency: null });
    return { shippingFees: Prisma.DbNull, shippingCoordinate: false, shippingSource: "PICKUP", shippingZone: null };
  }
  const shipping = computeShipping({
    vendor,
    items: orderItems.map((i) => ({ productId: i.productId, quantity: i.quantity, product: productById[i.productId] })),
    zone,
  });
  shipping.lines.forEach((line, idx) => {
    orderItems[idx].shippingMode = shipping.source === "PRODUCT" ? line.mode : null;
    orderItems[idx].shippingAmount = shipping.source === "PRODUCT" ? line.amount : null;
    orderItems[idx].shippingCurrency = shipping.source === "PRODUCT" ? line.currency : null;
  });
  return {
    shippingFees: shipping.fees.length ? shipping.fees : Prisma.DbNull,
    shippingCoordinate: shipping.coordinate,
    shippingSource: shipping.source,
    shippingZone: shipping.zone,
  };
}

// Con puntos de venta, el envío sale del punto del pedido (lib/salePointOrder.js).
async function applyPointShipping(vendor, sale, orderItems, provinceId) {
  const how = pointShipping(vendor, sale.point, sale.fulfillment, provinceId);
  return how.pickup
    ? applyShipping(vendor, orderItems, sale.productById, "PICKUP")
    : applyShipping(how.vendor, orderItems, sale.productById, how.zone);
}

// Provincia desde donde envía la tienda: la que eligió en su configuración, o la de su primera ubicación.
async function vendorZone(vendorId, provinceId) {
  const v = await prisma.vendor.findUnique({ where: { id: vendorId }, select: { shippingOriginProvinceId: true } });
  const origin = v?.shippingOriginProvinceId ?? (await prisma.vendorLocation.findFirst({ where: { vendorId, provinceId: { not: null } }, select: { provinceId: true } }))?.provinceId;
  return shippingZone(origin, provinceId);
}

// POST /orders/shipping-quote: el envío que se cobraría por este carrito, calculado igual que al crear el pedido
// (carrito y checkout lo muestran con esto, nunca con un cálculo propio). Sin provincia, el fijo queda "pending".
// Mismos topes que createOrderSchema: con 999 un carrito de 1000 unidades de un producto "disponible siempre" se podía
// pedir pero no cotizar.
const shippingQuoteSchema = z.object({
  vendorId: z.string().min(1).max(40),
  provinceId: z.string().min(1).max(40).nullish(),
  pointId: z.string().min(1).max(40).nullish(),
  fulfillment: z.enum(["PICKUP", "DELIVERY"]).nullish(),
  items: z.array(z.object({ productId: z.string().min(1).max(40), quantity: z.number().int().min(1).max(99999) })).min(1).max(100),
});

export async function quoteShipping(req, res) {
  const data = shippingQuoteSchema.parse(req.body);
  const vendor = await prisma.vendor.findUnique({ where: { id: data.vendorId } });
  if (!vendor || vendor.isBlocked || vendor.status !== "ACTIVE") throw new AppError("Tienda no encontrada.", 404);
  const products = await prisma.product.findMany({ where: { id: { in: data.items.map((i) => i.productId) }, vendorId: vendor.id } });
  const productById = Object.fromEntries(products.map((p) => [p.id, p]));
  const items = data.items.filter((i) => productById[i.productId]).map((i) => ({ productId: i.productId, quantity: i.quantity, product: productById[i.productId] }));
  // La cotización no valida existencias ni cobertura (eso lo hace el pedido): solo de dónde sale el envío.
  const sale = data.pointId
    ? await resolveOrderPoint({ vendorId: vendor.id, products, items, pointId: data.pointId }).catch(() => null)
    : null;
  if (sale && data.fulfillment === "PICKUP") {
    return res.json({ shipping: { source: "PICKUP", zone: null, mode: null, storeFee: null, lines: [], fees: [], coordinate: false, pending: false } });
  }
  const how = sale ? pointShipping(vendor, sale.point, "DELIVERY", data.provinceId ?? null) : { vendor, zone: await vendorZone(vendor.id, data.provinceId ?? null) };
  const shipping = computeShipping({ vendor: how.vendor, items: sale ? items.map((i) => ({ ...i, product: sale.productById[i.productId] })) : items, zone: how.zone });
  res.json({ shipping });
}

// requestInfo: IP y dispositivo de la solicitud (captureOrderRequest), guardados aparte para el admin.
// `source`: WEB (compra del cliente), MANUAL (la tienda lo registró) o AGENT (lo propuso un agente y la tienda lo aprobó). Los dos
// últimos no avisan a la tienda de un pedido nuevo: quien los crea o aprueba ya lo sabe. `agentOverride`: el agente que atendió
// la venta cuando lo decide la tienda; si no, se usa el código que escribió el cliente (`data.agentCode`).
export async function placeOrder(data, { customerId, partnerId = null, idempotencyKey = null, requestInfo = null, source = "WEB", createdByUserId = null, agentOverride = null, salesAgentOverride = null } = {}) {
  const vendor = await prisma.vendor.findUnique({ where: { id: data.vendorId } });
  if (!vendor || vendor.isBlocked || vendor.status !== "ACTIVE") throw new AppError("Tienda no encontrada.", 404);
  let agent = agentOverride;
  // Pedido creado por un agente de ventas con cuenta propia (con permiso de la tienda): ya viene con su acuerdo.
  let salesAgent = salesAgentOverride;
  if (salesAgent) agent = { id: null, code: salesAgent.code, name: salesAgent.name };
  // Agente de ventas con cuenta propia: su código vale en cualquier tienda que lo aprobó. No toca al equipo de la tienda (agentId).
  if (!agent && data.agentCode?.trim()) {
    agent = await findAgentByCode(data.vendorId, data.agentCode);
    if (!agent) {
      salesAgent = await findSalesAgentByCode(data.vendorId, data.agentCode);
      if (salesAgent) agent = { id: null, code: salesAgent.code, name: salesAgent.name };
    }
    if (!agent) throw new AppError("Ese código de agente no existe en esta tienda. Revísalo o déjalo en blanco.", 400, { agentCode: "invalid" });
  }
  // Cobro del plan atrasado: la tienda se ve, pero no recibe pedidos nuevos hasta pagar (planBilling.service.js).
  await assertVendorAcceptsOrders(vendor);

  const pickup = data.fulfillment === "PICKUP";
  // La tienda pausó los pedidos con entrega (VendorSettings > Cobertura). Solo frena los del cliente en la web: la tienda sigue
  // pudiendo registrar a mano un pedido con entrega, y recoger en un punto no se toca.
  if (!pickup && source === "WEB" && vendor.deliveryPausedAt) {
    throw new AppError("Esta tienda pausó los pedidos con entrega por ahora." + (vendor.deliveryPausedNote ? ` ${vendor.deliveryPausedNote}` : " Vuelve más tarde."), 409, { deliveryPaused: true });
  }
  if (!pickup && !data.shippingAddress) throw new AppError("Falta la dirección.", 400);
  if (!pickup && !data.shippingProvinceId) throw new AppError("Falta la provincia.", 400);

  // Bloque 206 (pedido explícito): Checkout.jsx ya filtra el desplegable de
  // provincias/países a la cobertura que el vendedor configuró, pero un
  // llamado directo a la API podía mandar cualquier provincia igual — acá
  // se hace cumplir de verdad. Cada eje (provincia cubana / país) solo
  // restringe si el vendedor configuró algo en ESE eje — sin nada
  // configurado, sin restricción (mismo criterio que ya usa el frontend).
  if (data.shippingProvinceId && !pickup) {
    const province = await prisma.province.findUnique({ where: { id: data.shippingProvinceId } });
    if (!province) throw new AppError("La provincia/estado indicado no existe.", 400);

    const [vendorLocations, vendorDeliveryCountries] = await Promise.all([
      prisma.vendorLocation.findMany({ where: { vendorId: data.vendorId }, select: { provinceId: true, countryId: true, municipalityId: true } }),
      prisma.vendorDeliveryCountry.findMany({ where: { vendorId: data.vendorId }, select: { countryId: true } }),
    ]);

    const configuredProvinceIds = new Set(vendorLocations.map((l) => l.provinceId).filter(Boolean));
    // Un país queda "configurado" si aparece en cualquiera de las dos
    // fuentes — VendorLocation modela tanto zonas de Cuba (provinceId) como
    // locales fuera de Cuba (countryId + stateOther), VendorDeliveryCountry
    // es la lista aparte de países enteros a los que se hace envíos.
    const configuredCountryIds = new Set([
      ...vendorDeliveryCountries.map((d) => d.countryId),
      ...vendorLocations.map((l) => l.countryId).filter(Boolean),
    ]);

    // Mismo criterio que el checkout: si la tienda eligió provincias o estados en ese país, solo esos; si no eligió ninguno,
    // todo el país. Antes los estados no se comprobaban: una tienda que solo entrega en Texas aceptaba un pedido a California.
    const provincesInCountry = await prisma.province.findMany({
      where: { id: { in: [...configuredProvinceIds] }, countryId: province.countryId ?? undefined },
      select: { id: true },
    });
    if (provincesInCountry.length > 0 && !configuredProvinceIds.has(province.id)) {
      throw new AppError(province.type === "STATE" ? "Esta tienda no entrega en el estado seleccionado." : "Esta tienda no entrega en la provincia seleccionada.", 400);
    }
    if (configuredCountryIds.size > 0 && province.countryId && !configuredCountryIds.has(province.countryId)) {
      throw new AppError("Esta tienda no entrega en el país seleccionado.", 400);
    }
    // Si la tienda limitó esa provincia a ciertos municipios, el pedido solo puede ir a uno de ellos.
    const municipalityIds = vendorLocations.filter((l) => l.provinceId === province.id && l.municipalityId).map((l) => l.municipalityId);
    const unit = province.type === "STATE" ? "la ciudad" : "el municipio";
    if (municipalityIds.length > 0 && !data.shippingMunicipalityId) {
      throw new AppError(`Elige ${unit} de entrega: esta tienda solo entrega en algunos.`, 400);
    }
    if (municipalityIds.length > 0 && !municipalityIds.includes(data.shippingMunicipalityId)) {
      throw new AppError(province.type === "STATE" ? "Esta tienda no entrega en la ciudad seleccionada." : "Esta tienda no entrega en el municipio seleccionado.", 400);
    }
    // El municipio o la ciudad tiene que ser de esa provincia o estado.
    if (data.shippingMunicipalityId) {
      const m = await prisma.municipality.findUnique({ where: { id: data.shippingMunicipalityId }, select: { provinceId: true } });
      if (!m || m.provinceId !== province.id) throw new AppError(`${unit === "la ciudad" ? "La ciudad" : "El municipio"} no pertenece a ${province.name}.`, 400);
    }
  }

  // La forma de coordinar el pago la define la tienda: no se acepta una que la tienda no ofrece.
  // Y tiene que seguir activa en la plataforma (el admin puede desactivar una forma de cobro para todas las tiendas).
  if (data.channel !== "table") {
    const active = await activeCodes("CHECKOUT_PAYMENT");
    const offered = vendor.checkoutPaymentOptions?.length ? vendor.checkoutPaymentOptions : active;
    if (!offered.includes(data.channel) || !active.includes(data.channel)) {
      throw new AppError("Esta tienda no ofrece esa forma de pago. Elige otra de las disponibles.", 400);
    }
  }

  // Un mismo producto puede venir en varias líneas (una por talla, como lo arma el carrito), pero findMany devuelve una
  // fila por producto: se comparan ids únicos. Antes un carrito con la talla S y la M del mismo producto se rechazaba siempre.
  const productIds = [...new Set(data.items.map((i) => i.productId))];
  const products = await prisma.product.findMany({ where: { id: { in: productIds } }, include: { priceTiers: true } });

  if (products.length !== productIds.length) throw new AppError("Uno o más productos ya no están disponibles.", 400);
  // Un producto pausado, oculto de la tienda o fuera del cupo del plan no se puede pedir aunque
  // alguien conozca su id (antes solo se comprobaba que existiera).
  if (products.some((p) => !p.isActive || p.hiddenFromStore || p.overQuota)) {
    throw new AppError("Uno o más productos ya no están disponibles.", 400);
  }

  // Regla de negocio no negociable: un solo vendedor por pedido.
  const otherVendorProduct = products.find((p) => p.vendorId !== data.vendorId);
  if (otherVendorProduct) {
    throw new AppError("Todos los productos de un pedido deben ser de la misma tienda.", 400);
  }

  // Tienda con puntos de venta: el pedido sale de uno, y de él salen precio, moneda y existencias.
  const sale = await resolveOrderPoint({
    vendorId: data.vendorId, products, items: data.items, pointId: data.pointId ?? null,
    fulfillment: data.fulfillment ?? null, provinceId: pickup ? null : data.shippingProvinceId,
  });
  const productById = sale?.productById ?? Object.fromEntries(products.map((p) => [p.id, p]));

  // Bloque 52: si el producto tiene tallas cargadas, el cliente TIENE que
  // elegir una de las reales (nunca se confía en el string que manda el
  // body) — si no tiene tallas, cualquier `size` que haya mandado se ignora.
  for (const i of data.items) {
    const product = productById[i.productId];
    if (product.sizes.length > 0 && !product.sizes.includes(i.size)) {
      throw new AppError(`Elige una talla válida para "${product.name}".`, 400);
    }
    if (product.sizes.length === 0) i.size = undefined;
  }

  // Bloque 29: chequeo puramente informativo — NUNCA reserva ni descuenta
  // nada (el stock del producto no se toca hasta que el vendedor confirme
  // la venta, ver confirmOrderSale). Solo evita que un pedido obviamente
  // imposible (pide más de lo que hay en este instante) se registre igual;
  // como no reserva nada, dos clientes pidiendo el último ítem casi al
  // mismo tiempo pueden AMBOS pasar este chequeo y quedar como pedidos
  // Pendiente — es intencional, el vendedor decide cuál confirmar. Bloque
  // 52: si el ítem lleva talla, el disponible es el de ESA talla, no el
  // total del producto.
  // Las cantidades se suman por producto y talla antes de comparar: dos líneas del mismo producto (sin talla, o con la
  // misma talla repetida) se comparan juntas contra lo disponible, no cada una por separado contra el total.
  const requestedByLine = new Map();
  for (const i of data.items) {
    const key = `${i.productId}|${i.size ?? ""}`;
    const prev = requestedByLine.get(key);
    requestedByLine.set(key, { productId: i.productId, size: i.size, quantity: (prev?.quantity ?? 0) + i.quantity });
  }
  const quickCheck = [...requestedByLine.values()]
    .map((i) => {
      const product = productById[i.productId];
      // Bloque 56: "disponible siempre" — nunca entra a este chequeo, sin
      // importar qué tenga guardado en `stock` (no se le lleva seguimiento).
      if (product.unlimitedStock) return null;
      const available = i.size ? Number(product.sizeStock?.[i.size] ?? 0) : product.stock;
      return { productId: i.productId, requested: i.quantity, available, name: product.name, size: i.size ?? null };
    })
    .filter((i) => i && i.requested > i.available);
  if (quickCheck.length > 0) {
    throw new AppError("Algunos productos ya no tienen suficiente stock.", 409, { insufficientStock: quickCheck });
  }

  // El precio se toma del producto en DB (no del cliente) para evitar
  // manipulación. Bloque 55: si el producto tiene precios por cantidad
  // (mayoreo), acá se resuelve el precio POR UNIDAD real según la cantidad
  // pedida — nunca el precio de 1 unidad a secas ni uno que mande el cliente.
  // Comisión del agente: el porcentaje que la tienda le definió a esa persona (de lo que vende con su código). Sin porcentaje
  // definido (usuarios anteriores) sigue valiendo la comisión de cada producto.
  // Un agente de ventas con cuenta propia (agent.id nulo) no usa las reglas del equipo: su comisión es la del acuerdo, congelada en el pedido.
  const agentPercent = agent?.id ? (await prisma.vendorStaff.findUnique({ where: { id: agent.id }, select: { commissionPercent: true } }))?.commissionPercent : null;
  const ruleFor = (product) => (agent?.id ? ruleForAgent(agentPercent, product) : null);
  const orderItems = data.items.map((i) => {
    const product = productById[i.productId];
    return {
      productId: i.productId,
      name: product.name,
      price: resolveUnitPrice(product.price, product.priceTiers, i.quantity),
      currency: product.currency,
      quantity: i.quantity,
      selectedOptions: i.selectedOptions ?? null,
      size: i.size ?? null,
      // Con agente, su porcentaje tal como está hoy queda guardado en la línea: cambiarlo después no toca esta venta.
      ...(ruleFor(product) ? { commissionRule: ruleFor(product) } : {}),
    };
  });
  const subtotal = orderItems.reduce((sum, i) => sum + Number(i.price) * i.quantity, 0);

  // Envío (ver lib/shipping.js): aparte de `total`, que sigue siendo solo productos. Se calcula aquí con los datos
  // guardados de la tienda y los productos, nunca con lo que mande el cliente.
  const shippingData = sale
    ? await applyPointShipping(vendor, sale, orderItems, data.shippingProvinceId)
    : await applyShipping(vendor, orderItems, productById, await vendorZone(data.vendorId, data.shippingProvinceId));
  const delivery = sale?.fulfillment === "PICKUP"
    ? { shippingAddress: pickupAddress(sale.point), shippingProvinceId: sale.point.provinceId, shippingMunicipalityId: sale.point.municipalityId }
    : { shippingAddress: data.shippingAddress, shippingProvinceId: data.shippingProvinceId, shippingMunicipalityId: data.shippingMunicipalityId };

  // Bloque 29: ya NO se descuenta stock acá — el pedido queda registrado
  // como NEW ("Pendiente") sin tocar Product.stock. El descuento real recién
  // pasa cuando el vendedor confirma la venta desde su panel
  // (confirmOrderSale, más abajo), que sí usa la misma transacción atómica
  // con updateMany+WHERE stock>=cantidad que antes vivía acá. Esto es
  // justamente lo que evita el bug original: dos clientes pidiendo el
  // último ítem casi a la vez ya no compiten por decrementar la misma fila
  // al crear el pedido — ambos pedidos se crean igual, y es el vendedor
  // quien decide cuál confirmar cuando efectivamente le queda stock.
  //
  // Bloque 52: si viene un código de descuento, se revalida acá adentro
  // (nunca se confía en el preview de /discount-codes/validate) y se
  // reclama un uso de forma atómica (updateMany con WHERE usesCount<maxUses)
  // dentro de la MISMA transacción que crea el pedido — si el reclamo falla
  // (otro cliente agotó el cupo justo antes), toda la transacción se aborta
  // y el pedido no llega a crearse, en vez de quedar "confirmado" sin
  // descuento aplicado de verdad.
  const order = await prisma.$transaction(async (tx) => {
    let discountCodeId = null;
    let discountAmount = null;
    let total = subtotal;

    if (data.discountCode) {
      const resolved = await resolveDiscountForOrder(tx, { vendorId: data.vendorId, code: data.discountCode, items: orderItems });
      const claim = await tx.discountCode.updateMany({
        where: {
          id: resolved.discountCode.id,
          active: true,
          ...(resolved.discountCode.maxUses != null ? { usesCount: { lt: resolved.discountCode.maxUses } } : {}),
        },
        data: { usesCount: { increment: 1 } },
      });
      if (claim.count === 0) throw new AppError("Este código de descuento ya alcanzó su límite de usos.", 409);

      discountCodeId = resolved.discountCode.id;
      discountAmount = resolved.discountAmount;
      total = subtotal - discountAmount;
    }

    // Puntos: se descuentan del saldo aquí mismo; si algo falla después, la transacción entera se deshace y el saldo vuelve.
    const redemption = await redeemForOrder(tx, { vendor, customerId, requestedPoints: data.loyaltyPoints, payable: total, items: orderItems });
    if (redemption) total = Math.max(0, total - redemption.discount);

    const created = await tx.order.create({
      data: {
        code: `Z-${Date.now().toString(36).toUpperCase()}${Math.random().toString(36).slice(2, 4).toUpperCase()}`,
        vendorId: data.vendorId,
        customerId,
        customerName: data.customerName,
        customerPhone: data.customerPhone,
        customerEmail: data.customerEmail,
        customerIdType: data.customerIdNumber ? data.customerIdType ?? null : null,
        customerIdNumber: data.customerIdNumber ? data.customerIdNumber.replace(/\s+/g, "").toUpperCase() : null,
        recipientName: data.recipientName ?? null,
        recipientPhone: data.recipientName ? data.recipientPhone : null,
        recipientIdType: data.recipientName ? data.recipientIdType : null,
        recipientIdNumber: data.recipientName ? data.recipientIdNumber.replace(/\s+/g, "").toUpperCase() : null,
        ...delivery,
        pointId: sale?.point.pointId ?? null,
        pointName: sale?.point.name ?? null,
        fulfillment: sale?.fulfillment ?? null,
        channel: channelFor(data.channel),
        // Se toma del vendedor server-side (nunca del body del cliente) para
        // que no se pueda falsear qué canal de aviso usó el pedido.
        notificationChannel: vendor.orderDestination === "WHATSAPP" ? "BOTH" : vendor.orderDestination,
        tableNumber: data.tableNumber,
        partnerId,
        idempotencyKey,
        source,
        createdByUserId,
        agentId: agent?.id ?? null,
        agentCode: agent?.code ?? null,
        agentName: agent?.name ?? null,
        ...(salesAgent ? { salesAgentMembershipId: salesAgent.membershipId, agentCommissionRule: salesAgent.rule } : {}),
        ...(requestInfo ? { requestInfo: { create: requestInfo } } : {}),
        total,
        discountCodeId,
        discountAmount,
        loyaltyPointsRedeemed: redemption?.points ?? null,
        loyaltyDiscount: redemption?.discount ?? null,
        ...shippingData,
        // Lo que la tienda tenía publicado al pedir: un cambio posterior no afecta a este pedido.
        storePolicy: policySnapshot(vendor) ?? undefined,
        items: { create: orderItems },
      },
      include: {
        // Bloque 231: product.images acá alimenta la foto de cada artículo
        // en orderConfirmationEmail (ver itemsTable, templates/_shared.js).
        items: { include: { product: { select: { images: true } } } },
        vendor: { select: { companyName: true, whatsapp: true, orderDestination: true, logoUrl: true } },
      },
    });
    await recordRedemption(tx, redemption, created);
    return created;
  });

  await recordOrderEvent(order.id, "CREATED");
  await upsertVendorCustomer(order.vendorId, { name: order.customerName, phone: order.customerPhone, email: order.customerEmail });

  // Confirmación al cliente — best-effort, nunca bloquea ni revierte el pedido.
  await sendOrderConfirmationEmail(order);

  // Bloque 231 (pedido explícito — "cuando un cliente envía un pedido se
  // debe llegar y notificar en tiempo real en el panel del vendedor, y de
  // no estar logeado se debe notificar vía email al admin del nuevo pedido
  // y de su estado"): antes un pedido normal (no de mesa) nunca generaba
  // ninguna VendorNotification — solo los pedidos de mesa tenían aviso
  // propio (NewOrderPopup.jsx). La campanita del vendedor (VendorNotificationBell.jsx)
  // ya poll-ea /vendors/me/notifications cada 20s, así que basta con crear
  // la fila acá para que aparezca sola; el popup+sonido en vivo los detecta
  // por separado desde NewRegularOrderPopup.jsx (poll de /orders/me).
  // Aviso a la tienda y al cliente con el mismo resumen (total en la moneda del pedido, productos, quién recibe y dónde).
  // Las líneas se separan con saltos: el aviso del teléfono las muestra una debajo de otra.
  const notice = await orderNoticeDetail(order);
  // Un pedido registrado por la tienda o aprobado por ella no le avisa a la propia tienda de que llegó un pedido nuevo.
  if (source === "WEB") await prisma.vendorNotification.create({
    data: {
      vendorId: order.vendorId,
      type: "NEW_ORDER",
      refCode: order.code,
      title: `Pedido nuevo · ${notice.total}`,
      body: [
        `${order.code} · ${order.customerName ?? "Un cliente"}`,
        itemsLine(order.items),
        notice.point && `Punto de venta: ${notice.point}`,
        order.agentName && `Vinculado a su agente de ventas: ${order.agentName}${order.agentCode ? ` (${order.agentCode})` : ""}`,
        [notice.pickup ?? (notice.place && `Entrega: ${notice.place}`), notice.recipient && `Recibe: ${notice.recipient.name}`].filter(Boolean).join(" · "),
        `Envío: ${notice.shipping}`,
      ]
        .filter(Boolean)
        .join("\n"),
    },
  });
  // Pedido con el código de un agente que solo ve lo suyo: se le avisa a él (panel, WhatsApp y, si no llega, correo).
  if (order.agentId && source !== "AGENT") void notifyAgentOfOrder(order.id);
  if (salesAgent) void notifySalesAgentOfOrder(order.id, salesAgent).catch((err) => console.error("[agentes] aviso de pedido:", err?.message ?? err));
  if (customerId) {
    void notifyUsers([customerId], {
      category: "order_status",
      app: "CLIENT",
      title: `Pedido recibido · ${order.vendor?.companyName ?? "la tienda"}`,
      body: [`${order.code} · ${notice.total}`, itemsLine(order.items), "Te avisamos cuando la tienda lo confirme."].filter(Boolean).join("\n"),
      url: "/cuenta/panel?tab=orders",
      tag: `order-${order.code}`,
      detail: { ...notice, audience: "customer" },
    }).catch(() => {});
  }
  // Aviso por correo a la TIENDA (no al administrador): llega al correo de la tienda si ella lo tiene activado
  // en su configuración. Best-effort, nunca bloquea ni revierte el pedido.
  const partner = partnerId ? await prisma.partner.findUnique({ where: { id: partnerId }, select: { name: true } }) : null;
  if (source === "WEB") await sendNewOrderVendorEmail(order, { partnerName: partner?.name }).catch(() => {});

  // Solo se registra si el pedido se hizo logueado — un pedido de invitado no
  // tiene ningún User al que atarle la fila de ActivityLog.
  if (customerId) {
    logActivity({
      actorId: customerId,
      actorRole: "CUSTOMER",
      vendorId: order.vendorId,
      action: "order_placed",
      description: `Hizo un pedido en "${order.vendor.companyName}"`,
      meta: { orderId: order.id, code: order.code },
    });
  }

  return order;
}

// --- Panel de vendedor -------------------------------------------------

// Filtros y páginas de GET /orders/me. Sin parámetros responde lo mismo que siempre (los 50 más recientes de cada lista),
// que es lo que sondean cada 8 s el panel y el aviso de pedido nuevo. Con ellos la búsqueda y los enlaces de los avisos ya
// no dependen de que el pedido esté entre esos 50: antes un pedido más viejo terminaba en "No hay pedidos que coincidan".
//   q             nombre, correo, teléfono o número del pedido; en mesas, nombre del cliente, mesa o número (#123).
//                 Cada palabra tiene que aparecer en algún campo, igual que el buscador del panel.
//   status        NEW (pendientes), SOLD (vendidos) o CANCELLED (anulados): los mismos grupos que statusBucket del panel.
//   channel       forma de cobro del pedido (COD, ONLINE...) o TABLE para ver solo los de mesa.
//   ordersBefore  id del último pedido recibido: trae los 50 siguientes (más viejos). Lo mismo tablesBefore para mesas.
//                 Con alguno de los dos es una página: la lista sin cursor no se vuelve a mandar (ya se terminó).
//   include       id de un pedido o pedido de mesa que tiene que venir aunque quede fuera de la página o del filtro
//                 (enlace ?ver= de un aviso o del buscador global). Llega en la primera respuesta; si el panel lo sigue
//                 mandando en las páginas, ahí se salta, porque ya lo tiene. Sin él en las páginas hay que quitar repetidos.
const ORDERS_PAGE_SIZE = 50;
const ORDER_LIST_INCLUDE = { items: { include: { units: { select: { code: true, status: true }, orderBy: { createdAt: "asc" } } } }, events: { orderBy: { createdAt: "asc" } }, discountCode: { select: { code: true } } };
const listMyOrdersQuerySchema = z.object({
  q: z.string().trim().max(80).optional(),
  status: z.enum(["all", "NEW", "SOLD", "CANCELLED"]).optional(),
  channel: z.string().trim().regex(/^[A-Za-z0-9_]{1,40}$/).optional(),
  ordersBefore: z.string().min(1).max(40).optional(),
  tablesBefore: z.string().min(1).max(40).optional(),
  include: z.string().min(1).max(40).optional(),
});

// Hasta 6 palabras: más no afinan la búsqueda y cada una suma condiciones a la consulta.
const searchWords = (q) => (q ?? "").toLowerCase().split(/\s+/).filter(Boolean).slice(0, 6);
const textMatch = (word) => ({ contains: word, mode: "insensitive" });

function orderWordWhere(word) {
  return { OR: [{ code: textMatch(word) }, { customerName: textMatch(word) }, { customerEmail: textMatch(word) }, { customerPhone: textMatch(word) }] };
}

const ORDER_STATUS_WHERE = { NEW: { status: "NEW" }, CANCELLED: { status: "CANCELLED" }, SOLD: { status: { notIn: ["NEW", "CANCELLED"] } } };

// Pedidos de mesa en SQL y no con Prisma: el panel busca los números por pedazos ("12" encuentra el #123 y la Mesa 12) y
// Prisma no puede buscar texto dentro de un número. Comparar exacto devolvía menos que el buscador de siempre.
// Cada palabra se busca en lo mismo que muestra el panel: "Mesa 4" (o el nombre que le puso la tienda), el cliente y "#123".
const likePattern = (word) => `%${word.replace(/[\\%_]/g, "\\$&")}%`;
function tableWordSql(word) {
  const like = likePattern(word);
  const or = [Prisma.sql`o."customerName" ILIKE ${like}`, Prisma.sql`t.label ILIKE ${like}`];
  const number = /^(#?)(\d{1,9})$/.exec(word);
  if (number) {
    // "#12" solo puede ser el comienzo de un número de pedido; "12" puede estar en cualquier parte del número o de "Mesa 12".
    if (number[1]) or.push(Prisma.sql`CAST(o."orderNumber" AS TEXT) LIKE ${`${number[2]}%`}`);
    else or.push(Prisma.sql`CAST(o."orderNumber" AS TEXT) LIKE ${like}`, Prisma.sql`(t.label IS NULL AND CAST(t."tableNumber" AS TEXT) LIKE ${like})`);
  }
  if ("mesa".includes(word)) or.push(Prisma.sql`t.label IS NULL`);
  return Prisma.sql`(${Prisma.join(or, " OR ")})`;
}
// Igual que statusBucket en VendorOrders.jsx: un pedido de mesa anulado se queda en RECEIVED, por eso se mira cancelledAt primero.
const TABLE_STATUS_SQL = {
  NEW: Prisma.sql`o."cancelledAt" IS NULL AND o."kitchenStatus" = 'RECEIVED'`,
  CANCELLED: Prisma.sql`o."cancelledAt" IS NOT NULL`,
  SOLD: Prisma.sql`o."cancelledAt" IS NULL AND o."kitchenStatus" <> 'RECEIVED'`,
};

// Página por (createdAt, id): con dos pedidos del mismo instante ninguno se pierde ni se repite entre páginas.
async function cursorRow(model, id, scope) {
  const row = await model.findFirst({ where: { id, ...scope }, select: { id: true, createdAt: true } });
  if (!row) throw new AppError("No encontramos desde dónde seguir la lista. Vuelve a cargar los pedidos.", 400);
  return row;
}
async function beforeCursorWhere(model, id, scope) {
  const row = await cursorRow(model, id, scope);
  return { OR: [{ createdAt: { lt: row.createdAt } }, { createdAt: row.createdAt, id: { lt: row.id } }] };
}

// Trae una página y dice desde dónde sigue (null = no hay más).
async function pageOf(model, args) {
  const rows = await model.findMany({ ...args, orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: ORDERS_PAGE_SIZE + 1 });
  const more = rows.length > ORDERS_PAGE_SIZE;
  const page = more ? rows.slice(0, ORDERS_PAGE_SIZE) : rows;
  return { page, next: more ? page[page.length - 1].id : null };
}

// La página de pedidos de mesa: el SQL elige los ids (búsqueda, estado y cursor) y Prisma trae esas filas con su mesa.
async function tableOrdersPage(vendorId, words, status, beforeId, skipId) {
  const and = [Prisma.sql`t."vendorId" = ${vendorId}`, ...words.map(tableWordSql)];
  if (status) and.push(TABLE_STATUS_SQL[status]);
  if (skipId) and.push(Prisma.sql`o.id <> ${skipId}`);
  if (beforeId) {
    const row = await cursorRow(prisma.tableOrder, beforeId, { table: { vendorId } });
    and.push(Prisma.sql`(o."createdAt" < ${row.createdAt} OR (o."createdAt" = ${row.createdAt} AND o.id < ${row.id}))`);
  }
  const found = await prisma.$queryRaw`
    SELECT o.id FROM "TableOrder" o JOIN "Table" t ON t.id = o."tableId"
    WHERE ${Prisma.join(and, " AND ")}
    ORDER BY o."createdAt" DESC, o.id DESC
    LIMIT ${ORDERS_PAGE_SIZE + 1}`;
  const more = found.length > ORDERS_PAGE_SIZE;
  const pageIds = (more ? found.slice(0, ORDERS_PAGE_SIZE) : found).map((r) => r.id);
  const rows = pageIds.length ? await prisma.tableOrder.findMany({ where: { id: { in: pageIds } }, include: { table: true } }) : [];
  const byId = new Map(rows.map((r) => [r.id, r]));
  return { page: pageIds.map((id) => byId.get(id)).filter(Boolean), next: more ? pageIds[pageIds.length - 1] : null };
}

// Lista unificada: pedidos "normales" (whatsapp/cod/transfer) + pedidos de
// mesa (si el vendedor es restaurante), ambos filtrados server-side por el
// vendorId del usuario autenticado.
export async function listMyOrders(req, res) {
  const vendor = await resolveMyVendor(req.user.id);
  const query = listMyOrdersQuerySchema.parse(req.query);
  const words = searchWords(query.q);
  const status = query.status && query.status !== "all" ? query.status : null;
  const channel = query.channel && query.channel.toLowerCase() !== "all" ? query.channel.toUpperCase() : null;
  const paging = !!(query.ordersBefore || query.tablesBefore);
  const tableScope = { table: { vendorId: vendor.id } };
  // Personal asignado a un punto: solo los pedidos de ese punto (las mesas son del principal).
  const atPoint = await staffPointOfRequest(req);
  // Agente que solo ve lo suyo: únicamente los pedidos con su código; ni mesas ni los demás pedidos de la tienda.
  const ownAgentId = await ownOrdersAgentId(req.user);
  const pointWhere = ownAgentId ? { agentId: ownAgentId, ...(atPoint ? orderWhereAtPoint(atPoint) : {}) } : atPoint ? orderWhereAtPoint(atPoint) : null;
  const seesTables = !ownAgentId && (!atPoint || atPoint.isMain);
  // El pedido del enlace ya llegó en la primera respuesta (abajo): en una página se salta para no repetirlo.
  const skipId = paging ? query.include : undefined;

  // Pedidos normales: no van si se pidió solo mesa, ni en una página que no los pidió.
  let orders = [];
  let nextOrdersBefore = null;
  if (channel !== "TABLE" && (!paging || !!query.ordersBefore)) {
    const and = [{ vendorId: vendor.id }, ...words.map(orderWordWhere), ...(pointWhere ? [pointWhere] : [])];
    if (status) and.push(ORDER_STATUS_WHERE[status]);
    if (channel) and.push({ channel });
    if (skipId) and.push({ id: { not: skipId } });
    if (query.ordersBefore) and.push(await beforeCursorWhere(prisma.order, query.ordersBefore, { vendorId: vendor.id }));
    // Nunca requestInfo (IP y dispositivo): es solo para el admin.
    const r = await pageOf(prisma.order, { where: { AND: and }, include: ORDER_LIST_INCLUDE });
    orders = r.page;
    nextOrdersBefore = r.next;
  }

  let tableOrders = [];
  let nextTablesBefore = null;
  if (seesTables && vendor.isRestaurant && (!channel || channel === "TABLE") && (!paging || !!query.tablesBefore)) {
    const r = await tableOrdersPage(vendor.id, words, status, query.tablesBefore, skipId);
    tableOrders = r.page;
    nextTablesBefore = r.next;
  }

  // El pedido de un enlace llega siempre, aunque sea más viejo que la página o no cumpla el filtro. Se agrega al final:
  // el panel ordena por fecha, y los cursores de arriba no cambian. Solo en la primera respuesta: en una página ya llegó
  // antes, y repetirlo duplicaba la fila (misma key de React) al sumar las páginas en el panel.
  if (query.include && !paging && !orders.some((o) => o.id === query.include) && !tableOrders.some((t) => t.id === query.include)) {
    const extra = await prisma.order.findFirst({ where: { AND: [{ id: query.include, vendorId: vendor.id }, ...(pointWhere ? [pointWhere] : [])] }, include: ORDER_LIST_INCLUDE });
    if (extra) orders.push(extra);
    else if (seesTables && vendor.isRestaurant) {
      const extraTable = await prisma.tableOrder.findFirst({ where: { id: query.include, ...tableScope }, include: { table: true } });
      if (extraTable) tableOrders.push(extraTable);
    }
  }

  // Provincia y municipio de entrega por nombre: el pedido guarda solo los ids, y la tienda veía únicamente la dirección escrita.
  const [provinces, municipalities] = await Promise.all([
    prisma.province.findMany({ where: { id: { in: [...new Set(orders.map((o) => o.shippingProvinceId).filter(Boolean))] } }, select: { id: true, name: true, country: { select: { name: true } } } }),
    prisma.municipality.findMany({ where: { id: { in: [...new Set(orders.map((o) => o.shippingMunicipalityId).filter(Boolean))] } }, select: { id: true, name: true } }),
  ]);
  const provinceById = new Map(provinces.map((p) => [p.id, p]));
  const municipalityById = new Map(municipalities.map((m) => [m.id, m.name]));
  const withPlace = (o) => ({
    ...o,
    provinceName: provinceById.get(o.shippingProvinceId)?.name ?? null,
    countryName: provinceById.get(o.shippingProvinceId)?.country?.name ?? null,
    municipalityName: municipalityById.get(o.shippingMunicipalityId) ?? null,
  });

  // Ventas de caja: cada una ya es un pedido; se le agregan los datos del mostrador (número, cómo se pagó, vuelto, quién cobró,
  // a qué hora estuvo lista y se recogió) para verlos en el mismo detalle.
  const posSales = await prisma.posSale.findMany({
    where: { vendorId: vendor.id, orderId: { in: orders.map((o) => o.id) } },
    select: { orderId: true, code: true, paymentMethod: true, cashReceived: true, changeGiven: true, fulfillment: true, paidAt: true, readyAt: true, pickedUpAt: true, createdById: true },
  });
  const cashierIds = [...new Set(posSales.map((s) => s.createdById))];
  const cashiers = cashierIds.length ? await prisma.user.findMany({ where: { id: { in: cashierIds } }, select: { id: true, fullName: true } }) : [];
  const cashierName = new Map(cashiers.map((u) => [u.id, u.fullName]));
  const posByOrder = new Map(
    posSales.map((s) => [
      s.orderId,
      {
        code: s.code,
        paymentMethod: s.paymentMethod,
        cashReceived: s.cashReceived != null ? Number(s.cashReceived) : null,
        change: s.changeGiven != null ? Number(s.changeGiven) : null,
        fulfillment: s.fulfillment,
        paidAt: s.paidAt,
        readyAt: s.readyAt,
        pickedUpAt: s.pickedUpAt,
        cashier: cashierName.get(s.createdById) ?? null,
      },
    ])
  );

  // Pedido sin respuesta: cuándo se cerraría solo (si nadie lo responde) y, si el sistema ya lo cerró, si se puede reactivar.
  const followUp = await getOrderFollowUpPolicy();
  const now = Date.now();
  const withFollowUp = (o) => ({
    ...o,
    autoCancelAt: projectedAutoCancelAt(o, followUp, now),
    ...(o.autoCancelledAt ? { canReactivate: !reactivateBlocker(o, now), reactivateBlockedReason: reactivateBlocker(o, now) } : {}),
  });

  res.json({
    staffPoint: atPoint ? { id: atPoint.id, name: atPoint.name } : null,
    orders: orders.map((o) => withFollowUp(withPlace(posByOrder.has(o.id) ? { ...o, pos: posByOrder.get(o.id) } : o))),
    followUpHours: followUp.enabled ? followUp.cancelHours : null,
    tableOrders: await withItemCurrencies(tableOrders, vendor.currency),
    nextOrdersBefore,
    nextTablesBefore,
  });
}

// Cancelar una venta ya confirmada también la resta de "ventas" (salesCount, lo que ordena "Más vendidos"); sin esto un
// pedido cancelado seguía contando como vendido. Nunca baja de 0 (productos con ventas anteriores a este contador).
async function revertSalesCount(tx, items) {
  for (const item of items) {
    if (!item.productId) continue;
    const r = await tx.product.updateMany({ where: { id: item.productId, salesCount: { gte: item.quantity } }, data: { salesCount: { decrement: item.quantity } } });
    if (r.count === 0) await tx.product.updateMany({ where: { id: item.productId }, data: { salesCount: 0 } });
  }
}

// Anular un pedido ya confirmado: la mercancía vuelve al punto del que salió. En el principal (o sin punto), como siempre.
// `unlimited`: productos "disponible siempre" en el principal, a los que ahí no se les lleva la cuenta.
async function restockItems(tx, order, items, unlimited) {
  const point = await extraPointOf(tx, order.pointId);
  for (const item of items) {
    if (!item.productId || unlimited.get(item.productId) === "TRACKED") continue; // con series: las unidades vuelven solas
    if (point) await returnPointStock(tx, { pointId: point.id, productId: item.productId, size: item.size, quantity: item.quantity });
    else if (unlimited.get(item.productId)) continue;
    else if (item.size) await incrementSizeStock(tx, item.productId, item.size, item.quantity);
    else await tx.product.updateMany({ where: { id: item.productId }, data: { stock: { increment: item.quantity } } });
  }
}

const updateOrderStatusSchema = z.object({
  status: z.enum(["NEW", "PREPARING", "READY", "DELIVERED", "CANCELLED"]),
  // Bloque 197 (pedido explícito — "eliminar pedido... esto se puede hacer
  // para pedidos erróneos"): solo se exige (y solo se guarda) cuando el
  // destino es CANCELLED — ver el chequeo manual más abajo, igual que
  // cancelTableOrderSchema en tables.controller.js.
  reason: z.string().trim().optional(),
});

// Los avisos de "pedido nuevo" y los de pedido sin respuesta dejan de mostrarse en la campanita cuando el pedido ya se atendió
// (confirmado, anulado o eliminado).
async function resolveNewOrderNotices(vendorId, code) {
  await resolveOrderNotices(vendorId, code);
}

// Un pedido que vino de la caja avanza también en la caja (y en la pantalla de pedidos del local). Si se anula, la venta de caja
// queda anulada y, si se cobró en efectivo, se registra la devolución como salida de caja.
async function syncPosSaleFromOrder(order, status, userId) {
  const sale = await prisma.posSale.findFirst({ where: { orderId: order.id, vendorId: order.vendorId } });
  if (!sale) return;
  const now = new Date();
  if (status === "CANCELLED") {
    await prisma.posSale.update({ where: { id: sale.id }, data: { status: "CANCELLED", fulfillment: null } });
    if (sale.paymentMethod === "CASH") {
      await prisma.cashEntry.create({ data: { vendorId: sale.vendorId, type: "WITHDRAWAL", amount: -Number(sale.total), currency: sale.currency, posSaleId: sale.id, createdById: userId, note: `Devolución venta ${sale.code} (pedido anulado)` } });
    }
    return;
  }
  const fulfillment = { PREPARING: "PREPARING", READY: "READY", DELIVERED: "PICKED_UP" }[status];
  if (!fulfillment || sale.fulfillment === fulfillment) return;
  await prisma.posSale.update({
    where: { id: sale.id },
    data: { fulfillment, ...(fulfillment === "READY" ? { readyAt: now } : {}), ...(fulfillment === "PICKED_UP" ? { pickedUpAt: now } : {}) },
  });
}

const ORDER_STATUS_ES = { NEW: "Nuevo", CONFIRMED: "Confirmado", PREPARING: "Preparando", READY: "En camino", DELIVERED: "Entregado" };

// Tienda sobre la que se actúa: la del usuario, o la del pedido cuando lo gestiona el admin desde su panel
// (adminOrders.controller.js marca req.adminOrderVendorId). Así el admin pasa por las mismas reglas de stock, ventas, puntos,
// caja y avisos que la tienda.
async function orderActorVendor(req) {
  if (req.adminOrderVendorId && req.user?.role === "ADMIN") {
    const vendor = await prisma.vendor.findUnique({ where: { id: req.adminOrderVendorId } });
    if (!vendor) throw new AppError("Tienda no encontrada.", 404);
    return vendor;
  }
  return resolveMyVendor(req.user.id);
}

export async function updateOrderStatus(req, res) {
  const vendor = await orderActorVendor(req);
  const { id } = req.params;
  const { status, reason } = updateOrderStatusSchema.parse(req.body);

  const order = await prisma.order.findUnique({ where: { id }, include: { items: true } });
  if (!order || order.vendorId !== vendor.id) throw new AppError("Pedido no encontrado.", 404);
  // Bloque 231: precio total ya vive en `order`, se reusa tal cual para el
  // correo de abajo — nunca se recalcula desde los items.

  // Bloque 197 (pedido explícito — "quiero poder agregar una función para
  // eliminar pedido, eso [en realidad] no elimina el pedido, lo marca como
  // tachado... no se elimina y sigue quedando registrado pero no marcará
  // diferencia de ventas ni inventario... esto se puede hacer para pedidos
  // erróneos"): CANCELLED es una salida APARTE del flujo normal de
  // VALID_TRANSITIONS — antes solo se podía cancelar desde NEW o PREPARING
  // (READY/DELIVERED eran terminales), pero un pedido erróneo puede
  // notarse recién después de marcarlo Listo o Entregado. Se permite desde
  // cualquier estado que no sea ya CANCELLED, sin tocar el resto del mapa
  // (nunca se puede "revivir" un pedido cancelado, ni saltarse pasos para
  // cualquier otro destino).
  const isValidTransition = status === "CANCELLED" ? order.status !== "CANCELLED" : VALID_TRANSITIONS[order.status].includes(status);
  if (!isValidTransition) {
    throw new AppError(`No se puede pasar un pedido de "${order.status}" a "${status}".`, 400);
  }
  if (status === "CANCELLED" && (!reason || reason.length < 3)) {
    throw new AppError("Escribe el motivo de la cancelación.", 400);
  }

  // Bloque 29: si el pedido YA estaba confirmado (PREPARING/READY — el stock
  // real se descontó en confirmOrderSale) y ahora se cancela, hay que
  // devolver ese stock, si no el producto queda "perdido" para siempre pese
  // a que la venta nunca se concretó. Un pedido rechazado estando todavía
  // NEW nunca llegó a descontar nada, así que no hay nada que devolver ahí.
  const shouldRestock = status === "CANCELLED" && order.status !== "NEW";

  // Bloque 56: no tiene sentido "devolver" stock de un producto que nunca le
  // llevamos la cuenta — se resuelve antes de la transacción, igual que en
  // confirmOrderSale.
  let isUnlimited = new Map();
  if (shouldRestock) {
    const restockProductIds = [...new Set(order.items.map((i) => i.productId).filter(Boolean))];
    const restockProducts = await prisma.product.findMany({ where: { id: { in: restockProductIds } }, select: { id: true, unlimitedStock: true, serialTracking: true } });
    // Un producto con series no devuelve "stock" a mano: sus unidades vuelven solas (releaseOrderUnits).
    isUnlimited = new Map(restockProducts.map((p) => [p.id, p.serialTracking ? "TRACKED" : p.unlimitedStock]));
  }

  const updated = await prisma.$transaction(async (tx) => {
    if (shouldRestock) {
      await restockItems(tx, order, order.items, isUnlimited);
      await revertSalesCount(tx, order.items);
    }
    if (status === "CANCELLED") {
      await reverseOrderLoyalty(id, tx);
      await releaseOrderUnits(tx, id);
    }
    return tx.order.update({
      where: { id },
      data: { status, ...(status === "CANCELLED" ? { cancelReason: reason.trim() } : {}) },
      // Bloque 231: items+product.images acá alimentan la tabla de
      // artículos que ahora también lleva statusUpdateEmail (antes este
      // correo no mostraba ningún artículo).
      include: {
        vendor: { select: { companyName: true, logoUrl: true } },
        items: { include: { product: { select: { images: true } } } },
      },
    });
  });

  await recordOrderEvent(id, status, status === "CANCELLED" ? reason.trim() : null);
  // Comisión del agente: entregado la acredita, anulado la devuelve.
  if (status === "DELIVERED" || status === "CANCELLED") await syncOrderCommissions(id);
  await resolveNewOrderNotices(vendor.id, order.code);
  await syncPosSaleFromOrder(order, status, req.user.id).catch((err) => console.error("[pos] no se pudo sincronizar la venta de caja", order.code, err));
  // Los puntos del programa se ganan al entregar. Si falla, el pedido igual queda entregado; se registra el error.
  if (status === "DELIVERED") {
    const earned = await awardOrderPoints(id).catch((err) => {
      console.error("[loyalty] no se pudieron sumar los puntos del pedido", order.code, err);
      return 0;
    });
    if (earned) updated.loyaltyPointsEarned = earned;
  }

  if (status !== "CANCELLED") {
    logActivity({ actorId: req.user.id, actorRole: actorRoleForVendorAction(req), vendorId: vendor.id, action: "order_status_changed", description: `Pasó el pedido ${order.code} a "${ORDER_STATUS_ES[status] ?? status}"`, meta: { orderId: id, status } });
  }
  if (status === "CANCELLED") {
    logActivity({
      actorId: req.user.id,
      actorRole: actorRoleForVendorAction(req),
      vendorId: vendor.id,
      action: "order_cancelled",
      description: `Anuló el pedido ${order.code}. Motivo: ${reason.trim()}`,
      meta: { orderId: id, reason: reason.trim() },
    });
  }

  // "Tiempo real" = disparado en el momento del cambio, no un cron/batch.
  await sendOrderStatusEmail(updated);
  if (status === "CANCELLED") await sendOrderCancelledVendorEmail(updated, { by: "STORE", reason: reason.trim() }).catch(() => {});

  res.json({ order: updated });
}

// Pedido Enviado o Recolectado que la tienda no marcó como Entregado en 48 horas (jobs/orderAutoDeliver.job.js): el sistema supone que
// ya llegó y lo marca Entregado. Hace lo mismo que cuando lo marca la tienda (comisión del agente, puntos, caja) y avisa al cliente
// y a la tienda. `quiet`: pedidos muy viejos que se cierran sin avisar a nadie (para no mandar correos de hace semanas).
export async function autoDeliverOrder(orderId, { quiet = false } = {}) {
  const claimed = await prisma.order.updateMany({ where: { id: orderId, status: "READY" }, data: { status: "DELIVERED" } });
  if (!claimed.count) return false;
  const order = await prisma.order.findUnique({
    where: { id: orderId },
    include: { vendor: { select: { companyName: true, logoUrl: true, userId: true } }, items: { include: { product: { select: { images: true } } } } },
  });
  const detail = `Marcado como entregado por el sistema: pasaron ${AUTO_DELIVER_HOURS} horas desde que ${isPickupOrder(order) ? "se recolectó" : "se envió"} y no se registró otra acción.`;
  if (quiet) await prisma.orderEvent.create({ data: { orderId, type: "DELIVERED", detail } }).catch(() => {});
  else await recordOrderEvent(orderId, "DELIVERED", detail);
  await syncOrderCommissions(orderId);
  await syncPosSaleFromOrder(order, "DELIVERED", null).catch((err) => console.error("[pos] no se pudo sincronizar la venta de caja", order.code, err));
  await awardOrderPoints(orderId).catch((err) => console.error("[loyalty] no se pudieron sumar los puntos del pedido", order.code, err));
  logActivity({ actorId: order.vendor.userId, actorRole: "VENDOR", vendorId: order.vendorId, action: "order_auto_delivered", description: `El sistema marcó como entregado el pedido ${order.code} (${AUTO_DELIVER_HOURS} horas sin cambios)`, meta: { orderId } });
  if (quiet) return true;
  // A la tienda, en su campana: qué pasó y que puede corregirlo si no se entregó.
  await prisma.vendorNotification
    .create({
      data: {
        vendorId: order.vendorId, type: "ORDER_AUTO_DELIVERED", refCode: order.code,
        title: `Pedido ${order.code} marcado como entregado`,
        body: `Pasaron ${AUTO_DELIVER_HOURS} horas desde que ${isPickupOrder(order) ? "lo marcaste como recolectado" : "lo marcaste como enviado"} y no hiciste ningún cambio, así que el sistema lo marcó como entregado. Si hubo un problema con la entrega, anula el pedido.`,
      },
    })
    .catch(() => {});
  // Al cliente, el correo de "entregado" (el aviso del teléfono ya salió con el movimiento).
  await sendOrderStatusEmail(order).catch(() => {});
  return true;
}

// La tienda retoma un pedido que el sistema cerró por falta de respuesta (normalmente porque el cliente le escribió). Vuelve a
// "Nuevo", el plazo de respuesta empieza de cero y el cliente recibe un aviso de que lo están revisando.
export async function reactivateOrder(req, res) {
  const vendor = await orderActorVendor(req);
  const order = await prisma.order.findUnique({ where: { id: req.params.id } });
  if (!order || order.vendorId !== vendor.id) throw new AppError("Pedido no encontrado.", 404);
  const updated = await reactivateAutoCancelledOrder(order);
  logActivity({ actorId: req.user.id, actorRole: actorRoleForVendorAction(req), vendorId: vendor.id, action: "order_reactivated", description: `Reactivó el pedido ${order.code}, que se había cerrado sin respuesta`, meta: { orderId: order.id } });
  res.json({ order: updated });
}

// Bloque 29: acción dedicada de "Confirmar venta" — la ÚNICA forma de pasar
// un pedido de NEW a PREPARING (ver la nota en VALID_TRANSITIONS). Acá vive
// ahora la misma transacción atómica updateMany+WHERE stock>=cantidad que
// antes corría en createOrder: si algún ítem no alcanza, se aborta TODO (el
// pedido se queda en NEW, nada de stock negativo ni confirmación parcial).
export async function confirmOrderSale(req, res) {
  const vendor = await orderActorVendor(req);
  const { id } = req.params;

  const order = await prisma.order.findUnique({ where: { id }, include: { items: true } });
  if (!order || order.vendorId !== vendor.id) throw new AppError("Pedido no encontrado.", 404);
  if (order.status !== "NEW") throw new AppError(`Este pedido ya no está pendiente (está "${order.status}").`, 400);

  // Bloque 56: "disponible siempre" — se resuelve ANTES de la transacción
  // para saber a qué ítems no hay que hacerles ningún chequeo/descuento.
  const orderProductIds = [...new Set(order.items.map((i) => i.productId).filter(Boolean))];
  const orderProducts = await prisma.product.findMany({ where: { id: { in: orderProductIds } }, select: { id: true, unlimitedStock: true, serialTracking: true } });
  const isUnlimited = new Map(orderProducts.map((p) => [p.id, p.unlimitedStock]));
  // Productos con series: cada unidad vendida se marca SOLD y el stock se recalcula (en vez de descontar un número).
  const tracked = new Set(orderProducts.filter((p) => p.serialTracking).map((p) => p.id));

  const updated = await prisma.$transaction(async (tx) => {
    // Pedido de un punto que no es el principal: las existencias salen de ese punto.
    const point = await extraPointOf(tx, order.pointId);
    for (const item of order.items) {
      if (!item.productId) continue; // producto borrado después del pedido — nada que descontar

      // Bloque 98 (pedido explícito): señal real de "ventas" para el
      // algoritmo de "Destacados" — acá, no en createOrder, porque acá es
      // donde el vendedor confirma que la venta es real (mismo momento que
      // ya descuenta stock de verdad). Cuenta SIEMPRE, incluso con
      // unlimitedStock (esos productos igual se venden, solo no se les
      // sigue el stock) — si más abajo algo falla, toda la transacción
      // (este increment incluido) se revierte junto con el resto.
      // Bloque 230 (Fase 3): misma ancla de recencia que trackProductClick
      // (products.controller.js) — una venta confirmada también cuenta como
      // actividad real reciente para el decay del ranking.
      await tx.product.updateMany({
        where: { id: item.productId },
        data: { salesCount: { increment: item.quantity }, lastActivityAt: new Date() },
      });

      if (tracked.has(item.productId)) continue;

      if (point) {
        const taken = await takePointStock(tx, { pointId: point.id, productId: item.productId, size: item.size, quantity: item.quantity });
        if (taken.ok) continue;
        throw new AppError(
          `Stock insuficiente en "${point.name}" para confirmar "${item.name}"${item.size ? ` (talla ${item.size})` : ""}: pedido ${item.quantity}, disponible ${taken.available}.`,
          409,
          { insufficientStock: [{ productId: item.productId, name: item.name, size: item.size ?? null, requested: item.quantity, available: taken.available }] }
        );
      }

      if (isUnlimited.get(item.productId)) continue; // sin seguimiento de stock — nunca bloquea la confirmación.

      // Bloque 52: si el ítem lleva talla, decrementar ESA talla (con lock de
      // fila, ver decrementSizeStock) en vez del stock general del producto.
      const ok = item.size
        ? await decrementSizeStock(tx, item.productId, item.size, item.quantity)
        : (await tx.product.updateMany({ where: { id: item.productId, stock: { gte: item.quantity } }, data: { stock: { decrement: item.quantity } } })).count > 0;

      if (!ok) {
        const fresh = await tx.product.findUnique({ where: { id: item.productId } });
        const available = item.size ? Number(fresh?.sizeStock?.[item.size] ?? 0) : fresh?.stock ?? 0;
        throw new AppError(
          `Stock insuficiente para confirmar "${item.name}"${item.size ? ` (talla ${item.size})` : ""} — pedido ${item.quantity}, disponible ${available}.`,
          409,
          { insufficientStock: [{ productId: item.productId, name: item.name, size: item.size ?? null, requested: item.quantity, available }] }
        );
      }
    }
    if (tracked.size) await sellOrderUnits(tx, order, tracked);
    return tx.order.update({
      where: { id },
      data: { status: "PREPARING" },
      include: {
        items: { include: { product: { select: { images: true } } } },
        vendor: { select: { companyName: true, logoUrl: true } },
      },
    });
  });

  // El stock de estos productos ya bajó de verdad — ver si algún OTRO
  // pedido Pendiente del mismo vendedor pidiendo alguno de ellos quedó sin
  // alcance. Es solo un aviso para que el vendedor decida (notificar al
  // cliente o dejarlo pendiente tal cual); nunca se toca ese otro pedido acá.
  await recordOrderEvent(id, "CONFIRMED");
  await resolveNewOrderNotices(vendor.id, order.code);

  const productIds = [...new Set(order.items.map((i) => i.productId).filter(Boolean))];
  const atRiskOrders = await findAtRiskSiblingOrders({ vendorId: vendor.id, excludeOrderId: id, productIds });

  await sendOrderStatusEmail(updated);

  res.json({ order: updated, atRiskOrders });
}

async function findAtRiskSiblingOrders({ vendorId, excludeOrderId, productIds }) {
  if (productIds.length === 0) return [];

  const siblingOrders = await prisma.order.findMany({
    where: { vendorId, status: "NEW", id: { not: excludeOrderId }, items: { some: { productId: { in: productIds } } } },
    include: { items: { where: { productId: { in: productIds } } } },
  });
  if (siblingOrders.length === 0) return [];

  const products = await prisma.product.findMany({ where: { id: { in: productIds } }, select: { id: true, stock: true, sizeStock: true, unlimitedStock: true } });
  const productById = new Map(products.map((p) => [p.id, p]));

  // Bloque 52: si el ítem lleva talla, lo que importa es el stock de ESA
  // talla, no el total del producto (puede sobrar en otras tallas). Bloque
  // 56: un producto "disponible siempre" nunca queda en riesgo.
  function availableFor(item) {
    const product = productById.get(item.productId);
    if (!product) return 0;
    if (product.unlimitedStock) return Infinity;
    return item.size ? Number(product.sizeStock?.[item.size] ?? 0) : product.stock;
  }

  const atRisk = [];
  for (const o of siblingOrders) {
    const shortItems = o.items
      .filter((i) => i.productId && i.quantity > availableFor(i))
      .map((i) => ({ name: i.name, requested: i.quantity, available: availableFor(i) }));
    if (shortItems.length > 0) {
      atRisk.push({ orderId: o.id, code: o.code, customerName: o.customerName, customerEmail: o.customerEmail, items: shortItems });
    }
  }
  return atRisk;
}

// Bloque 29: eliminar/modificar solo tienen sentido mientras el pedido sigue
// Pendiente (NEW) — una vez confirmado, ya movió stock real y tiene sentido
// de venta; para deshacer eso está "Rechazar/Cancelar" (que sí restituye
// stock, ver updateOrderStatus), nunca un borrado silencioso.
export async function deleteOrder(req, res) {
  const vendor = await resolveMyVendor(req.user.id);
  const { id } = req.params;

  const order = await prisma.order.findUnique({ where: { id } });
  if (!order || order.vendorId !== vendor.id) throw new AppError("Pedido no encontrado.", 404);
  if (order.status !== "NEW") throw new AppError("Solo se pueden eliminar pedidos pendientes, todavía sin confirmar.", 400);

  await reverseOrderLoyalty(id); // si el cliente pagó parte con puntos, se le devuelven
  await releaseOrderUnits(prisma, id); // las series escaneadas vuelven al almacén
  await prisma.order.delete({ where: { id } }); // OrderItem tiene onDelete: Cascade
  await resolveNewOrderNotices(vendor.id, order.code);
  res.status(204).send();
}

const updateOrderItemsSchema = z.object({
  items: z
    .array(z.object({ productId: z.string(), quantity: z.number().int().positive(), size: z.string().optional() }))
    .min(1, "El pedido necesita al menos un producto"),
});

// Reemplaza la lista completa de ítems de un pedido pendiente (el vendedor
// puede sumar/quitar/cambiar cantidades antes de confirmar la venta). El
// precio se vuelve a tomar del producto en DB en este mismo momento — nunca
// del cliente — mismo criterio anti-manipulación que createOrder.
export async function updateOrderItems(req, res) {
  const vendor = await resolveMyVendor(req.user.id);
  const { id } = req.params;
  const { items } = updateOrderItemsSchema.parse(req.body);

  const order = await prisma.order.findUnique({ where: { id } });
  if (!order || order.vendorId !== vendor.id) throw new AppError("Pedido no encontrado.", 404);
  if (order.status !== "NEW") throw new AppError("Solo se pueden modificar pedidos pendientes, todavía sin confirmar.", 400);

  const uniqueProductIds = [...new Set(items.map((i) => i.productId))];
  const products = await prisma.product.findMany({
    where: { id: { in: uniqueProductIds }, vendorId: vendor.id },
    include: { priceTiers: true },
  });
  if (products.length !== uniqueProductIds.length) throw new AppError("Uno o más productos ya no están disponibles.", 400);
  const sale = await pointOfOrder(order, products);
  const productById = sale?.productById ?? Object.fromEntries(products.map((p) => [p.id, p]));

  const orderItems = items.map((i) => {
    const product = productById[i.productId];
    return {
      productId: i.productId,
      name: product.name,
      price: resolveUnitPrice(product.price, product.priceTiers, i.quantity),
      currency: product.currency,
      quantity: i.quantity,
      size: i.size ?? null,
    };
  });
  // El descuento del código y el de los puntos ya se aplicaron al crear el pedido: se mantienen al cambiar los productos.
  // Antes el total se recalculaba sin ellos y el cliente perdía el descuento si la tienda tocaba el pedido.
  const subtotal = orderItems.reduce((sum, i) => sum + Number(i.price) * i.quantity, 0);
  const total = Math.max(0, subtotal - Number(order.discountAmount ?? 0) - Number(order.loyaltyDiscount ?? 0));
  // El envío se recalcula con los productos nuevos (un producto con envío fijo por unidad cambia con la cantidad).
  const shippingData = sale
    ? await applyPointShipping(vendor, sale, orderItems, order.shippingProvinceId)
    : await applyShipping(vendor, orderItems, productById, await vendorZone(vendor.id, order.shippingProvinceId));

  const updated = await prisma.$transaction(async (tx) => {
    await releaseOrderUnits(tx, id); // las líneas se rehacen: las series escaneadas se liberan (se asignan al confirmar)
    await tx.orderItem.deleteMany({ where: { orderId: id } });
    return tx.order.update({ where: { id }, data: { total, ...shippingData, items: { create: orderItems } }, include: { items: true } });
  });

  res.json({ order: updated });
}

// --- Emails manuales del vendedor ---------------------------------------

function monthStart() {
  const d = new Date();
  d.setDate(1);
  d.setHours(0, 0, 0, 0);
  return d;
}

async function countManualEmailsThisMonth(vendorId) {
  return prisma.emailLog.count({
    where: { vendorId, type: "MANUAL", status: "SENT", createdAt: { gte: monthStart() } },
  });
}

export async function getEmailUsage(req, res) {
  const vendor = await resolveMyVendor(req.user.id);
  // Sin correos a clientes en el plan, el tope vacío no quiere decir "sin límite": sendManualEmail rechaza todo. Antes esto
  // respondía unlimited:true y el panel podía mostrar un envío ilimitado que el servidor no deja hacer (mismo criterio que
  // planFeaturesOf, que da 0 cuando el interruptor está apagado).
  if (!(await planAllows(vendor, "allowCustomerEmails"))) {
    return res.json({ unlimited: false, used: await countManualEmailsThisMonth(vendor.id), limit: 0, allowed: false });
  }
  const limit = await getPlanLimit(vendor, "maxMonthlyOrderEmails");
  if (limit === null) {
    return res.json({ unlimited: true, used: null, limit: null, allowed: true });
  }
  const used = await countManualEmailsThisMonth(vendor.id);
  res.json({ unlimited: false, used, limit, allowed: true });
}

// Topes de largo: el asunto va en el título del correo y en la bandeja del cliente; sin tope, la tienda podía mandar un
// texto de cualquier tamaño con la marca de la plataforma.
const manualEmailSchema = z.object({
  subject: z.string().trim().min(2, "Escribe un asunto.").max(150, "El asunto puede tener hasta 150 caracteres."),
  message: z.string().trim().min(2, "Escribe el mensaje.").max(5000, "El mensaje puede tener hasta 5000 caracteres."),
});

export async function sendManualEmail(req, res) {
  const vendor = await resolveMyVendor(req.user.id);
  const { id } = req.params;
  const { subject, message } = manualEmailSchema.parse(req.body);

  const order = await prisma.order.findUnique({ where: { id } });
  if (!order || order.vendorId !== vendor.id) throw new AppError("Pedido no encontrado.", 404);
  if (!order.customerEmail) throw new AppError("Este pedido no tiene un correo de cliente registrado.", 400);

  // Los planes que nombran estos avisos salen de la base (antes decían "Plan Premium" fijo).
  await assertPlanAllowsWithUpsell(vendor, "allowCustomerEmails", { lead: "Enviar correos a tus clientes no está en tu plan.", action: "Mientras tanto, escríbele por WhatsApp.", fallback: "Escríbele por WhatsApp." });
  const monthlyEmailLimit = await getPlanLimit(vendor, "maxMonthlyOrderEmails");
  if (monthlyEmailLimit !== null) {
    const used = await countManualEmailsThisMonth(vendor.id);
    if (used >= monthlyEmailLimit) {
      // Solo se nombran los planes con un tope mayor (o sin tope); si no hay ninguno, el aviso no promete un cambio de plan.
      const more = plansSentence(await plansOffering("allowCustomerEmails", { limitKey: "maxMonthlyOrderEmails", above: monthlyEmailLimit }), {
        one: "Para enviar más, cámbiate al plan",
        many: "Para enviar más, cámbiate a uno de estos planes:",
      });
      throw new AppError([`Alcanzaste el límite de ${monthlyEmailLimit} correos escritos a mano de tu plan este mes.`, more].filter(Boolean).join(" "), 403);
    }
  }

  // La plantilla necesita companyName/color de la tienda — resolveMyVendor ya
  // trae el vendor completo, se lo adjuntamos al pedido para no hacer otra query.
  const result = await sendManualOrderEmail({ order: { ...order, vendor }, vendorName: vendor.companyName, subject, message });
  if (!result.ok) throw new AppError(`No se pudo enviar el correo: ${result.error}`, 502);

  res.status(201).json({ ok: true });
}

// --- Acciones del cliente sobre su pedido --------------------------------
// Un cliente solo puede cancelar o cambiar su pedido mientras esté pendiente (recibido y SIN confirmar por la tienda). Cuando la tienda lo
// confirma y empieza a prepararlo o enviarlo, el cliente tiene que contactar a la tienda directamente: la plataforma no lo cancela.
// Cada acción queda en el historial del pedido y avisa al vendedor en su panel al momento.

export const CUSTOMER_CAN_CANCEL = ["NEW"];
export const CUSTOMER_CAN_EDIT = ["NEW"];

const ORDER_EMAIL_INCLUDE = {
  vendor: { select: { companyName: true, logoUrl: true } },
  items: { include: { product: { select: { images: true } } } },
};

// Datos de la tienda para que el cliente la contacte (los que la tienda ya publica en su página).
export async function storeContactFor(vendorId) {
  const v = await prisma.vendor.findUnique({ where: { id: vendorId }, select: { companyName: true, slug: true, whatsapp: true, email: true, companyAddress: true } });
  return v ? { name: v.companyName, slug: v.slug, whatsapp: v.whatsapp ?? null, email: v.email ?? null, address: v.companyAddress ?? null } : null;
}

async function notifyVendorOfCustomerAction(order, { type, title, body }) {
  await prisma.vendorNotification.create({ data: { vendorId: order.vendorId, type, refCode: order.code, title, body } }).catch(() => {});
}

// Cancela el pedido a nombre del cliente. `via` dice desde dónde ("su cuenta" o "el asistente") para el historial.
export async function cancelOrderForCustomer(order, reason, via = "su cuenta") {
  const cleanReason = String(reason ?? "").trim();
  if (order.status === "CANCELLED") throw new AppError("Este pedido ya estaba cancelado.", 400);
  if (!CUSTOMER_CAN_CANCEL.includes(order.status)) {
    throw new AppError("La tienda ya empezó a atender este pedido, así que no se puede cancelar desde aquí. Contacta directamente a la tienda.", 409);
  }
  if (cleanReason.length < 3) throw new AppError("Escribe el motivo de la cancelación.", 400);

  const items = await prisma.orderItem.findMany({ where: { orderId: order.id } });
  // Si la tienda ya había confirmado la venta, el stock ya se descontó: se devuelve.
  const shouldRestock = order.status !== "NEW";
  let isUnlimited = new Map();
  if (shouldRestock) {
    const ids = [...new Set(items.map((i) => i.productId).filter(Boolean))];
    const products = await prisma.product.findMany({ where: { id: { in: ids } }, select: { id: true, unlimitedStock: true, serialTracking: true } });
    isUnlimited = new Map(products.map((p) => [p.id, p.serialTracking ? "TRACKED" : p.unlimitedStock]));
  }

  const storedReason = `Cancelado por el cliente: ${cleanReason}`;
  const updated = await prisma.$transaction(async (tx) => {
    // Mismo estado de origen exigido en el UPDATE: si la tienda lo cambió justo ahora, no se pisa.
    const claimed = await tx.order.updateMany({ where: { id: order.id, status: order.status }, data: { status: "CANCELLED", cancelReason: storedReason } });
    if (claimed.count === 0) throw new AppError("El pedido cambió de estado hace un momento. Revísalo e inténtalo de nuevo.", 409);
    await reverseOrderLoyalty(order.id, tx);
    await releaseOrderUnits(tx, order.id);
    if (shouldRestock) {
      await restockItems(tx, order, items, isUnlimited);
      await revertSalesCount(tx, items);
    }
    return tx.order.findUnique({ where: { id: order.id }, include: ORDER_EMAIL_INCLUDE });
  });

  await recordOrderEvent(order.id, "CANCELLED", `Cliente (${via}): ${cleanReason}`);
  await resolveNewOrderNotices(order.vendorId, order.code);
  await notifyVendorOfCustomerAction(order, {
    type: "ORDER_CANCELLED_BY_CUSTOMER",
    title: "Pedido cancelado por el cliente",
    body: `${order.customerName ?? "El cliente"} canceló el pedido ${order.code}. Motivo: ${cleanReason}`,
  });
  await sendOrderStatusEmail(updated).catch(() => {});
  await sendOrderCancelledVendorEmail(updated, { by: "CUSTOMER", reason: cleanReason }).catch(() => {});
  return updated;
}

export const customerItemsSchema = z
  .array(z.object({ productId: z.string(), quantity: z.number().int().min(1).max(999), size: z.string().nullish() }))
  .min(1, "El pedido necesita al menos un producto. Si ya no lo quieres, cancélalo.")
  .max(50);

// Cambia los productos de un pedido pendiente: quitar, cambiar cantidades o agregar otros de la misma tienda.
export async function editOrderItemsForCustomer(order, rawItems, via = "su cuenta") {
  if (!CUSTOMER_CAN_EDIT.includes(order.status)) {
    throw new AppError("Este pedido ya fue confirmado por la tienda, así que no se puede modificar. Puedes cancelarlo o escribirle a la tienda.", 400);
  }
  if (order.discountCodeId || order.loyaltyPointsRedeemed) {
    throw new AppError(`Este pedido usó ${order.discountCodeId ? "un código de descuento" : "puntos de la tienda"} y no se puede modificar. Cancélalo y haz uno nuevo.`, 400);
  }
  const items = customerItemsSchema.parse(rawItems);

  // Una misma línea (producto y talla) no puede repetirse: se suman.
  const merged = new Map();
  for (const i of items) {
    const key = `${i.productId}|${i.size ?? ""}`;
    merged.set(key, { productId: i.productId, size: i.size ?? undefined, quantity: (merged.get(key)?.quantity ?? 0) + i.quantity });
  }
  const lines = [...merged.values()];

  const previous = await prisma.orderItem.findMany({ where: { orderId: order.id } });
  const productIds = [...new Set(lines.map((l) => l.productId))];
  const products = await prisma.product.findMany({ where: { id: { in: productIds } }, include: { priceTiers: true } });
  if (products.length !== productIds.length) throw new AppError("Uno o más productos ya no están disponibles.", 400);
  const sale = await pointOfOrder(order, products);
  const byId = sale?.productById ?? Object.fromEntries(products.map((p) => [p.id, p]));

  const unavailable = [];
  for (const l of lines) {
    const p = byId[l.productId];
    if (p.vendorId !== order.vendorId) throw new AppError("Todos los productos deben ser de la misma tienda.", 400);
    const wasInOrder = previous.some((x) => x.productId === l.productId);
    // Un producto que ya estaba en el pedido se puede conservar aunque se haya pausado; uno nuevo tiene que estar a la venta.
    if (!wasInOrder && (!p.isActive || p.hiddenFromStore || p.overQuota)) throw new AppError(`"${p.name}" ya no está disponible.`, 400);
    if (p.sizes.length > 0 && !p.sizes.includes(l.size)) throw new AppError(`Elige una talla válida para "${p.name}".`, 400);
    if (p.sizes.length === 0) l.size = undefined;
    if (!p.unlimitedStock) {
      const available = l.size ? Number(p.sizeStock?.[l.size] ?? 0) : p.stock;
      if (l.quantity > available) unavailable.push({ productId: p.id, name: p.name, requested: l.quantity, available, size: l.size ?? null });
    }
  }
  if (unavailable.length) throw new AppError("Algunos productos no tienen suficiente stock.", 409, { insufficientStock: unavailable });

  const newItems = lines.map((l) => {
    const p = byId[l.productId];
    const before = previous.find((x) => x.productId === l.productId && (x.size ?? null) === (l.size ?? null));
    return {
      productId: p.id,
      name: p.name,
      price: resolveUnitPrice(p.price, p.priceTiers, l.quantity),
      currency: p.currency,
      quantity: l.quantity,
      size: l.size ?? null,
      selectedOptions: before?.selectedOptions ?? undefined,
    };
  });
  const total = newItems.reduce((s, i) => s + Number(i.price) * i.quantity, 0);
  const shopVendor = await prisma.vendor.findUnique({ where: { id: order.vendorId } });
  const shippingData = sale
    ? await applyPointShipping(shopVendor, sale, newItems, order.shippingProvinceId)
    : await applyShipping(shopVendor, newItems, byId, await vendorZone(order.vendorId, order.shippingProvinceId));

  const updated = await prisma.$transaction(async (tx) => {
    const claimed = await tx.order.updateMany({ where: { id: order.id, status: "NEW" }, data: { total, ...shippingData } });
    if (claimed.count === 0) throw new AppError("La tienda acaba de atender este pedido y ya no se puede modificar.", 409);
    await releaseOrderUnits(tx, order.id);
    await tx.orderItem.deleteMany({ where: { orderId: order.id } });
    await tx.orderItem.createMany({ data: newItems.map((i) => ({ ...i, orderId: order.id })) });
    return tx.order.findUnique({ where: { id: order.id }, include: { items: true, vendor: { select: { companyName: true, slug: true, color: true } } } });
  });

  const units = newItems.reduce((s, i) => s + i.quantity, 0);
  const summary = `${newItems.length} ${newItems.length === 1 ? "producto" : "productos"}, ${units} ${units === 1 ? "unidad" : "unidades"}`;
  await recordOrderEvent(order.id, "EDITED_BY_CUSTOMER", `Cliente (${via}): ${summary}`);
  await notifyVendorOfCustomerAction(order, {
    type: "ORDER_EDITED_BY_CUSTOMER",
    title: "Pedido modificado por el cliente",
    body: `${order.customerName ?? "El cliente"} cambió los productos del pedido ${order.code}: ahora son ${summary}, total ${Number(total).toLocaleString("es-CU")} ${newItems[0].currency}. Revísalo antes de confirmarlo.`,
  });
  return updated;
}

// Calendario de pedidos del panel: los pedidos de un mes agrupados por día, cada uno con el estado que se pinta en el calendario.
// Recibido (nuevo, sin tocar) · Modificado (el cliente cambió sus productos y aún no se confirma) · Pendiente de envío (vendido, aún no sale)
// · Enviado · Entregado · Cancelado. Respeta lo mismo que la lista de pedidos: un usuario de un punto o un agente solo ve lo suyo.
const CAL_MAX = 1500;
const CAL_STATUS = { NEW: "recibido", PREPARING: "pendiente", READY: "enviado", DELIVERED: "entregado", CANCELLED: "cancelado" };

export async function getOrdersCalendar(req, res) {
  const vendor = await resolveMyVendor(req.user.id);
  const { month } = z.object({ month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/).optional() }).parse(req.query);
  const tz = vendor.timezone || "America/Havana";
  const dayOf = (d) => new Date(d).toLocaleDateString("en-CA", { timeZone: tz });
  const ym = month ?? dayOf(new Date()).slice(0, 7);
  const [y, m] = ym.split("-").map(Number);
  // Se piden 36 horas de más a cada lado y después se recorta por el día local: así el cambio de huso horario no deja pedidos fuera.
  const from = new Date(Date.UTC(y, m - 1, 1) - 36 * 3600e3);
  const to = new Date(Date.UTC(y, m, 1) + 36 * 3600e3);
  const atPoint = await staffPointOfRequest(req);
  const ownAgentId = await ownOrdersAgentId(req.user);
  const pointWhere = ownAgentId ? { agentId: ownAgentId, ...(atPoint ? orderWhereAtPoint(atPoint) : {}) } : atPoint ? orderWhereAtPoint(atPoint) : null;
  const rows = await prisma.order.findMany({
    where: { vendorId: vendor.id, createdAt: { gte: from, lt: to }, ...(pointWhere ?? {}) },
    orderBy: { createdAt: "desc" },
    take: CAL_MAX + 1,
    select: { id: true, code: true, customerName: true, status: true, createdAt: true, events: { where: { type: "EDITED_BY_CUSTOMER" }, select: { id: true }, take: 1 } },
  });
  const days = {};
  for (const o of rows.slice(0, CAL_MAX)) {
    const day = dayOf(o.createdAt);
    if (!day.startsWith(ym)) continue;
    const status = o.status === "NEW" && o.events.length ? "modificado" : CAL_STATUS[o.status] ?? "recibido";
    const bucket = (days[day] ??= { counts: {}, orders: [] });
    bucket.counts[status] = (bucket.counts[status] ?? 0) + 1;
    bucket.orders.push({ id: o.id, code: o.code, customer: o.customerName, status, at: o.createdAt });
  }
  res.json({ month: ym, timezone: tz, truncated: rows.length > CAL_MAX, days });
}
