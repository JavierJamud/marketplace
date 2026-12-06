import cron from "node-cron";
import { runActivationReminders } from "../services/activation.service.js";

// Pagos de tiendas nuevas sin revisar: avisa al equipo a las 2 horas y al vencer el plazo prometido (activation.service.js).
export function startActivationRemindersJob() {
  cron.schedule(
    "*/15 * * * *",
    () => {
      runActivationReminders().catch((err) => console.error("[activationRemindersJob] error:", err));
    },
    { timezone: "America/Havana" }
  );
}
