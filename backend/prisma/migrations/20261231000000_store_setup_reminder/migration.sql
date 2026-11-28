-- Recordatorio a quien se registró para vender y no creó su tienda.
ALTER TYPE "EmailType" ADD VALUE IF NOT EXISTS 'STORE_SETUP_REMINDER';
ALTER TABLE "User" ADD COLUMN "storeSetupReminderAt" TIMESTAMP(3);
ALTER TABLE "SiteSettings" ADD COLUMN "storeSetupReminderEnabled" BOOLEAN NOT NULL DEFAULT true;
