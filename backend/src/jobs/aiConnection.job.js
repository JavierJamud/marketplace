import cron from "node-cron";
import { checkConnection } from "../lib/aiConnection.js";

// Cada 5 minutos se lee la lista de modelos de ZeuDin IA (no gasta cupo): si dejó de responder, el chat se oculta; cuando
// vuelve, aparece solo.
export function startAiConnectionJob() {
  const run = () => checkConnection().catch((err) => console.error("[ia] no se pudo comprobar la conexión:", err?.message));
  run();
  cron.schedule("*/5 * * * *", run);
}
