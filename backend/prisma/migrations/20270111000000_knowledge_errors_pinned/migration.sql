-- AlterTable
ALTER TABLE "ErrorLog" ADD COLUMN "resolution" TEXT,
ADD COLUMN "resolvedAt" TIMESTAMP(3),
ADD COLUMN "resolvedById" TEXT;

-- AlterTable
ALTER TABLE "PlatformKnowledge" ADD COLUMN "pinned" BOOLEAN NOT NULL DEFAULT false;

-- Los errores ya resueltos conservan su fecha de creación como mejor aproximación.
UPDATE "ErrorLog" SET "resolvedAt" = "createdAt" WHERE "resolved" = true AND "resolvedAt" IS NULL;
