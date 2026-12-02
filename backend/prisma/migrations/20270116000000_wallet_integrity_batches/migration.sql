-- Billetera de agentes: firma de movimientos, libro inmutable y solicitudes de pago agrupadas.
ALTER TYPE "VendorNotificationType" ADD VALUE IF NOT EXISTS 'WALLET_TAMPERED';

ALTER TABLE "StaffWalletEntry" ADD COLUMN "signature" TEXT;
ALTER TABLE "StaffPayoutRequest" ADD COLUMN "batchId" TEXT;
CREATE INDEX "StaffPayoutRequest_batchId_idx" ON "StaffPayoutRequest"("batchId");

-- Los movimientos de la billetera son un libro: no se modifican ni se borran. Lo único permitido es que, si se borra el pedido,
-- el movimiento suelte su vínculo con la línea del pedido (conserva el código del pedido, el producto y el cliente), y que se
-- borren junto con la cuenta del usuario si esa cuenta deja de existir. Una corrección es un movimiento nuevo (ADJUSTMENT).
CREATE OR REPLACE FUNCTION staff_wallet_entry_guard() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF EXISTS (SELECT 1 FROM "VendorStaff" WHERE "id" = OLD."vendorStaffId") THEN
      RAISE EXCEPTION 'Los movimientos de la billetera no se pueden borrar.';
    END IF;
    RETURN OLD;
  END IF;
  IF NEW."orderItemId" IS NULL AND OLD."orderItemId" IS NOT NULL
     AND (to_jsonb(NEW) - 'orderItemId') = (to_jsonb(OLD) - 'orderItemId') THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'Los movimientos de la billetera no se pueden modificar.';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER staff_wallet_entry_guard
  BEFORE UPDATE OR DELETE ON "StaffWalletEntry"
  FOR EACH ROW EXECUTE FUNCTION staff_wallet_entry_guard();
