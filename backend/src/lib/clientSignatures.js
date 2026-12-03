// Firmas de clientes guardadas en la tienda. Cuando un cliente firma (en el teléfono de la tienda o desde el enlace que se le manda),
// autoriza usar esa firma en las garantías de ese pedido y en las facturas y garantías de sus compras relacionadas con la misma
// tienda. Solo se usa dentro de la tienda a la que firmó y se encuentra por el pedido o por el documento del cliente.
import { prisma } from "./prisma.js";

export const normalizeId = (v) => String(v ?? "").replace(/\s+/g, "").toUpperCase();

// Documento de la persona que recibe un pedido: el de quien recibe si es otra persona, si no el de quien compra.
export const orderClientId = (order) => normalizeId(order.recipientName ? order.recipientIdNumber : order.customerIdNumber);

export async function saveClientSignature(db, { vendorId, orderId = null, invoiceId = null, clientName, clientIdNumber, signature, signedAt, source }) {
  const id = normalizeId(clientIdNumber);
  if (!id || !signature) return null;
  return db.clientSignature.create({
    data: { vendorId, orderId, invoiceId, clientName: String(clientName ?? "").trim() || "Cliente", clientIdNumber: id, signature: Buffer.from(signature), signedAt: signedAt ?? new Date(), source },
  });
}

// La firma de un pedido; si ese pedido no tiene, la más reciente que dio ese mismo cliente (por su documento) en la tienda.
export async function findForOrder(vendorId, order) {
  const byOrder = await prisma.clientSignature.findFirst({ where: { vendorId, orderId: order.id }, orderBy: { signedAt: "desc" } });
  if (byOrder) return { ...byOrder, via: "ORDER" };
  const id = orderClientId(order);
  if (!id) return null;
  const byClient = await prisma.clientSignature.findFirst({ where: { vendorId, clientIdNumber: id }, orderBy: { signedAt: "desc" } });
  return byClient ? { ...byClient, via: "CLIENT" } : null;
}

export async function findForClient(vendorId, idNumber) {
  const id = normalizeId(idNumber);
  if (!id) return null;
  return prisma.clientSignature.findFirst({ where: { vendorId, clientIdNumber: id }, orderBy: { signedAt: "desc" } });
}

export const dataUrlOf = (bytes) => (bytes ? `data:image/png;base64,${Buffer.from(bytes).toString("base64")}` : null);

// Lo que se muestra al panel (con la imagen para que la tienda vea qué firma va a usar).
export const present = (r) => (r ? { name: r.clientName, idNumber: r.clientIdNumber, signedAt: r.signedAt, via: r.via ?? "CLIENT", image: dataUrlOf(r.signature) } : null);
