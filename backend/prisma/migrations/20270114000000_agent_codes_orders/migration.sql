-- Fase 2 de agentes: código de agente, agente en el pedido y propuestas de pedido.
ALTER TYPE "VendorNotificationType" ADD VALUE IF NOT EXISTS 'AGENT_ORDER_PENDING';

ALTER TABLE "VendorStaff" ADD COLUMN "agentCode" TEXT;
ALTER TABLE "VendorStaff" ADD COLUMN "canCreateOrders" BOOLEAN NOT NULL DEFAULT false;

-- Todos los usuarios que ya existían reciben su código (letras y números sin 0, O, 1 ni I; se repite hasta que no choque).
DO $$
DECLARE
  r RECORD;
  c TEXT;
  alphabet TEXT := '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
BEGIN
  FOR r IN SELECT "id" FROM "VendorStaff" WHERE "agentCode" IS NULL LOOP
    LOOP
      c := 'AG-';
      FOR i IN 1..6 LOOP
        c := c || substr(alphabet, 1 + floor(random() * length(alphabet))::int, 1);
      END LOOP;
      EXIT WHEN NOT EXISTS (SELECT 1 FROM "VendorStaff" WHERE "agentCode" = c);
    END LOOP;
    UPDATE "VendorStaff" SET "agentCode" = c WHERE "id" = r."id";
  END LOOP;
END $$;

CREATE UNIQUE INDEX "VendorStaff_agentCode_key" ON "VendorStaff"("agentCode");

ALTER TABLE "Order" ADD COLUMN "agentId" TEXT;
ALTER TABLE "Order" ADD COLUMN "agentCode" TEXT;
ALTER TABLE "Order" ADD COLUMN "agentName" TEXT;
ALTER TABLE "Order" ADD COLUMN "source" TEXT NOT NULL DEFAULT 'WEB';
ALTER TABLE "Order" ADD COLUMN "createdByUserId" TEXT;
CREATE INDEX "Order_agentId_createdAt_idx" ON "Order"("agentId", "createdAt");
ALTER TABLE "Order" ADD CONSTRAINT "Order_agentId_fkey" FOREIGN KEY ("agentId") REFERENCES "VendorStaff"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TABLE "AgentOrderDraft" (
    "id" TEXT NOT NULL,
    "vendorId" TEXT NOT NULL,
    "vendorStaffId" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "customerName" TEXT NOT NULL,
    "summary" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "rejectReason" TEXT,
    "orderCode" TEXT,
    "resolvedById" TEXT,
    "resolvedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AgentOrderDraft_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "AgentOrderDraft_vendorId_status_idx" ON "AgentOrderDraft"("vendorId", "status");
CREATE INDEX "AgentOrderDraft_vendorStaffId_createdAt_idx" ON "AgentOrderDraft"("vendorStaffId", "createdAt");
ALTER TABLE "AgentOrderDraft" ADD CONSTRAINT "AgentOrderDraft_vendorStaffId_fkey" FOREIGN KEY ("vendorStaffId") REFERENCES "VendorStaff"("id") ON DELETE CASCADE ON UPDATE CASCADE;
