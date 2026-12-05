import { prisma } from "../lib/prisma.js";
import { AppError } from "../utils/AppError.js";

// Registrar un pedido directo (por llamada, WhatsApp o en el almacén): lo hace la tienda, o un usuario de la tienda al que se le
// permitió crear pedidos directo. Quien cobra comisión no entra: propone el pedido y la tienda lo aprueba (ver agentOrders.controller).
// Esto solo decide si el usuario tiene el permiso; el acceso a la sección Pedidos lo siguen comprobando requireVendorAccess/Write.
export async function requireDirectOrders(req, _res, next) {
  if (!req.user) throw new AppError("No autenticado.", 401);
  if (req.user.role === "VENDOR") return next();
  if (req.user.role === "VENDOR_STAFF") {
    const staff = await prisma.vendorStaff.findUnique({ where: { userId: req.user.id }, select: { isActive: true, profileConfirmedAt: true, directOrders: true, commissionPercent: true } });
    if (staff?.isActive && staff.profileConfirmedAt && staff.directOrders && !(Number(staff.commissionPercent) > 0)) return next();
    throw new AppError("La tienda no te dio permiso para crear pedidos directo. Puedes proponer uno si tienes ese permiso.", 403);
  }
  throw new AppError("No tienes permiso para esto.", 403);
}
