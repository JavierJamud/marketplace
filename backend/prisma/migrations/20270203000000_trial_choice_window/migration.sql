-- Al terminar la prueba gratis, con el interruptor "sin plan gratis" encendido, la tienda tiene unos días (por defecto 7) para elegir
-- un plan y pagar. Todo lo existente queda como estaba.
ALTER TABLE "Vendor"
  ADD COLUMN "planChoiceDueAt" TIMESTAMP(3),
  ADD COLUMN "planChoiceNoticeStage" INTEGER NOT NULL DEFAULT 0;

ALTER TABLE "SiteSettings" ADD COLUMN "trialChoiceDays" INTEGER NOT NULL DEFAULT 7;
