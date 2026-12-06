-- Pausar los pedidos con entrega sin borrar la configuración de envíos ni de zonas.
ALTER TABLE "Vendor"
  ADD COLUMN "deliveryPausedAt" TIMESTAMP(3),
  ADD COLUMN "deliveryPausedNote" TEXT;
