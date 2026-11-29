-- Bloque 171: avisos de mesa por WhatsApp al personal y recordatorio de cuentas abiertas.
ALTER TABLE "Vendor" ADD COLUMN "tableReminderMinutes" INTEGER NOT NULL DEFAULT 30,
  ADD COLUMN "whatsappTablesToStore" BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE "VendorStaff" ADD COLUMN "whatsappTables" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "whatsappVerifiedPhone" TEXT,
  ADD COLUMN "whatsappVerifiedAt" TIMESTAMP(3);

ALTER TABLE "TableOrder" ADD COLUMN "waiterReminderAt" TIMESTAMP(3),
  ADD COLUMN "waiterReminderCount" INTEGER NOT NULL DEFAULT 0;
