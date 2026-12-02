-- Reporte de intentos no autorizados, términos de uso del equipo y agentes siempre limitados a sus pedidos.
ALTER TYPE "EmailType" ADD VALUE IF NOT EXISTS 'STAFF_SECURITY_ALERT';

ALTER TABLE "VendorStaff" ADD COLUMN "termsAcceptedAt" TIMESTAMP(3);
ALTER TABLE "VendorStaff" ADD COLUMN "termsVersion" TEXT;

-- Todo agente de ventas ve solo los pedidos con su código (también los viejos) y recibe el aviso de los suyos.
UPDATE "VendorStaff" SET "ordersOnlyOwn" = true, "receivesOrderNotifications" = true WHERE "staffType" = 'SALES_AGENT';
