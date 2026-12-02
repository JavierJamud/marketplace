-- Fase 4 y 5 de agentes: supervisión del equipo y firmas en las facturas.
ALTER TYPE "VendorNotificationType" ADD VALUE IF NOT EXISTS 'STAFF_ACTIVITY';

ALTER TABLE "Vendor" ADD COLUMN "superviseStaffAlerts" BOOLEAN NOT NULL DEFAULT true;

ALTER TABLE "VendorStaff" ADD COLUMN "signature" BYTEA;
ALTER TABLE "VendorStaff" ADD COLUMN "signatureUpdatedAt" TIMESTAMP(3);

ALTER TABLE "Invoice" ADD COLUMN "clientSignature" BYTEA;
ALTER TABLE "Invoice" ADD COLUMN "clientSignedAt" TIMESTAMP(3);

ALTER TABLE "VendorInvoiceSettings" ADD COLUMN "requireClientSignature" BOOLEAN NOT NULL DEFAULT false;
