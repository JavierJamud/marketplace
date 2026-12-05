-- Las reseñas que llegan por el enlace del correo son de la tienda y solo nombran lo que se compró.
DROP INDEX IF EXISTS "Review_invitationId_productId_key";
ALTER TABLE "Review" ADD COLUMN "purchasedItem" TEXT;
ALTER TABLE "Review" ADD COLUMN "invitationProductId" TEXT;
CREATE UNIQUE INDEX "Review_invitationId_invitationProductId_key" ON "Review"("invitationId", "invitationProductId");
