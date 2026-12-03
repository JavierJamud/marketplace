-- Comisiones en proceso: se ven al instante pero se pueden pedir solo desde availableAt (entrega + plazo de reclamo de la tienda).
ALTER TABLE "StaffWalletEntry" ADD COLUMN "availableAt" TIMESTAMP(3);
