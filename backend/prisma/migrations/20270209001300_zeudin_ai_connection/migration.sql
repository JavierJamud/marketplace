-- ZeuDin IA: única conexión de IA. Columnas nuevas y opcionales en Integration; las claves y tablas de los proveedores
-- anteriores (AiModelConfig, AiModelHealth, AiUsage) se quedan sin uso para poder volver atrás.
ALTER TABLE "Integration" ADD COLUMN "baseUrl" TEXT;
ALTER TABLE "Integration" ADD COLUMN "checkStatus" TEXT;
ALTER TABLE "Integration" ADD COLUMN "checkedAt" TIMESTAMP(3);
ALTER TABLE "Integration" ADD COLUMN "checkInfo" JSONB;
