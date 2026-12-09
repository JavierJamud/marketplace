import { prisma } from "../lib/prisma.js";
import { AppError } from "../utils/AppError.js";
import { storeProductsWhere } from "../lib/storeSections.js";

// Inventario de una tienda para el agente que ella aprobó: los mismos productos que ve el público, SOLO LECTURA (no se edita nada),
// para compartirlos con su código. Trae las existencias reales y lo que gana por unidad; nunca costos, ventas ni datos de clientes.

const TAKE = 60;

export async function listStoreProducts(req, res) {
  const agent = await prisma.salesAgent.findUnique({ where: { userId: req.user.id }, select: { id: true, code: true, user: { select: { fullName: true } } } });
  if (!agent) throw new AppError("No tienes un perfil de agente de ventas.", 404);
  const m = await prisma.agentMembership.findFirst({
    where: { id: req.params.id, agentId: agent.id, status: "APPROVED" },
    select: { commissionType: true, commissionValue: true, commissionCurrency: true, vendor: { select: { id: true, slug: true, companyName: true, logoUrl: true, color: true, menuPublic: true, isBlocked: true, status: true } } },
  });
  if (!m) throw new AppError("No trabajas con esa tienda.", 404);
  const v = m.vendor;
  if (v.isBlocked || v.status !== "ACTIVE") throw new AppError("Esa tienda no está disponible ahora.", 409);

  const q = String(req.query.q ?? "").trim().slice(0, 60);
  const rows = await prisma.product.findMany({
    where: { ...storeProductsWhere(v), ...(q ? { name: { contains: q, mode: "insensitive" } } : {}) },
    orderBy: [{ salesCount: "desc" }, { name: "asc" }],
    take: TAKE,
    select: { id: true, name: true, slug: true, price: true, oldPrice: true, currency: true, stock: true, unlimitedStock: true, images: true },
  });
  res.json({
    agent: { code: agent.code, name: agent.user.fullName },
    store: { slug: v.slug, name: v.companyName, logoUrl: v.logoUrl, color: v.color },
    // Cómo le paga esta tienda: con porcentaje, la ganancia por UNIDAD sale sola del precio del producto (4 % de 25 USD = 1 USD por unidad,
    // 6 unidades = 6 USD); con monto fijo se gana una vez por pedido.
    commission: m.commissionType ? { type: m.commissionType, value: Number(m.commissionValue), currency: m.commissionCurrency } : null,
    products: rows.map((p) => {
      const price = Number(p.price);
      const perUnit = m.commissionType === "PERCENT" ? Math.round(price * Number(m.commissionValue)) / 100 : null;
      return {
        id: p.id, name: p.name, slug: p.slug, price, oldPrice: p.oldPrice != null ? Number(p.oldPrice) : null, currency: p.currency,
        inStock: p.unlimitedStock || p.stock > 0,
        // Existencias reales de la tienda: cuántas unidades quedan (null = disponible siempre).
        stock: p.unlimitedStock ? null : Math.max(0, p.stock),
        earnPerUnit: perUnit,
        image: p.images?.[0] ?? null,
      };
    }),
  });
}
