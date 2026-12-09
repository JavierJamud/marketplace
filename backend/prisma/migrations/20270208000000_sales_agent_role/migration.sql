-- Programa de agentes de ventas: rol nuevo para la cuenta propia del agente. Va solo en esta migración porque un valor nuevo de
-- un enum no se puede usar en la misma transacción en que se crea (los índices de la siguiente lo usan).
ALTER TYPE "Role" ADD VALUE IF NOT EXISTS 'SALES_AGENT';
