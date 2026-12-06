-- Activación de tiendas nuevas por su primer pago (sin plan gratis). Todo lo existente queda ACTIVE y el interruptor apagado.
CREATE TYPE "VendorActivationStatus" AS ENUM ('ACTIVE', 'AWAITING_PAYMENT', 'IN_REVIEW');

ALTER TABLE "Vendor"
  ADD COLUMN "activationStatus" "VendorActivationStatus" NOT NULL DEFAULT 'ACTIVE',
  ADD COLUMN "activationRequestedAt" TIMESTAMP(3),
  ADD COLUMN "activatedAt" TIMESTAMP(3);

ALTER TABLE "SubscriptionPayment"
  ADD COLUMN "takenById" TEXT,
  ADD COLUMN "takenAt" TIMESTAMP(3),
  ADD COLUMN "rejectedAt" TIMESTAMP(3),
  ADD COLUMN "rejectReason" TEXT,
  ADD COLUMN "reviewReminderStage" INTEGER NOT NULL DEFAULT 0;

ALTER TABLE "SiteSettings"
  ADD COLUMN "requirePaymentToActivate" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "activationReviewHours" INTEGER NOT NULL DEFAULT 24;

CREATE INDEX "Vendor_activationStatus_idx" ON "Vendor"("activationStatus");
