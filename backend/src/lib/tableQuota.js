import { prisma } from "./prisma.js";
import { getPlanConfig, planAllows } from "./planConfig.js";

// Bloque 170 (pedido explícito — "el cliente podría crear las mesas que quiera, pero solo se mostrarán las que su plan
// ofrece"): un restaurante guarda todas sus mesas y el plan decide cuántas se usan, que son las primeras por número. Se
// calcula al momento (sin columna propia), así un cambio de plan o de tope se aplica solo, sin sincronizar nada. Las demás
// se conservan: no salen en el panel ni reciben pedidos hasta que el plan alcance para ellas.

// Cuántas mesas puede usar un plan: 0 si no incluye mesas con QR, null si no tiene tope.
export async function tableCapOf(planType) {
  if (!(await planAllows(planType, "allowQrTables"))) return 0;
  return (await getPlanConfig(planType))?.maxTables ?? null;
}

// ¿Esta mesa entra en el cupo del plan? Las eliminadas (deletedAt) no ocupan lugar.
export async function isTableInPlan(table, planType, db = prisma) {
  const cap = await tableCapOf(planType);
  if (cap === null) return true;
  if (cap <= 0) return false;
  const before = await db.table.count({ where: { vendorId: table.vendorId, deletedAt: null, tableNumber: { lt: table.tableNumber } } });
  return before < cap;
}
