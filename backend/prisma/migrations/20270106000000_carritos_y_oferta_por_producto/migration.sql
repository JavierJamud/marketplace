-- Productos en carritos (resumen semanal y ofertas de carrito) y códigos de descuento de un solo producto.
ALTER TABLE "DiscountCode" ADD COLUMN "productId" TEXT;

CREATE TABLE "ProductCartAdd" (
    "id" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "vendorId" TEXT NOT NULL,
    "cartKey" TEXT NOT NULL,
    "userId" TEXT,
    "day" DATE NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "removedAt" TIMESTAMP(3),
    "offerNotifiedAt" TIMESTAMP(3),
    CONSTRAINT "ProductCartAdd_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "ProductCartAdd_productId_cartKey_day_key" ON "ProductCartAdd"("productId", "cartKey", "day");
CREATE INDEX "ProductCartAdd_vendorId_createdAt_idx" ON "ProductCartAdd"("vendorId", "createdAt");
CREATE INDEX "ProductCartAdd_cartKey_removedAt_idx" ON "ProductCartAdd"("cartKey", "removedAt");
CREATE INDEX "ProductCartAdd_userId_vendorId_idx" ON "ProductCartAdd"("userId", "vendorId");

ALTER TABLE "ProductCartAdd" ADD CONSTRAINT "ProductCartAdd_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ProductCartAdd" ADD CONSTRAINT "ProductCartAdd_vendorId_fkey" FOREIGN KEY ("vendorId") REFERENCES "Vendor"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ProductCartAdd" ADD CONSTRAINT "ProductCartAdd_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Punto de partida con datos reales: los carritos de clientes con cuenta que se movieron en los últimos 30 días.
INSERT INTO "ProductCartAdd" ("id", "productId", "vendorId", "cartKey", "userId", "day", "createdAt", "lastSeenAt")
SELECT DISTINCT ON (p."id", cs."userId")
       'ini_' || md5(p."id" || cs."userId"), p."id", p."vendorId", 'u:' || cs."userId", cs."userId",
       (cs."updatedAt" AT TIME ZONE 'UTC' AT TIME ZONE 'America/Havana')::date, cs."updatedAt", cs."updatedAt"
FROM "CartSnapshot" cs
CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(cs."items") = 'array' THEN cs."items" ELSE '[]'::jsonb END) item
JOIN "Product" p ON p."id" = item->>'productId'
JOIN "Vendor" v ON v."id" = p."vendorId"
WHERE cs."updatedAt" >= now() - interval '30 days' AND cs."userId" <> v."userId";
