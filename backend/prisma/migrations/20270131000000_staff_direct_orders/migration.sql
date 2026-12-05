-- La tienda permite que un usuario cree pedidos directo (sin aprobación). No aplica a quien cobra comisión.
ALTER TABLE "VendorStaff" ADD COLUMN "directOrders" BOOLEAN NOT NULL DEFAULT false;
