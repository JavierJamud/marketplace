import cron from "node-cron";
import { runSubscriptionExpiry } from "../services/subscriptionExpiry.service.js";
import { runStoreCleanup } from "../services/storeCleanup.service.js";

// Vencimiento del plan (avisos de 15, 7, 3 y 1 día y suspensión el mismo día, sin días de gracia) cada hora, para que la tienda se
// suspenda el día que vence y no al siguiente; y limpieza de cuentas (sin pago a los 14 días, inactividad de 3 meses) una vez al día.
export function startSubscriptionExpiryJob() {
  cron.schedule(
    "5 * * * *",
    () => {
      runSubscriptionExpiry().catch((err) => console.error("[subscriptionExpiryJob] error:", err));
    },
    { timezone: "America/Havana" }
  );
  cron.schedule(
    "20 9 * * *",
    () => {
      runStoreCleanup().catch((err) => console.error("[storeCleanupJob] error:", err));
    },
    { timezone: "America/Havana" }
  );
}
