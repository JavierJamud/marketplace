-- Vencimiento sin días de gracia, avisos de 15/7/3/1 días, limpieza de cuentas sin pago, eliminación por inactividad,
-- reembolsos y rol de soporte. Todo lo existente queda como estaba.
ALTER TYPE "VendorActivationStatus" ADD VALUE IF NOT EXISTS 'AWAITING_PROFILE';
ALTER TYPE "Role" ADD VALUE IF NOT EXISTS 'SUPPORT';

ALTER TABLE "Vendor"
  ADD COLUMN "planExpiredAt" TIMESTAMP(3),
  ADD COLUMN "expiryNoticeDue" TIMESTAMP(3),
  ADD COLUMN "expiryNoticeStage" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "unpaidNoticeStage" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "inactivityDeleteAt" TIMESTAMP(3),
  ADD COLUMN "inactivityNoticeStage" INTEGER NOT NULL DEFAULT 0;

ALTER TABLE "SiteSettings" ADD COLUMN "unpaidAccountDeleteDays" INTEGER NOT NULL DEFAULT 14;

ALTER TABLE "SubscriptionPayment"
  ADD COLUMN "refundedAt" TIMESTAMP(3),
  ADD COLUMN "refundAmount" DECIMAL(12,2),
  ADD COLUMN "refundNote" TEXT,
  ADD COLUMN "refundedById" TEXT;
