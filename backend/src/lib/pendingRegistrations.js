// Registros sin terminar: cuentas de vendedor que confirmaron su correo y nunca crearon la tienda. Las usan el resumen
// semanal del admin, la tarjeta de Configuración y el recordatorio automático (jobs/storeSetupReminder.job.js).
import { prisma } from "./prisma.js";

const DAY_MS = 24 * 60 * 60 * 1000;

// Con más de un día: quien se registró hace un rato todavía puede estar terminando.
export const pendingRegistrationWhere = (now = new Date()) => ({
  role: "VENDOR",
  deletedAt: null,
  deletionRequestedAt: null,
  isSuspended: false,
  vendor: null,
  createdAt: { lt: new Date(now.getTime() - DAY_MS) },
});

export async function pendingRegistrations({ limit = 20, now = new Date() } = {}) {
  const where = pendingRegistrationWhere(now);
  const [total, rows] = await Promise.all([
    prisma.user.count({ where }),
    prisma.user.findMany({ where, orderBy: { createdAt: "desc" }, take: limit, select: { id: true, fullName: true, email: true, phone: true, createdAt: true, storeSetupReminderAt: true } }),
  ]);
  return { total, people: rows.map((u) => ({ ...u, days: Math.floor((now.getTime() - u.createdAt.getTime()) / DAY_MS) })) };
}
