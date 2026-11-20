-- Bloque 160: último aviso y decisión del admin antes de pausar una tienda inactiva, avisos para crecer y bajadas de precio.

-- AlterEnum
ALTER TYPE "VendorNotificationType" ADD VALUE 'INACTIVITY_WARNING';
ALTER TYPE "VendorNotificationType" ADD VALUE 'GROWTH_TIP';

-- AlterTable
ALTER TABLE "Vendor" ADD COLUMN "inactivityWarnedAt" TIMESTAMP(3),
ADD COLUMN "inactivityGraceUntil" TIMESTAMP(3),
ADD COLUMN "inactivityReviewedAt" TIMESTAMP(3),
ADD COLUMN "lastShareNudgeAt" TIMESTAMP(3),
ADD COLUMN "lastStaleNudgeAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "Product" ADD COLUMN "editedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
ADD COLUMN "priceDropFrom" DECIMAL(12,2),
ADD COLUMN "priceDroppedAt" TIMESTAMP(3),
ADD COLUMN "priceDropNotifiedAt" TIMESTAMP(3);

-- Los productos que ya existen cuentan desde que se publicaron, no desde hoy.
UPDATE "Product" SET "editedAt" = COALESCE("activatedAt", "createdAt");

-- Las tiendas que ya estaban pausadas por inactividad no aparecen de golpe en la campanita del admin.
UPDATE "Vendor" SET "inactivityReviewedAt" = CURRENT_TIMESTAMP WHERE "status" = 'SUSPENDED';
