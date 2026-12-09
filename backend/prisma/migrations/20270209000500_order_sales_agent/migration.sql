-- Programa de agentes de ventas, fase 5: pedidos hechos con el código global de un agente (con la regla de comisión congelada).
ALTER TABLE "Order" ADD COLUMN "salesAgentMembershipId" TEXT;
ALTER TABLE "Order" ADD COLUMN "agentCommissionRule" JSONB;
CREATE INDEX "Order_salesAgentMembershipId_createdAt_idx" ON "Order"("salesAgentMembershipId", "createdAt");
ALTER TABLE "Order" ADD CONSTRAINT "Order_salesAgentMembershipId_fkey" FOREIGN KEY ("salesAgentMembershipId") REFERENCES "AgentMembership"("id") ON DELETE SET NULL ON UPDATE CASCADE;
