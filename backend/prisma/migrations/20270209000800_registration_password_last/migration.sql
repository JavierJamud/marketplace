-- La contraseña se pide al final del registro: el registro pendiente puede no tenerla todavía.
ALTER TABLE "PendingRegistration" ALTER COLUMN "passwordHash" DROP NOT NULL;
