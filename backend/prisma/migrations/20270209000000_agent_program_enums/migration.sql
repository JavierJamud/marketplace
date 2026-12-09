-- Valores nuevos de enum del programa de agentes de ventas (en su propia migración: un valor nuevo no se puede usar en la misma transacción).
ALTER TYPE "VendorNotificationType" ADD VALUE IF NOT EXISTS 'AGENT_REQUEST';
ALTER TYPE "VendorNotificationType" ADD VALUE IF NOT EXISTS 'AGENT_PAYOUT_REQUEST';
ALTER TYPE "EmailType" ADD VALUE IF NOT EXISTS 'AGENT_PROGRAM';
