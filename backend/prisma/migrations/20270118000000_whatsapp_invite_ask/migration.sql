-- Confirmar el WhatsApp de un usuario nuevo: la plataforma le escribe y la persona responde ACEPTAR o RECHAZAR.
ALTER TABLE "WhatsappVerification" ADD COLUMN "mode" TEXT NOT NULL DEFAULT 'CODE';
ALTER TABLE "WhatsappVerification" ADD COLUMN "declinedAt" TIMESTAMP(3);
