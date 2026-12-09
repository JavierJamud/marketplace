import cron from "node-cron";
import { scanWalletIntegrity, sweepCommissions } from "../lib/agentWallet.js";
import { sendFundNotices } from "../lib/agentFundNotices.js";
import { scanLedgerIntegrity } from "../lib/agentLedger.js";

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
      const agents = await scanLedgerIntegrity();
      if (agents) console.warn(`[comisiones] ${agents} saldo(s) de agentes de ventas con movimientos alterados`);
    } catch (err) {
      console.error("[comisiones] revisión de integridad:", err?.message ?? err);
    }
  });
  // Todos los días a las 9:00 de Cuba: avisa por WhatsApp de las comisiones que se liberaron y, los sábados, que ya se puede pedir el fondo.
  cron.schedule(
    "0 9 * * *",
    async () => {
      try {
        const n = await sendFundNotices();
        if (n) console.log(`[fondo] ${n} aviso(s) de fondo por WhatsApp`);
      } catch (err) {
        console.error("[fondo] avisos diarios:", err?.message ?? err);
      }
    },
    { timezone: "America/Havana" }
  );
}
