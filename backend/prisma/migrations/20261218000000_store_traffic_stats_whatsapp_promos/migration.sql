-- Bloque 157: vistas y tiempo por producto y por día, visitas por hora de cada tienda, y ofertas por WhatsApp a clientes que lo eligen.

-- CreateTable
CREATE TABLE "ProductDailyStat" (
    "productId" TEXT NOT NULL,
    "vendorId" TEXT NOT NULL,
    "day" DATE NOT NULL,
    "views" INTEGER NOT NULL DEFAULT 0,
    "dwellMs" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "ProductDailyStat_pkey" PRIMARY KEY ("productId","day")
);

-- CreateIndex
CREATE INDEX "ProductDailyStat_vendorId_day_idx" ON "ProductDailyStat"("vendorId", "day");

-- AddForeignKey
ALTER TABLE "ProductDailyStat" ADD CONSTRAINT "ProductDailyStat_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- CreateTable
CREATE TABLE "VendorHourlyStat" (
    "vendorId" TEXT NOT NULL,
    "day" DATE NOT NULL,
    "hour" INTEGER NOT NULL,
    "views" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "VendorHourlyStat_pkey" PRIMARY KEY ("vendorId","day","hour")
);

-- CreateIndex
CREATE INDEX "VendorHourlyStat_day_idx" ON "VendorHourlyStat"("day");

-- AddForeignKey
ALTER TABLE "VendorHourlyStat" ADD CONSTRAINT "VendorHourlyStat_vendorId_fkey" FOREIGN KEY ("vendorId") REFERENCES "Vendor"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AlterTable
ALTER TABLE "User" ADD COLUMN "whatsappPromos" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN "lastWhatsappPromoAt" TIMESTAMP(3);
