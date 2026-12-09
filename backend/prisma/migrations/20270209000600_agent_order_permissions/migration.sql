ALTER TABLE "AgentMembership" ADD COLUMN "canCreateOrders" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "AgentMembership" ADD COLUMN "canManageOrders" BOOLEAN NOT NULL DEFAULT false;
