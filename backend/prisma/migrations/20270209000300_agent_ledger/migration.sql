-- Programa de agentes de ventas, fase 3: lo que cada agente gana con cada tienda y sus pedidos de pago (solo los sábados).
CREATE TABLE "AgentLedgerEntry" (
    "id" TEXT NOT NULL,
    "membershipId" TEXT NOT NULL,
    "agentId" TEXT NOT NULL,
    "vendorId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "currency" TEXT NOT NULL,
    "amount" DECIMAL(12,2) NOT NULL,
    "orderId" TEXT,
    "orderCode" TEXT,
    "payoutRequestId" TEXT,
    "note" TEXT,
    "createdById" TEXT,
    "availableAt" TIMESTAMP(3),
    "signature" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "AgentLedgerEntry_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "AgentPayoutRequest" (
    "id" TEXT NOT NULL,
    "membershipId" TEXT NOT NULL,
    "agentId" TEXT NOT NULL,
    "vendorId" TEXT NOT NULL,
    "currency" TEXT NOT NULL,
    "amount" DECIMAL(12,2) NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "note" TEXT,
    "resolvedById" TEXT,
    "resolvedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "AgentPayoutRequest_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "AgentLedgerEntry_membershipId_orderId_kind_currency_key" ON "AgentLedgerEntry"("membershipId", "orderId", "kind", "currency");
CREATE INDEX "AgentLedgerEntry_membershipId_createdAt_idx" ON "AgentLedgerEntry"("membershipId", "createdAt");
CREATE INDEX "AgentLedgerEntry_vendorId_createdAt_idx" ON "AgentLedgerEntry"("vendorId", "createdAt");
CREATE INDEX "AgentPayoutRequest_vendorId_status_idx" ON "AgentPayoutRequest"("vendorId", "status");
CREATE INDEX "AgentPayoutRequest_membershipId_createdAt_idx" ON "AgentPayoutRequest"("membershipId", "createdAt");

ALTER TABLE "AgentLedgerEntry" ADD CONSTRAINT "AgentLedgerEntry_membershipId_fkey" FOREIGN KEY ("membershipId") REFERENCES "AgentMembership"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "AgentPayoutRequest" ADD CONSTRAINT "AgentPayoutRequest_membershipId_fkey" FOREIGN KEY ("membershipId") REFERENCES "AgentMembership"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Los movimientos son un libro: no se modifican ni se borran (una corrección es un movimiento nuevo). Solo se borran junto con la
-- membresía si esa deja de existir.
CREATE OR REPLACE FUNCTION agent_ledger_entry_guard() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF EXISTS (SELECT 1 FROM "AgentMembership" WHERE "id" = OLD."membershipId") THEN
      RAISE EXCEPTION 'Los movimientos de un agente no se pueden borrar.';
    END IF;
    RETURN OLD;
  END IF;
  RAISE EXCEPTION 'Los movimientos de un agente no se pueden modificar.';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER agent_ledger_entry_guard
  BEFORE UPDATE OR DELETE ON "AgentLedgerEntry"
  FOR EACH ROW EXECUTE FUNCTION agent_ledger_entry_guard();
