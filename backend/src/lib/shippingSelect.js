// Campos de la tienda que necesita el envío de un producto (tarjeta, ficha, chat): con envío de tienda activo, manda ese.
import { STORE_POLICY_FIELDS } from "./storePolicy.js";

// Condiciones de la tienda para la ficha del producto y los datos que lee Google.
export const VENDOR_POLICY_SELECT = Object.fromEntries(STORE_POLICY_FIELDS.map((f) => [f, true]));

export const VENDOR_SHIPPING_SELECT = {
  shippingOriginProvinceId: true,
  currency: true,
  storeShippingMode: true,
  storeShippingLocal: true,
  storeShippingOther: true,
  storeShippingCurrency: true,
};
