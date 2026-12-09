-- Programa de agentes de ventas, fase 2: solicitud del agente a una tienda y acuerdo de comisión.
CREATE TYPE "AgentMembershipStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED', 'PAUSED');
CREATE TYPE "AgentCommissionType" AS ENUM ('PERCENT', 'FIXED');

ALTER TABLE "Vendor" ADD COLUMN "acceptsAgents" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "SiteSettings" ADD COLUMN "agentMinCommissionPercent" DECIMAL(5,2) NOT NULL DEFAULT 1;

CREATE TABLE "AgentMembership" (
    "id" TEXT NOT NULL,
    "agentId" TEXT NOT NULL,
    "vendorId" TEXT NOT NULL,
    "status" "AgentMembershipStatus" NOT NULL DEFAULT 'PENDING',
    "message" TEXT,
    "commissionType" "AgentCommissionType",
    "commissionValue" DECIMAL(10,2),
    "commissionCurrency" TEXT,
    "payoutMethod" TEXT,
    "payoutNote" TEXT,
    "reviewNote" TEXT,
    "reviewedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "AgentMembership_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "AgentMembership_agentId_vendorId_key" ON "AgentMembership"("agentId", "vendorId");
CREATE INDEX "AgentMembership_vendorId_status_idx" ON "AgentMembership"("vendorId", "status");
CREATE INDEX "AgentMembership_agentId_status_idx" ON "AgentMembership"("agentId", "status");

ALTER TABLE "AgentMembership" ADD CONSTRAINT "AgentMembership_agentId_fkey" FOREIGN KEY ("agentId") REFERENCES "SalesAgent"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "AgentMembership" ADD CONSTRAINT "AgentMembership_vendorId_fkey" FOREIGN KEY ("vendorId") REFERENCES "Vendor"("id") ON DELETE CASCADE ON UPDATE CASCADE;
