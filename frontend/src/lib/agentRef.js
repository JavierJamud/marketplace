// Código del agente de ventas que compartió el enlace (?agente=AG-XXXXXX). Se guarda un tiempo en este navegador para que, al
// llegar al carrito de esa tienda, el cliente no tenga que escribirlo. No da descuento y el servidor lo vuelve a comprobar.
const KEY = "agentRef";
const MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;
const CODE = /^AG-[2-9A-HJ-NP-Z]{6}$/;

export function captureAgentRef(search = typeof window !== "undefined" ? window.location.search : "") {
  try {
    const code = String(new URLSearchParams(search).get("agente") ?? "").trim().toUpperCase();
    if (CODE.test(code)) localStorage.setItem(KEY, JSON.stringify({ code, at: Date.now() }));
  } catch {
    /* sin almacenamiento: el cliente puede escribir el código a mano */
  }
}

export function getAgentRef() {
  try {
    const ref = JSON.parse(localStorage.getItem(KEY) ?? "null");
    if (ref && CODE.test(ref.code) && Date.now() - Number(ref.at) < MAX_AGE_MS) return ref.code;
  } catch {
    /* ignorar */
  }
  return null;
}
