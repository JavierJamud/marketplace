import { api } from "./api.js";

// El descuento de un código para el carrito, calculado por el servidor (mismas reglas que al confirmar el pedido).
export async function validateDiscount({ vendorId, code, items, pointId }) {
  const { data } = await api.post("/discount-codes/validate", { vendorId, code, pointId: pointId ?? null, items: items.map((i) => ({ productId: i.productId, quantity: i.quantity })) });
  return data.discount;
}
