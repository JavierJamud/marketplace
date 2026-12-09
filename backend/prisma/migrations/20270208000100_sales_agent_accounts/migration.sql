-- Cuenta de agente de ventas: un tercer lado, aparte de cliente y negocio (src/lib/accountRealm.js). El correo es único dentro de
-- cada lado; el de negocio ya no incluye al agente.
DROP INDEX "User_email_business_key";
CREATE UNIQUE INDEX "User_email_business_key" ON "User"("email") WHERE "role" NOT IN ('CUSTOMER', 'SALES_AGENT');
CREATE UNIQUE INDEX "User_email_agent_key" ON "User"("email") WHERE "role" = 'SALES_AGENT';

-- Registro pendiente: uno por correo y por tipo (cliente, tienda o agente).
ALTER TABLE "PendingRegistration" ADD COLUMN "forAgent" BOOLEAN NOT NULL DEFAULT false;
DROP INDEX "PendingRegistration_email_forStore_key";
CREATE UNIQUE INDEX "PendingRegistration_email_forStore_forAgent_key" ON "PendingRegistration"("email", "forStore", "forAgent");

-- Perfil del agente: código único, verificación de identidad y términos.
CREATE TABLE "SalesAgent" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "idDocumentType" "IdDocumentType",
    "idNumber" TEXT,
    "idPhotoFrontUrl" TEXT,
    "idPhotoBackUrl" TEXT,
    "selfieUrl" TEXT,
    "selfieVideoUrl" TEXT,
    "kycSubmittedAt" TIMESTAMP(3),
    "termsAcceptedAt" TIMESTAMP(3),
    "termsVersion" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "SalesAgent_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "SalesAgent_userId_key" ON "SalesAgent"("userId");
CREATE UNIQUE INDEX "SalesAgent_code_key" ON "SalesAgent"("code");
ALTER TABLE "SalesAgent" ADD CONSTRAINT "SalesAgent_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
