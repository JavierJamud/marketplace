-- La tienda puede apagar sus avisos por WhatsApp sin perder el número confirmado (al encenderlos no se pide otro código).
ALTER TABLE "Vendor" ADD COLUMN "whatsappNoticesOff" BOOLEAN NOT NULL DEFAULT false;

-- Hasta ahora apagar los avisos borraba el número confirmado. Una tienda sin número confirmado que sí había confirmado uno
-- antes (o a la que el admin se los apagó) los apagó a propósito: queda apagada y no se activa abajo.
UPDATE "Vendor" v
SET "whatsappNoticesOff" = true
WHERE v."whatsappVerifiedPhone" IS NULL
  AND (
    EXISTS (
      SELECT 1 FROM "WhatsappVerification" w
      WHERE w."vendorId" = v."id" AND w."target" = 'VENDOR' AND w."consumedAt" IS NOT NULL
    )
    OR EXISTS (
      SELECT 1 FROM "ActivityLog" a
      WHERE a."vendorId" = v."id" AND a."action" = 'whatsapp_deactivated'
    )
  );

-- Pedido del dueño (2026-11-18): las tiendas que ya existen quedan suscritas a los avisos por WhatsApp en su número de ahora,
-- como si el admin se los hubiera activado. Las que se registren después eligen recibirlos y confirman el número con un código.
UPDATE "Vendor"
SET "whatsappVerifiedPhone" = '+' || regexp_replace("whatsapp", '\D', '', 'g'),
    "whatsappVerifiedAt" = now()
WHERE "deletedAt" IS NULL
  AND "whatsappNoticesOff" = false
  AND length(regexp_replace("whatsapp", '\D', '', 'g')) BETWEEN 8 AND 15
  AND (
    "whatsappVerifiedPhone" IS NULL
    OR regexp_replace("whatsappVerifiedPhone", '\D', '', 'g') <> regexp_replace("whatsapp", '\D', '', 'g')
  );
