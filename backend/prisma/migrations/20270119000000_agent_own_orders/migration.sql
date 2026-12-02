-- Agentes que solo ven los pedidos con su código, con aviso por WhatsApp y respaldo por correo.
ALTER TYPE "VendorNotificationType" ADD VALUE IF NOT EXISTS 'AGENT_ORDER_RECEIVED';

ALTER TABLE "VendorStaff" ADD COLUMN "ordersOnlyOwn" BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE "VendorNotification" ADD COLUMN "userId" TEXT;
CREATE INDEX "VendorNotification_userId_resolvedAt_idx" ON "VendorNotification"("userId", "resolvedAt");

CREATE TABLE "AgentOrderAlert" (
    "id" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "vendorStaffId" TEXT NOT NULL,
    "whatsappMessageId" TEXT,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "emailReason" TEXT,
    "emailedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AgentOrderAlert_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "AgentOrderAlert_orderId_vendorStaffId_key" ON "AgentOrderAlert"("orderId", "vendorStaffId");
CREATE INDEX "AgentOrderAlert_status_createdAt_idx" ON "AgentOrderAlert"("status", "createdAt");
ALTER TABLE "AgentOrderAlert" ADD CONSTRAINT "AgentOrderAlert_vendorStaffId_fkey" FOREIGN KEY ("vendorStaffId") REFERENCES "VendorStaff"("id") ON DELETE CASCADE ON UPDATE CASCADE;
