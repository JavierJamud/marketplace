-- Bloque 162, fase 2: envío propio de cada punto de venta y marca de "en pausa por el tope del plan".

ALTER TABLE "SalePoint" ADD COLUMN "pausedByPlan" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN "shippingMode" "ShippingMode",
ADD COLUMN "shippingLocal" DECIMAL(12,2),
ADD COLUMN "shippingOther" DECIMAL(12,2),
ADD COLUMN "shippingCurrency" TEXT;
