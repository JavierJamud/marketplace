// Mismo criterio que backend/src/lib/orderStatus.js. El paso "salió de la tienda" (READY) se llama "Enviado" si el pedido se lleva y
// "Recolectado" si el cliente lo recoge (en la tienda o en un punto de venta). La factura se puede emitir desde ese paso.
export const isPickupOrder = (o) => o?.fulfillment === "PICKUP" || o?.shippingSource === "PICKUP";
export const readyLabel = (o) => (isPickupOrder(o) ? "Recolectado" : "Enviado");
export const canInvoiceStatus = (status) => status === "READY" || status === "DELIVERED";
