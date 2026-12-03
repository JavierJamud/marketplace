-- Firma de quien entrega la mercancía, pedida por correo, y su lugar en la factura.
ALTER TABLE "InvoiceSignatureRequest" ADD COLUMN "role" TEXT NOT NULL DEFAULT 'CLIENT';
ALTER TABLE "Invoice" ADD COLUMN "delivererSignature" BYTEA;
ALTER TABLE "Invoice" ADD COLUMN "delivererSignedAt" TIMESTAMP(3);
