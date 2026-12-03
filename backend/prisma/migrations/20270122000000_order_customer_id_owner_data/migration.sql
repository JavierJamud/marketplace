-- Documento de quien compra (se pide siempre en el checkout para poder facturar) y datos personales del dueño en las facturas.
ALTER TABLE "Order" ADD COLUMN "customerIdType" TEXT;
ALTER TABLE "Order" ADD COLUMN "customerIdNumber" TEXT;
ALTER TABLE "VendorInvoiceSettings" ADD COLUMN "showOwnerData" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "VendorInvoiceSettings" ADD COLUMN "entityType" TEXT;
