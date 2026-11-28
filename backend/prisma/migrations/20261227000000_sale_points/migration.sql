-- Bloque 162: puntos de venta. Existencia, precio y moneda por punto; un pedido sale de un solo punto. No crea filas para las
-- tiendas que ya existen: con un solo punto todo sigue como hasta ahora.

-- AlterTable
ALTER TABLE "Order" ADD COLUMN     "fulfillment" TEXT,
ADD COLUMN     "pointId" TEXT,
ADD COLUMN     "pointName" TEXT;

-- AlterTable
ALTER TABLE "PlanConfig" ADD COLUMN     "maxSalePoints" INTEGER;

-- AlterTable
ALTER TABLE "Product" ADD COLUMN     "soldAtMain" BOOLEAN NOT NULL DEFAULT true;

-- CreateTable
CREATE TABLE "SalePoint" (
    "id" TEXT NOT NULL,
    "vendorId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "countryId" TEXT,
    "provinceId" TEXT,
    "stateOther" TEXT,
    "municipalityId" TEXT,
    "address" TEXT,
    "whatsapp" TEXT,
    "pickupEnabled" BOOLEAN NOT NULL DEFAULT true,
    "deliveryEnabled" BOOLEAN NOT NULL DEFAULT true,
    "isMain" BOOLEAN NOT NULL DEFAULT false,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SalePoint_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SalePointZone" (
    "id" TEXT NOT NULL,
    "pointId" TEXT NOT NULL,
    "countryId" TEXT,
    "provinceId" TEXT,
    "stateOther" TEXT,

    CONSTRAINT "SalePointZone_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ProductPoint" (
    "id" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "pointId" TEXT NOT NULL,
    "stock" INTEGER NOT NULL DEFAULT 0,
    "unlimitedStock" BOOLEAN NOT NULL DEFAULT false,
    "sizeStock" JSONB,
    "price" DECIMAL(12,2),
    "oldPrice" DECIMAL(12,2),
    "currency" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ProductPoint_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "SalePoint_vendorId_idx" ON "SalePoint"("vendorId");

-- CreateIndex
CREATE INDEX "SalePoint_provinceId_idx" ON "SalePoint"("provinceId");

-- CreateIndex
CREATE INDEX "SalePointZone_pointId_idx" ON "SalePointZone"("pointId");

-- CreateIndex
CREATE INDEX "SalePointZone_provinceId_idx" ON "SalePointZone"("provinceId");

-- CreateIndex
CREATE INDEX "ProductPoint_pointId_idx" ON "ProductPoint"("pointId");

-- CreateIndex
CREATE UNIQUE INDEX "ProductPoint_productId_pointId_key" ON "ProductPoint"("productId", "pointId");

-- AddForeignKey
ALTER TABLE "Order" ADD CONSTRAINT "Order_pointId_fkey" FOREIGN KEY ("pointId") REFERENCES "SalePoint"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SalePoint" ADD CONSTRAINT "SalePoint_vendorId_fkey" FOREIGN KEY ("vendorId") REFERENCES "Vendor"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SalePoint" ADD CONSTRAINT "SalePoint_countryId_fkey" FOREIGN KEY ("countryId") REFERENCES "Country"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SalePoint" ADD CONSTRAINT "SalePoint_provinceId_fkey" FOREIGN KEY ("provinceId") REFERENCES "Province"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SalePoint" ADD CONSTRAINT "SalePoint_municipalityId_fkey" FOREIGN KEY ("municipalityId") REFERENCES "Municipality"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SalePointZone" ADD CONSTRAINT "SalePointZone_pointId_fkey" FOREIGN KEY ("pointId") REFERENCES "SalePoint"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SalePointZone" ADD CONSTRAINT "SalePointZone_countryId_fkey" FOREIGN KEY ("countryId") REFERENCES "Country"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SalePointZone" ADD CONSTRAINT "SalePointZone_provinceId_fkey" FOREIGN KEY ("provinceId") REFERENCES "Province"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProductPoint" ADD CONSTRAINT "ProductPoint_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProductPoint" ADD CONSTRAINT "ProductPoint_pointId_fkey" FOREIGN KEY ("pointId") REFERENCES "SalePoint"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Puntos de venta por plan (editables en Admin > Suscripciones). null = sin límite. El punto principal cuenta.
UPDATE "PlanConfig" SET "maxSalePoints" = CASE "planType"
  WHEN 'REGULAR' THEN 1
  WHEN 'STANDARD' THEN 3
  WHEN 'BUSINESS' THEN 10
  WHEN 'ENTERPRISE' THEN NULL
  ELSE "maxProvinces" -- planes creados por el admin: tantos puntos como provincias permiten
END;

INSERT INTO "PlanFeature" ("key", "label", "description", "group", "kind", "column", "requiresBadge", "publicLabel", "unlimitedLabel", "sortOrder", "isActive", "updatedAt")
VALUES ('maxSalePoints', 'Puntos de venta', 'Cuántos lugares puede tener una tienda, cada uno con sus existencias y, si quiere, sus precios. Cuenta el punto principal: 1 = un solo lugar. Los que pasan del tope quedan en pausa sin borrarse. Vacío = sin límite.', 'Ventas', 'limit', 'maxSalePoints', false, 'Hasta {n} {punto de venta|puntos de venta}', 'Puntos de venta sin límite', 25, true, CURRENT_TIMESTAMP)
ON CONFLICT ("key") DO NOTHING;

-- La caja se llamaba "Caja (punto de venta)" y se confundía con los puntos de venta. Solo si nadie cambió el nombre.
UPDATE "PlanFeature" SET "label" = 'Caja de cobro', "updatedAt" = CURRENT_TIMESTAMP WHERE "key" = 'allowPos' AND "label" = 'Caja (punto de venta)';
