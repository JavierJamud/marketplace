-- Fase 3 de agentes: comisión por producto, billetera con historial y solicitudes de pago.
ALTER TYPE "VendorNotificationType" ADD VALUE IF NOT EXISTS 'STAFF_PAYOUT_REQUEST';

ALTER TABLE "Product" ADD COLUMN "commissionMode" TEXT;
ALTER TABLE "Product" ADD COLUMN "commissionValue" DECIMAL(12,2);
ALTER TABLE "Product" ADD COLUMN "commissionCurrency" TEXT;

ALTER TABLE "OrderItem" ADD COLUMN "commissionRule" JSONB;

CREATE TABLE "StaffWalletEntry" (
    "id" TEXT NOT NULL,
    "vendorStaffId" TEXT NOT NULL,
    "vendorId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "currency" TEXT NOT NULL,
    "amount" DECIMAL(12,2) NOT NULL,
    "orderId" TEXT,
    "orderItemId" TEXT,
    "orderCode" TEXT,
    "productName" TEXT,
    "quantity" INTEGER,
    "customerName" TEXT,
    "note" TEXT,
    "payoutRequestId" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "StaffWalletEntry_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "StaffWalletEntry_orderItemId_kind_key" ON "StaffWalletEntry"("orderItemId", "kind");
CREATE INDEX "StaffWalletEntry_vendorStaffId_createdAt_idx" ON "StaffWalletEntry"("vendorStaffId", "createdAt");
CREATE INDEX "StaffWalletEntry_vendorId_createdAt_idx" ON "StaffWalletEntry"("vendorId", "createdAt");
ALTER TABLE "StaffWalletEntry" ADD CONSTRAINT "StaffWalletEntry_vendorStaffId_fkey" FOREIGN KEY ("vendorStaffId") REFERENCES "VendorStaff"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "StaffWalletEntry" ADD CONSTRAINT "StaffWalletEntry_orderItemId_fkey" FOREIGN KEY ("orderItemId") REFERENCES "OrderItem"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TABLE "StaffPayoutRequest" (
    "id" TEXT NOT NULL,
    "vendorStaffId" TEXT NOT NULL,
    "vendorId" TEXT NOT NULL,
    "currency" TEXT NOT NULL,
    "amount" DECIMAL(12,2) NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "note" TEXT,
    "resolvedById" TEXT,
    "resolvedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "StaffPayoutRequest_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "StaffPayoutRequest_vendorId_status_idx" ON "StaffPayoutRequest"("vendorId", "status");
CREATE INDEX "StaffPayoutRequest_vendorStaffId_createdAt_idx" ON "StaffPayoutRequest"("vendorStaffId", "createdAt");
ALTER TABLE "StaffPayoutRequest" ADD CONSTRAINT "StaffPayoutRequest_vendorStaffId_fkey" FOREIGN KEY ("vendorStaffId") REFERENCES "VendorStaff"("id") ON DELETE CASCADE ON UPDATE CASCADE;
