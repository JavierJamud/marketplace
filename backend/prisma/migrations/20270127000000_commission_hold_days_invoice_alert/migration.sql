-- Plazo propio de cada tienda para liberar comisiones y aviso de factura cuyo pedido se anuló.
ALTER TABLE "Vendor" ADD COLUMN "commissionHoldDays" INTEGER;
ALTER TYPE "VendorNotificationType" ADD VALUE IF NOT EXISTS 'INVOICE_ORDER_CANCELLED';
