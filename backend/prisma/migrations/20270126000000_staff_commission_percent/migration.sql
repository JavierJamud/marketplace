-- La comisión de un usuario es un porcentaje propio de sus ventas, definido al crearlo (antes la fijaba cada producto).
ALTER TABLE "VendorStaff" ADD COLUMN "commissionPercent" DECIMAL(5,2);
