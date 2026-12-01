-- Acceso de soporte al panel de una tienda, autorizado por la propia tienda.
CREATE TYPE "SupportAccessStatus" AS ENUM ('PENDING', 'ACTIVE', 'REJECTED', 'REVOKED', 'CLOSED');
ALTER TYPE "VendorNotificationType" ADD VALUE 'SUPPORT_ACCESS';

CREATE TABLE "SupportAccess" (
    "id" TEXT NOT NULL,
    "vendorId" TEXT NOT NULL,
    "status" "SupportAccessStatus" NOT NULL DEFAULT 'PENDING',
    "reason" TEXT,
    "requestedById" TEXT,
    "requestedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "grantedById" TEXT,
    "grantedAt" TIMESTAMP(3),
    "expiresAt" TIMESTAMP(3),
    "endedAt" TIMESTAMP(3),

    CONSTRAINT "SupportAccess_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "SupportAccess_vendorId_requestedAt_idx" ON "SupportAccess"("vendorId", "requestedAt");
ALTER TABLE "SupportAccess" ADD CONSTRAINT "SupportAccess_vendorId_fkey" FOREIGN KEY ("vendorId") REFERENCES "Vendor"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "SupportAccessAction" (
    "id" TEXT NOT NULL,
    "accessId" TEXT NOT NULL,
    "adminId" TEXT NOT NULL,
    "method" TEXT NOT NULL,
    "path" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "status" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SupportAccessAction_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "SupportAccessAction_accessId_createdAt_idx" ON "SupportAccessAction"("accessId", "createdAt");
ALTER TABLE "SupportAccessAction" ADD CONSTRAINT "SupportAccessAction_accessId_fkey" FOREIGN KEY ("accessId") REFERENCES "SupportAccess"("id") ON DELETE CASCADE ON UPDATE CASCADE;
