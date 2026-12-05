// Estados de un pedido y cómo se nombran según cómo lo recibe el cliente. READY es el paso "salió de la tienda": para un pedido con
// envío se llama "Enviado", y para uno que el cliente recoge ("Recoger en la tienda" o en un punto de venta) "Recolectado".
// La factura solo se puede emitir desde ese paso.
export const AUTO_DELIVER_HOURS = 48;
export const REVIEW_INVITE_HOURS = 24;

export const isPickupOrder = (order) => order?.fulfillment === "PICKUP" || order?.shippingSource === "PICKUP";
export const readyLabel = (order) => (isPickupOrder(order) ? "Recolectado" : "Enviado");

const BASE = { NEW: "Pendiente", PREPARING: "Vendido", DELIVERED: "Entregado", CANCELLED: "Rechazado" };
export const statusLabel = (status, order) => (status === "READY" ? readyLabel(order) : BASE[status] ?? status);

export const canInvoiceStatus = (status) => status === "READY" || status === "DELIVERED";
export const invoiceBlockedMessage = (order) =>
  isPickupOrder(order)
    ? "Para facturar, primero marca el pedido como Recolectado (cuando el cliente lo recoge)."
    : "Para facturar, primero marca el pedido como Enviado (cuando sale hacia el cliente).";
