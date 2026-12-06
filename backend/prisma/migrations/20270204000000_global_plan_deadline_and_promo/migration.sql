-- Fecha única para que TODAS las tiendas sin un plan de pago elijan uno (la pone el admin) y oferta de temporada (Navidad)
-- por pagar 12 meses o más. Todo lo existente queda como estaba: sin fecha y con la oferta apagada.
ALTER TABLE "SiteSettings"
  ADD COLUMN "planChoiceDeadline" TIMESTAMP(3),
  ADD COLUMN "planPromoEnabled" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "planPromoName" TEXT NOT NULL DEFAULT 'Oferta de Navidad',
  ADD COLUMN "planPromoStartsAt" TIMESTAMP(3),
  ADD COLUMN "planPromoEndsAt" TIMESTAMP(3),
  ADD COLUMN "planPromoMinMonths" INTEGER NOT NULL DEFAULT 12;

ALTER TABLE "PlanConfig"
  ADD COLUMN "promoDiscountCup" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "promoDiscountUsd" INTEGER NOT NULL DEFAULT 0;
