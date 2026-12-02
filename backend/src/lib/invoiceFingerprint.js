import crypto from "node:crypto";
import { round2 } from "./invoiceMath.js";

// Huella de lo que el cliente ve y firma: productos, cantidades, precios, monedas y descuentos o cargos. Si cambia cualquiera,
// la firma pedida a distancia ya no corresponde y se pide otra. No incluye textos libres (nombre del cliente, forma de pago).
export function contentFingerprint(items = [], adjustments = []) {
  const lines = items.map((i) => [String(i.description ?? "").trim(), Math.round(Number(i.quantity) * 1000) / 1000, round2(i.price), i.currency]);
  const extras = adjustments.filter((a) => Number(a.value) > 0).map((a) => [a.kind, String(a.label ?? "").trim(), a.mode, round2(a.value), a.mode === "FIXED" ? a.currency : null]);
  return crypto.createHash("sha256").update(JSON.stringify({ lines, extras })).digest("hex");
}
