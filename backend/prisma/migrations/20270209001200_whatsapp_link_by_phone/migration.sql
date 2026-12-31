-- Vincular el WhatsApp de la plataforma con un código (número de teléfono), además del QR.
ALTER TABLE "WhatsappSession" ADD COLUMN "pairPhone" TEXT;
ALTER TABLE "WhatsappSession" ADD COLUMN "pairCode" TEXT;
ALTER TABLE "WhatsappSession" ADD COLUMN "linkRequestedAt" TIMESTAMP(3);
