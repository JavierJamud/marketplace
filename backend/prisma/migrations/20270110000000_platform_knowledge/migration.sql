-- CreateTable
CREATE TABLE "PlatformKnowledge" (
    "id" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "kind" TEXT NOT NULL DEFAULT 'AUTO',
    "area" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "summary" TEXT NOT NULL,
    "recommendation" TEXT,
    "metrics" JSONB,
    "importance" INTEGER NOT NULL DEFAULT 2,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "learnedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PlatformKnowledge_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "PlatformKnowledge_key_key" ON "PlatformKnowledge"("key");

-- CreateIndex
CREATE INDEX "PlatformKnowledge_area_active_idx" ON "PlatformKnowledge"("area", "active");

-- CreateIndex
CREATE INDEX "PlatformKnowledge_kind_active_idx" ON "PlatformKnowledge"("kind", "active");
