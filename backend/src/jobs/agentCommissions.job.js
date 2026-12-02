import cron from "node-cron";
import { scanWalletIntegrity, sweepCommissions } from "../lib/agentWallet.js";

// Red de seguridad de las comisiones de los agentes: acredita los pedidos entregados por caminos que no pasan por el cambio de
// estado normal (la caja, por ejemplo) y devuelve lo acreditado de pedidos que se anularon. No repite nada ya hecho.
export function startAgentCommissionsJob() {
  cron.schedule("*/10 * * * *", async () => {
    try {
      const n = await sweepCommissions();
      if (n) console.log(`[comisiones] ${n} pedido(s) puestos al día`);
    } catch (err) {
      console.error("[comisiones] revisión periódica:", err?.message ?? err);
    }
  });
  // Una vez por hora se comprueba la firma de todos los movimientos: si alguien cambió un monto fuera del sistema, se avisa.
  cron.schedule("7 * * * *", async () => {
    try {
      const n = await scanWalletIntegrity();
      if (n) console.warn(`[comisiones] ${n} billetera(s) con movimientos alterados`);
    } catch (err) {
      console.error("[comisiones] revisión de integridad:", err?.message ?? err);
    }
  });
}
