-- Ubicación exacta del negocio (pin en el mapa). La pone el dueño; sin ella la tienda no sale en el mapa público.
ALTER TABLE "Vendor"
  ADD COLUMN "latitude" DOUBLE PRECISION,
  ADD COLUMN "longitude" DOUBLE PRECISION;
CREATE INDEX "Vendor_latitude_longitude_idx" ON "Vendor" ("latitude", "longitude") WHERE "latitude" IS NOT NULL;
