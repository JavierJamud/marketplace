import cron from "node-cron";
import { purgeDueInvoices } from "../services/invoices.service.js";

// Facturas que la tienda pidió eliminar hace 30 días: se borran definitivamente. Una vez al día, 3:20 a.m. de Cuba.
export function startInvoicePurgeJob() {
  cron.schedule(
    "20 3 * * *",
    () => purgeDueInvoices().then((n) => console.log(`[invoicePurge] facturas borradas=${n}`)).catch((err) => console.error("[invoicePurge] error:", err?.message ?? err)),
    { timezone: "America/Havana" },
  );
}
