-- Tienda nueva con el pago guardado a la que el equipo le devolvió algún dato para corregir.
ALTER TYPE "VendorActivationStatus" ADD VALUE IF NOT EXISTS 'NEEDS_FIXES';
