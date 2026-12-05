-- Agradecimiento con enlace para reseñar (sin iniciar sesión) y aviso de pedido entregado automáticamente.
ALTER TYPE "EmailType" ADD VALUE IF NOT EXISTS 'REVIEW_INVITATION';
ALTER TYPE "VendorNotificationType" ADD VALUE IF NOT EXISTS 'ORDER_AUTO_DELIVERED';

CREATE TABLE "ReviewInvitation" (
    "id" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "vendorId" TEXT NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "email" TEXT,
    "mode" TEXT NOT NULL DEFAULT 'AUTO',
    "sentAt" TIMESTAMP(3),
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "openedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ReviewInvitation_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "ReviewInvitation_orderId_key" ON "ReviewInvitation"("orderId");
CREATE UNIQUE INDEX "ReviewInvitation_tokenHash_key" ON "ReviewInvitation"("tokenHash");
CREATE INDEX "ReviewInvitation_vendorId_createdAt_idx" ON "ReviewInvitation"("vendorId", "createdAt");
ALTER TABLE "ReviewInvitation" ADD CONSTRAINT "ReviewInvitation_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ReviewInvitation" ADD CONSTRAINT "ReviewInvitation_vendorId_fkey" FOREIGN KEY ("vendorId") REFERENCES "Vendor"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "Review" ADD COLUMN "invitationId" TEXT;
ALTER TABLE "Review" ADD CONSTRAINT "Review_invitationId_fkey" FOREIGN KEY ("invitationId") REFERENCES "ReviewInvitation"("id") ON DELETE SET NULL ON UPDATE CASCADE;
-- Una reseña por producto en cada invitación (la general, sin producto, también una).
CREATE UNIQUE INDEX "Review_invitationId_productId_key" ON "Review"("invitationId", "productId");
