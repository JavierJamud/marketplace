import { api } from "./api.js";
import { getBrowserId } from "./deviceId.js";

// Le dice al servidor qué productos tiene el carrito, para que cada tienda sepa cuáles de los suyos están en carritos. Solo
// cuando cambian (o una vez al día, para saber que siguen ahí). `owner`: "guest" o la cuenta de cliente.
const KEY = "zeudin_cart_presence";

function readSent() {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? "null");
  } catch {
    return null;
  }
}

export async function reportCartPresence(owner, productIds) {
  const ids = [...new Set(productIds)].sort();
  const day = new Date().toISOString().slice(0, 10);
  const sent = readSent();
  const same = sent?.owner === owner;
  if (same && sent.day === day && sent.ids.join() === ids.join()) return;
  // Carrito vacío que nunca se contó: no hay nada que avisar. Al cerrar sesión el carrito local se vacía, pero el de la
  // cuenta sigue igual: tampoco se avisa.
  if (!ids.length && (!same || !sent.ids.length)) return;
  try {
    await api.post("/cart/presence", { browserId: getBrowserId(), productIds: ids });
    localStorage.setItem(KEY, JSON.stringify({ owner, ids, day }));
  } catch {
    /* sin conexión o sin almacenamiento: se vuelve a intentar en el próximo cambio */
  }
}
