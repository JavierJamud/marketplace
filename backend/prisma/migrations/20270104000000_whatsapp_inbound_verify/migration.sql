-- Bloque 172: la persona verifica su WhatsApp enviando un código al número de la plataforma.
ALTER TABLE "WhatsappVerification" ADD COLUMN "verifiedAt" TIMESTAMP(3),
  ADD COLUMN "fromPhone" TEXT;

CREATE INDEX "WhatsappVerification_codeHash_idx" ON "WhatsappVerification"("codeHash");
