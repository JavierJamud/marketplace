-- Firma del cliente a distancia: la tienda manda un enlace al correo del cliente, él firma y la firma pasa a la factura.
ALTER TYPE "EmailType" ADD VALUE IF NOT EXISTS 'INVOICE_SIGNATURE_REQUEST';
ALTER TYPE "VendorNotificationType" ADD VALUE IF NOT EXISTS 'INVOICE_CLIENT_SIGNED';

CREATE TABLE "InvoiceSignatureRequest" (
    "id" TEXT NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "vendorId" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "requestedByUserId" TEXT,
    "clientName" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "contentHash" TEXT NOT NULL,
    "summary" JSONB NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "signature" BYTEA,
    "signedAt" TIMESTAMP(3),
    "signedIp" TEXT,
    "signedUserAgent" TEXT,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "emailSentAt" TIMESTAMP(3),
    "invoiceId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "InvoiceSignatureRequest_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "InvoiceSignatureRequest_tokenHash_key" ON "InvoiceSignatureRequest"("tokenHash");
CREATE INDEX "InvoiceSignatureRequest_vendorId_orderId_idx" ON "InvoiceSignatureRequest"("vendorId", "orderId");
ALTER TABLE "InvoiceSignatureRequest" ADD CONSTRAINT "InvoiceSignatureRequest_vendorId_fkey" FOREIGN KEY ("vendorId") REFERENCES "Vendor"("id") ON DELETE CASCADE ON UPDATE CASCADE;
