import cron from "node-cron";
import { prisma } from "../lib/prisma.js";

// Bloque 160 (pedido del dueño, 2026-11-20): recordatorio para actualizar productos que llevan más de 60 días sin cambios
// (Product.editedAt: guardar, subir o quitar fotos). Lunes a las 10:30 de Cuba, como mucho uno al mes por tienda
// (Vendor.lastStaleNudgeAt). Sale como aviso GROWTH_TIP: campanita, push y WhatsApp "Tiendas: ideas para vender más".

const DAY = 24 * 60 * 60 * 1000;
const STALE_DAYS = 60;
const EVERY_DAYS = 30;

export async function sendStaleProductNudges({ onlyIds = null } = {}) {
  const staleBefore = new Date(Date.now() - STALE_DAYS * DAY);
  const groups = await prisma.product.groupBy({
    by: ["vendorId"],
    where: {
      isActive: true,
      editedAt: { lt: staleBefore },
      vendor: {
        status: "ACTIVE", isBlocked: false, deletedAt: null,
        OR: [{ lastStaleNudgeAt: null }, { lastStaleNudgeAt: { lt: new Date(Date.now() - EVERY_DAYS * DAY) } }],
        ...(onlyIds ? { id: { in: onlyIds } } : {}),
      },
    },
    _count: { _all: true },
  });
  let sent = 0;
  for (const g of groups) {
    const n = g._count._all;
    await prisma.$transaction([
      prisma.vendor.update({ where: { id: g.vendorId }, data: { lastStaleNudgeAt: new Date() } }),
      prisma.vendorNotification.create({
        data: {
          vendorId: g.vendorId,
          type: "GROWTH_TIP",
          title: n === 1 ? "Un producto espera una actualización" : `${n} productos esperan una actualización`,
          body: `${n === 1 ? "Tienes un producto" : `Tienes ${n} productos`} sin cambios desde hace más de 2 meses. Revisa precio, stock y fotos: un producto al día evita pedidos de algo que ya no tienes y da más confianza a quien lo ve.`,
          refCode: "/vendedor/productos",
        },
      }),
    ]);
    sent++;
  }
  return sent;
}

export function startVendorGrowthJob() {
  cron.schedule(
    "30 10 * * 1",
    () => sendStaleProductNudges().then((n) => console.log(`[vendorGrowth] productos sin actualizar: avisos=${n}`)).catch((err) => console.error("[vendorGrowth] error:", err)),
    { timezone: "America/Havana" },
  );
}
