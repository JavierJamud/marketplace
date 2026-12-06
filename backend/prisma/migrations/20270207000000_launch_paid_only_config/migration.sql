-- Arranque de "todas las tiendas pagan": enciende el pago obligatorio, pone la fecha única (31 de enero de 2027, fin del día en
-- hora de Cuba) y la oferta de Navidad (7 de diciembre al 6 de enero, desde 12 meses). El admin puede cambiar todo en Activaciones.
-- Los precios de los planes no se tocan: son los que el dueño ya puso.
UPDATE "SiteSettings"
SET "requirePaymentToActivate" = true,
    "planChoiceDeadline" = TIMESTAMP '2027-02-01 04:59:59.999',
    "planPromoEnabled" = true,
    "planPromoName" = 'Oferta de Navidad',
    "planPromoStartsAt" = TIMESTAMP '2026-12-07 05:00:00',
    "planPromoEndsAt" = TIMESTAMP '2027-01-07 04:59:59.999',
    "planPromoMinMonths" = 12;

UPDATE "PlanConfig" SET "promoDiscountCup" = 15, "promoDiscountUsd" = 15 WHERE "planType" = 'REGULAR';
UPDATE "PlanConfig" SET "promoDiscountCup" = 20, "promoDiscountUsd" = 20 WHERE "planType" = 'STANDARD';
UPDATE "PlanConfig" SET "promoDiscountCup" = 25, "promoDiscountUsd" = 25 WHERE "planType" = 'BUSINESS';
UPDATE "PlanConfig" SET "promoDiscountCup" = 30, "promoDiscountUsd" = 30 WHERE "planType" = 'ENTERPRISE';
