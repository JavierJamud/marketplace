-- Fase 1 de agentes: confirmación de datos al primer ingreso y revisiones.
ALTER TYPE "VendorNotificationType" ADD VALUE IF NOT EXISTS 'STAFF_REVIEW_REQUEST';
ALTER TYPE "VendorNotificationType" ADD VALUE IF NOT EXISTS 'STAFF_JOINED';

ALTER TABLE "VendorStaff" ADD COLUMN "profileConfirmedAt" TIMESTAMP(3);
ALTER TABLE "VendorStaff" ADD COLUMN "inviteSentAt" TIMESTAMP(3);

-- Los usuarios que ya existían siguen trabajando como hasta ahora: ya cuentan como confirmados.
UPDATE "VendorStaff" SET "profileConfirmedAt" = COALESCE("createdAt", NOW());

CREATE TABLE "VendorStaffReview" (
    "id" TEXT NOT NULL,
    "vendorStaffId" TEXT NOT NULL,
    "vendorId" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "changes" JSONB NOT NULL DEFAULT '[]',
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "resolutionNote" TEXT,
    "resolvedById" TEXT,
    "resolvedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "VendorStaffReview_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "VendorStaffReview_vendorId_status_idx" ON "VendorStaffReview"("vendorId", "status");
CREATE INDEX "VendorStaffReview_vendorStaffId_createdAt_idx" ON "VendorStaffReview"("vendorStaffId", "createdAt");

ALTER TABLE "VendorStaffReview" ADD CONSTRAINT "VendorStaffReview_vendorStaffId_fkey" FOREIGN KEY ("vendorStaffId") REFERENCES "VendorStaff"("id") ON DELETE CASCADE ON UPDATE CASCADE;
