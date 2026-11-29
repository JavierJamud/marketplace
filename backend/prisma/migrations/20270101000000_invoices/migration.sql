-- Facturas de las tiendas: datos y firma de facturación, facturas, sus líneas y el historial de cambios.
CREATE TABLE "VendorInvoiceSettings" (
    "vendorId" TEXT NOT NULL,
    "legalName" TEXT,
    "taxId" TEXT,
    "companyCode" TEXT,
    "license" TEXT,
    "contractNumber" TEXT,
    "bankDetails" TEXT,
    "paymentTerms" TEXT,
    "notes" TEXT,
    "prefix" TEXT NOT NULL DEFAULT 'F',
    "nextNumber" INTEGER NOT NULL DEFAULT 1,
    "signerName" TEXT,
    "signerRole" TEXT,
    "signature" BYTEA,
    "signatureUpdatedAt" TIMESTAMP(3),
    "staffCanUseSignature" BOOLEAN NOT NULL DEFAULT false,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "VendorInvoiceSettings_pkey" PRIMARY KEY ("vendorId")
);

CREATE TABLE "Invoice" (
    "id" TEXT NOT NULL,
    "vendorId" TEXT NOT NULL,
    "number" TEXT NOT NULL,
    "orderId" TEXT,
    "orderCode" TEXT,
    "pointId" TEXT,
    "pointName" TEXT,
    "issueDate" DATE NOT NULL,
    "clientName" TEXT NOT NULL,
    "clientIdNumber" TEXT NOT NULL,
    "clientEmail" TEXT,
    "client" JSONB NOT NULL,
    "issuer" JSONB NOT NULL,
    "adjustments" JSONB NOT NULL,
    "totals" JSONB NOT NULL,
    "payment" JSONB NOT NULL,
    "delivery" JSONB NOT NULL,
    "signature" BYTEA,
    "signerName" TEXT,
    "signerRole" TEXT,
    "stockDeducted" BOOLEAN NOT NULL DEFAULT false,
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdByUserId" TEXT,
    "lastSentAt" TIMESTAMP(3),
    "lastSentTo" TEXT,
    "shareToken" TEXT,
    "lastSharedAt" TIMESTAMP(3),
    "deletionRequestedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "Invoice_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "InvoiceItem" (
    "id" TEXT NOT NULL,
    "invoiceId" TEXT NOT NULL,
    "position" INTEGER NOT NULL,
    "productId" TEXT,
    "code" TEXT,
    "description" TEXT NOT NULL,
    "unit" TEXT NOT NULL DEFAULT 'U',
    "quantity" DECIMAL(12,3) NOT NULL,
    "price" DECIMAL(12,2) NOT NULL,
    "currency" TEXT NOT NULL,
    "size" TEXT,
    "serials" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "stockTaken" INTEGER NOT NULL DEFAULT 0,
    CONSTRAINT "InvoiceItem_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "InvoiceRevision" (
    "id" TEXT NOT NULL,
    "invoiceId" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "actorName" TEXT,
    "snapshot" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "InvoiceRevision_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "Invoice_shareToken_key" ON "Invoice"("shareToken");
CREATE UNIQUE INDEX "Invoice_vendorId_number_key" ON "Invoice"("vendorId", "number");
CREATE INDEX "Invoice_vendorId_createdAt_idx" ON "Invoice"("vendorId", "createdAt");
CREATE INDEX "Invoice_orderId_idx" ON "Invoice"("orderId");
CREATE INDEX "Invoice_deletionRequestedAt_idx" ON "Invoice"("deletionRequestedAt");
CREATE INDEX "InvoiceItem_invoiceId_idx" ON "InvoiceItem"("invoiceId");
CREATE INDEX "InvoiceItem_productId_idx" ON "InvoiceItem"("productId");
CREATE INDEX "InvoiceRevision_invoiceId_idx" ON "InvoiceRevision"("invoiceId");

ALTER TABLE "VendorInvoiceSettings" ADD CONSTRAINT "VendorInvoiceSettings_vendorId_fkey" FOREIGN KEY ("vendorId") REFERENCES "Vendor"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "Invoice" ADD CONSTRAINT "Invoice_vendorId_fkey" FOREIGN KEY ("vendorId") REFERENCES "Vendor"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "Invoice" ADD CONSTRAINT "Invoice_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "InvoiceItem" ADD CONSTRAINT "InvoiceItem_invoiceId_fkey" FOREIGN KEY ("invoiceId") REFERENCES "Invoice"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "InvoiceItem" ADD CONSTRAINT "InvoiceItem_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "InvoiceRevision" ADD CONSTRAINT "InvoiceRevision_invoiceId_fkey" FOREIGN KEY ("invoiceId") REFERENCES "Invoice"("id") ON DELETE CASCADE ON UPDATE CASCADE;
