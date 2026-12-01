import { prisma } from "../lib/prisma.js";
import { highlightReasons } from "../lib/productHighlights.js";
import { presentProducts, productPlaceWhere } from "../lib/salePointPublic.js";
import { loadRankingSignals } from "./productRankingSignals.service.js";

// Productos de UNA tienda que hoy cumplen para salir en la tarjeta destacada de la portada (panel y resumen semanal).
// Mismas reglas de visibilidad que la portada (search.controller.js).
export async function vendorHomeHighlights(vendorId, { take = 5 } = {}) {
  const rows = await prisma.product.findMany({
    where: {
      vendorId,
      isActive: true,
      hiddenFromStore: false,
      overQuota: false,
      NOT: { availableForTableMenu: true, vendor: { menuPublic: false } },
      AND: [productPlaceWhere()],
      vendor: { isBlocked: false, status: "ACTIVE", isPrivate: false, deletedAt: null },
    },
    include: { vendor: { select: { verificationStatus: true } }, priceTiers: true },
  });
  if (!rows.length) return [];
  const products = await presentProducts(rows);
  const { reviewStats } = await loadRankingSignals(products.map((p) => p.id));
  const reasons = await highlightReasons(products, reviewStats);
  return products
    .filter((p) => reasons.has(p.id))
    .slice(0, take)
    .map((p) => ({ productId: p.id, name: p.name, slug: p.slug, image: p.images[0] ?? null, label: reasons.get(p.id).label, reason: reasons.get(p.id).reason }));
}
