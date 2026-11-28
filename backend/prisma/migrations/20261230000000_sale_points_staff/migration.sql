-- Bloque 162, personal por punto: un usuario del equipo puede quedar asignado a un punto de venta (vacío = toda la tienda).

ALTER TABLE "VendorStaff" ADD COLUMN "pointId" TEXT;

CREATE INDEX "VendorStaff_pointId_idx" ON "VendorStaff"("pointId");

ALTER TABLE "VendorStaff" ADD CONSTRAINT "VendorStaff_pointId_fkey" FOREIGN KEY ("pointId") REFERENCES "SalePoint"("id") ON DELETE SET NULL ON UPDATE CASCADE;
