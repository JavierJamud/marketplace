import cron from "node-cron";
import { sweepAgentOrderAlerts } from "../lib/agentOrderNotices.js";

// Respaldo por correo de los avisos de pedido a los agentes: si el WhatsApp no salió o no llegó en unas horas, va por correo.
export function startAgentOrderAlertsJob() {
  cron.schedule("*/10 * * * *", async () => {
    try {
      const n = await sweepAgentOrderAlerts();
      if (n) console.log(`[agente] ${n} aviso(s) de pedido enviados por correo`);
    } catch (err) {
      console.error("[agente] revisión de avisos:", err?.message ?? err);
    }
  });
}
