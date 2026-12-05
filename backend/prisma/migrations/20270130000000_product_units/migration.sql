-- Series o códigos por unidad: cada panel, equipo, etc. se registra aparte y se descuenta al vender.
CREATE TYPE "ProductUnitStatus" AS ENUM ('AVAILABLE', 'RESERVED', 'SOLD');

ALTER TABLE "Product" ADD COLUMN "serialTracking" BOOLEAN NOT NULL DEFAULT false;

CREATE TABLE "ProductUnit" (
  "id" TEXT NOT NULL,
  "vendorId" TEXT NOT NULL,
  "productId" TEXT NOT NULL,
  "code" TEXT NOT NULL,
  "status" "ProductUnitStatus" NOT NULL DEFAULT 'AVAILABLE',
  "orderItemId" TEXT,
  "reservedAt" TIMESTAMP(3),
  "soldAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ProductUnit_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "ProductUnit_vendorId_code_key" ON "ProductUnit"("vendorId", "code");
CREATE INDEX "ProductUnit_productId_status_createdAt_idx" ON "ProductUnit"("productId", "status", "createdAt");
CREATE INDEX "ProductUnit_orderItemId_idx" ON "ProductUnit"("orderItemId");

ALTER TABLE "ProductUnit" ADD CONSTRAINT "ProductUnit_vendorId_fkey" FOREIGN KEY ("vendorId") REFERENCES "Vendor"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ProductUnit" ADD CONSTRAINT "ProductUnit_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ProductUnit" ADD CONSTRAINT "ProductUnit_orderItemId_fkey" FOREIGN KEY ("orderItemId") REFERENCES "OrderItem"("id") ON DELETE SET NULL ON UPDATE CASCADE;
