// Un color por estado del pedido, el mismo en el calendario del dashboard y en las tarjetas de Pedidos: quien lo memoriza lo reconoce en los dos.
// `dot` es el color lleno (puntos, barras); `text` es el mismo tono más oscuro para letras sobre un fondo claro (contraste).
export const ORDER_COLORS = {
  recibido: { label: "Recibido", hint: "Llegó y aún no lo confirmas", dot: "#D97706", text: "#92400E" },
  modificado: { label: "Modificado", hint: "El cliente cambió sus productos", dot: "#DB2777", text: "#9D174D" },
  pendiente: { label: "Por enviar", hint: "Vendido, todavía no sale", dot: "#2563EB", text: "#1D4ED8" },
  enviado: { label: "Enviado", hint: "Ya salió hacia el cliente", dot: "#0891B2", text: "#0E7490" },
  entregado: { label: "Entregado", hint: "El cliente ya lo tiene", dot: "#16A34A", text: "#15803D" },
  cancelado: { label: "Cancelado", hint: "Anulado o rechazado", dot: "#DC2626", text: "#B91C1C" },
};

export const ORDER_COLOR_ORDER = ["recibido", "modificado", "pendiente", "enviado", "entregado", "cancelado"];

// Estado del pedido en la base -> su color.
export const ORDER_STATUS_COLOR_KEY = { NEW: "recibido", PREPARING: "pendiente", READY: "enviado", DELIVERED: "entregado", CANCELLED: "cancelado" };
