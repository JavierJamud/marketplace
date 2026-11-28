-- Bloque 162, caja por punto: cada venta de caja y cada movimiento de efectivo queda en su punto de venta (vacío = el
-- principal, como todo lo anterior), y el aviso de poco stock recuerda qué punto ya avisó.

ALTER TABLE "PosSale" ADD COLUMN "pointId" TEXT;
ALTER TABLE "CashEntry" ADD COLUMN "pointId" TEXT;
ALTER TABLE "ProductPoint" ADD COLUMN "lowStockNotifiedAt" TIMESTAMP(3);

CREATE INDEX "PosSale_pointId_idx" ON "PosSale"("pointId");
CREATE INDEX "CashEntry_pointId_idx" ON "CashEntry"("pointId");

ALTER TABLE "PosSale" ADD CONSTRAINT "PosSale_pointId_fkey" FOREIGN KEY ("pointId") REFERENCES "SalePoint"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "CashEntry" ADD CONSTRAINT "CashEntry_pointId_fkey" FOREIGN KEY ("pointId") REFERENCES "SalePoint"("id") ON DELETE SET NULL ON UPDATE CASCADE;
