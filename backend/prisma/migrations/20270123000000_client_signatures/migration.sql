-- Firmas de clientes guardadas en la tienda: sirven para las garantías de su pedido y para sus facturas y garantías futuras.
ALTER TABLE "InvoiceSignatureRequest" ADD COLUMN "clientIdNumber" TEXT;

CREATE TABLE "ClientSignature" (
    "id" TEXT NOT NULL,
    "vendorId" TEXT NOT NULL,
    "orderId" TEXT,
    "invoiceId" TEXT,
    "clientName" TEXT NOT NULL,
    "clientIdNumber" TEXT NOT NULL,
    "signature" BYTEA NOT NULL,
    "signedAt" TIMESTAMP(3) NOT NULL,
    "source" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ClientSignature_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "ClientSignature_vendorId_clientIdNumber_idx" ON "ClientSignature"("vendorId", "clientIdNumber");
CREATE INDEX "ClientSignature_vendorId_orderId_idx" ON "ClientSignature"("vendorId", "orderId");
ALTER TABLE "ClientSignature" ADD CONSTRAINT "ClientSignature_vendorId_fkey" FOREIGN KEY ("vendorId") REFERENCES "Vendor"("id") ON DELETE CASCADE ON UPDATE CASCADE;
