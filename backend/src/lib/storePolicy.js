// Condiciones que define cada tienda (Configuración, pestaña "Entregas y políticas"): cuánto tarda en entregar, si acepta devoluciones,
// cómo reembolsa y qué garantía da. Baznova solo las muestra: la tienda las define y las cumple (Términos, secciones 3, 6.6 y 7).
// Un dato sin configurar nunca se inventa: se dice que la tienda no lo indicó y a Google no se le declara nada.
// Copia exacta en frontend/src/lib/storePolicy.js: si cambias una, cambia la otra.
import { effectiveShipping } from "./shipping.js";

export const STORE_POLICY_FIELDS = [
  "deliveryPrepDays", "deliveryMinDays", "deliveryMaxDays",
  "returnsAccepted", "returnDays", "returnCondition", "returnRefundType", "returnShippingBy", "returnMethod", "returnTerms",
  "warrantyDefaultDays", "warrantyTerms",
];
export const MAX_POLICY_DAYS = 365;

// En qué estado tiene que venir el producto. DEFECT ata la devolución a lo que cubre la garantía de la tienda.
export const RETURN_CONDITIONS = [
  { id: "UNUSED", label: "Sin usar y en su empaque", text: "El producto debe venir sin usar y en su empaque.", schema: ["https://schema.org/NewCondition"] },
  { id: "USED", label: "También usado o abierto", text: "Vale aunque el producto esté usado o abierto.", schema: ["https://schema.org/NewCondition", "https://schema.org/UsedCondition"] },
  { id: "DEFECT", label: "Solo con un defecto que cubra la garantía", text: "Solo si el producto tiene un defecto que cubre la garantía de la tienda.", schema: ["https://schema.org/DamagedCondition"] },
];
export const REFUND_TYPES = [
  { id: "MONEY", label: "Su dinero", text: "Te devuelve el dinero.", schema: "https://schema.org/FullRefund" },
  { id: "EXCHANGE", label: "Otro producto igual", text: "Te lo cambia por otro igual.", schema: "https://schema.org/ExchangeRefund" },
  { id: "CREDIT", label: "Saldo para otra compra", text: "Te da saldo para otra compra en la tienda.", schema: "https://schema.org/StoreCreditRefund" },
];
export const RETURN_PAYERS = [
  { id: "CUSTOMER", label: "El cliente", text: "El costo de devolverlo lo pagas tú.", schema: "https://schema.org/ReturnFeesCustomerResponsibility" },
  { id: "STORE", label: "La tienda", text: "Devolverlo no te cuesta nada.", schema: "https://schema.org/FreeReturn" },
];
export const RETURN_METHODS = [
  { id: "STORE", label: "Lo lleva a la tienda", text: "Lo llevas a la tienda.", schema: ["https://schema.org/ReturnInStore"] },
  { id: "COURIER", label: "Por mensajería", text: "Lo envías por mensajería.", schema: ["https://schema.org/ReturnByMail"] },
  { id: "BOTH", label: "De las dos formas", text: "Lo llevas a la tienda o lo envías por mensajería.", schema: ["https://schema.org/ReturnInStore", "https://schema.org/ReturnByMail"] },
];
const pick = (list, id) => list.find((x) => x.id === id) ?? null;
const isNum = (v) => v !== null && v !== undefined && v !== "" && Number.isFinite(Number(v));
const days = (n) => `${n} ${Number(n) === 1 ? "día" : "días"}`;

export const hasDeliveryPolicy = (v) => isNum(v?.deliveryPrepDays) && isNum(v?.deliveryMinDays) && isNum(v?.deliveryMaxDays);
export const hasReturnPolicy = (v) => v?.returnsAccepted === false || (v?.returnsAccepted === true && isNum(v?.returnDays));
export const hasStorePolicy = (v) => hasDeliveryPolicy(v) || hasReturnPolicy(v) || isNum(v?.warrantyDefaultDays) || !!v?.warrantyTerms;

export function deliveryText(v) {
  if (!hasDeliveryPolicy(v)) return null;
  const prep = Number(v.deliveryPrepDays);
  const min = Number(v.deliveryMinDays);
  const max = Number(v.deliveryMaxDays);
  const first = prep === 0 ? "Prepara tu pedido el mismo día" : `Prepara tu pedido en ${days(prep)} como máximo`;
  const then = max === 0 ? "te lo entrega ese día" : min === max ? `te lo entrega ${days(max)} después` : min === 0 ? `te lo entrega en ${days(max)} más como máximo` : `te lo entrega entre ${min} y ${days(max)} después`;
  return `${first} y ${then}.`;
}

export function returnText(v) {
  if (!hasReturnPolicy(v)) return null;
  return v.returnsAccepted ? `Acepta devoluciones hasta ${days(v.returnDays)} después de la entrega.` : "No acepta devoluciones.";
}

// Cómo se devuelve: en qué estado, qué recibe el cliente, quién paga y por qué vía. Vacío si la tienda no acepta devoluciones.
export function returnDetails(v) {
  if (!v?.returnsAccepted) return [];
  return [pick(RETURN_CONDITIONS, v.returnCondition), pick(REFUND_TYPES, v.returnRefundType), pick(RETURN_METHODS, v.returnMethod), pick(RETURN_PAYERS, v.returnShippingBy)].filter(Boolean).map((x) => x.text);
}

export const warrantyText = (v) => (isNum(v?.warrantyDefaultDays) ? `Garantía de la tienda: ${days(v.warrantyDefaultDays)}.` : v?.warrantyTerms ? "La tienda da garantía." : null);

// Foto de las condiciones que valen para un pedido: se guarda al crearlo, así un cambio posterior de la tienda no le afecta.
export const policySnapshot = (v) => (hasStorePolicy(v) ? Object.fromEntries(STORE_POLICY_FIELDS.map((f) => [f, v[f] ?? null])) : null);

// --- Datos estructurados para Google --------------------------------------------------------------------------------

const quantity = (min, max) => ({ "@type": "QuantitativeValue", minValue: Number(min), maxValue: Number(max), unitCode: "DAY" });

// Envío del producto. Google exige precio (en la moneda del producto) y plazo: con "a coordinar", en otra moneda o sin plazo
// no se declara. `points`: puntos de venta donde se vende (con su envío propio, si lo tienen).
export function shippingSchema({ product, vendor, currency, points = [], country = "CU" }) {
  if (!hasDeliveryPolicy(vendor)) return null;
  const from = points.length ? points.filter((p) => p.delivery !== false) : [null];
  if (!from.length) return null;
  const rates = [];
  for (const p of from) {
    const own = p?.shipping;
    const s = effectiveShipping(product, own ? { ...vendor, storeShippingMode: own.mode, storeShippingLocal: own.local, storeShippingOther: own.other, storeShippingCurrency: own.currency } : vendor);
    if (s.mode === "COORDINATE") return null;
    if (s.mode === "FREE") rates.push(0);
    else {
      if (s.currency !== currency || s.local === null || s.other === null) return null;
      rates.push(s.local, s.other);
    }
  }
  const max = Math.max(...rates);
  return {
    "@type": "OfferShippingDetails",
    shippingRate: { "@type": "MonetaryAmount", ...(Math.min(...rates) === max ? { value: max } : { maxValue: max }), currency },
    shippingDestination: { "@type": "DefinedRegion", addressCountry: country },
    deliveryTime: { "@type": "ShippingDeliveryTime", handlingTime: quantity(0, vendor.deliveryPrepDays), transitTime: quantity(vendor.deliveryMinDays, vendor.deliveryMaxDays) },
  };
}

export function returnSchema(vendor, country = "CU") {
  if (!hasReturnPolicy(vendor)) return null;
  const base = { "@type": "MerchantReturnPolicy", applicableCountry: country, returnPolicyCountry: country };
  if (!vendor.returnsAccepted) return { ...base, returnPolicyCategory: "https://schema.org/MerchantReturnNotPermitted" };
  const condition = pick(RETURN_CONDITIONS, vendor.returnCondition);
  const refund = pick(REFUND_TYPES, vendor.returnRefundType);
  const payer = pick(RETURN_PAYERS, vendor.returnShippingBy);
  const method = pick(RETURN_METHODS, vendor.returnMethod);
  return {
    ...base,
    returnPolicyCategory: "https://schema.org/MerchantReturnFiniteReturnWindow",
    merchantReturnDays: Number(vendor.returnDays),
    ...(condition ? { itemCondition: condition.schema } : {}),
    ...(refund ? { refundType: refund.schema } : {}),
    ...(method ? { returnMethod: method.schema } : {}),
    ...(payer ? { returnFees: payer.schema } : {}),
  };
}

// Lo que se suma a la oferta (Offer) del producto. Con rango de precios (AggregateOffer) Google no lo usa.
export function offerPolicySchema(args) {
  const shippingDetails = shippingSchema(args);
  const hasMerchantReturnPolicy = returnSchema(args.vendor, args.country);
  return { ...(shippingDetails ? { shippingDetails } : {}), ...(hasMerchantReturnPolicy ? { hasMerchantReturnPolicy } : {}) };
}
