ALTER TABLE "Vendor" ADD COLUMN "activationReviewAt" TIMESTAMP(3);
ALTER TABLE "Vendor" ADD COLUMN "activationFixReason" TEXT;
ALTER TABLE "Vendor" ADD COLUMN "activationFixSections" TEXT[] DEFAULT ARRAY[]::TEXT[];
