import cron from "node-cron";
import { prisma } from "../lib/prisma.js";
import { sendLowStockAlertEmail } from "../lib/email.js";
// Bloque 228 (pedido explícito — Fase 1 del blindaje del ranking): antes
// este umbral vivía duplicado a mano acá y en otros 2 archivos ("no vale la
// pena una importación cruzada solo por esto" — juicio que quedó revertido
// explícitamente). Un solo lugar de verdad, ver constants/inventory.js.
import { LOW_STOCK_THRESHOLD } from "../constants/inventory.js";

// Bloque 194: un producto entra a la lista de "hay que avisar" si está
// activo, le lleva seguimiento de stock (unlimitedStock:false — "disponible
// siempre" nunca entra, igual que en todo el resto del proyecto), tiene
// entre 1 y el umbral de unidades (0 ya es "agotado", otro aviso — este
// cron es específicamente "antes de que se agote"), y TODAVÍA no se le
// avisó por esta baja puntual (lowStockNotifiedAt null — ver el comentario
// largo en schema.prisma). Se agrupan por tienda para mandar UN solo
// correo con todos sus productos bajos, no uno por producto.
export async function runLowStockJob() {
  // Con puntos de venta cada sitio avisa por separado, también si ya llegó a cero. En una tienda sin puntos el aviso sigue
  // siendo solo antes de agotarse.
  const [mainRows, pointRows] = await Promise.all([
    prisma.product.findMany({
      where: { isActive: true, unlimitedStock: false, soldAtMain: true, stock: { gte: 0, lte: LOW_STOCK_THRESHOLD }, lowStockNotifiedAt: null },
      select: { id: true, name: true, stock: true, vendorId: true, vendor: { select: { salePoints: { where: { isMain: true }, select: { name: true } } } } },
    }),
    prisma.productPoint.findMany({
      where: { unlimitedStock: false, stock: { lte: LOW_STOCK_THRESHOLD }, lowStockNotifiedAt: null, product: { isActive: true }, point: { isActive: true, pausedByPlan: false } },
      select: { id: true, stock: true, point: { select: { name: true } }, product: { select: { id: true, name: true, vendorId: true } } },
    }),
  ]);
  const products = [
    ...mainRows
      .map((p) => ({ id: p.id, name: p.name, stock: p.stock, vendorId: p.vendorId, place: p.vendor.salePoints[0]?.name ?? null }))
      .filter((p) => p.stock > 0 || p.place),
    ...pointRows.map((r) => ({ offerId: r.id, id: r.product.id, name: r.product.name, stock: r.stock, vendorId: r.product.vendorId, place: r.point.name })),
  ];

  // Bloque 194: si un producto YA notificado vuelve a subir por encima del
  // umbral (reposición, o el vendedor sube la cantidad a mano), se limpia
  // la marca — así la PRÓXIMA vez que vuelva a bajar dispara un aviso
  // nuevo. Se hace en cada corrida del cron, no en el momento en que el
  // vendedor edita el stock (más simple, sin tocar productsController solo
  // por esto, y el cron ya corre a diario).
  const restocked = { lowStockNotifiedAt: { not: null }, OR: [{ stock: { gt: LOW_STOCK_THRESHOLD } }, { unlimitedStock: true }] };
  const [restockedMain, restockedPoints] = await Promise.all([
    prisma.product.updateMany({ where: restocked, data: { lowStockNotifiedAt: null } }),
    prisma.productPoint.updateMany({ where: restocked, data: { lowStockNotifiedAt: null } }),
  ]);
  const restockedCount = { count: restockedMain.count + restockedPoints.count };

  if (products.length === 0) {
    console.log(`[lowStockJob] productos bajos nuevos=0 marcas limpiadas=${restockedCount.count}`);
    return { vendorsNotified: 0, productsNotified: 0, restockedCleared: restockedCount.count };
  }

  const byVendor = new Map();
  for (const p of products) {
    if (!byVendor.has(p.vendorId)) byVendor.set(p.vendorId, []);
    byVendor.get(p.vendorId).push(p);
  }

  let vendorsNotified = 0;
  for (const [vendorId, vendorProducts] of byVendor) {
    const vendor = await prisma.vendor.findUnique({ where: { id: vendorId }, include: { user: true } });
    if (!vendor || vendor.isBlocked || vendor.status !== "ACTIVE") continue; // mismo criterio que el resto de los jobs — no molestar a una tienda inactiva/bloqueada.

    const sorted = [...vendorProducts].sort((a, b) => a.stock - b.stock);
    await sendLowStockAlertEmail(vendor, sorted);
    // Mismo aviso en la campana del panel (y como push, ver lib/notify.js).
    const names = sorted.slice(0, 3).map((p) => `${p.name} (${p.place ? `${p.stock} en ${p.place}` : p.stock})`).join(", ");
    const more = sorted.length > 3 ? ` y ${sorted.length - 3} más` : "";
    await prisma.vendorNotification
      .create({ data: { vendorId, type: "LOW_STOCK", title: sorted.length === 1 ? "Un producto se está agotando" : `${sorted.length} productos se están agotando`, body: `${names}${more}.` } })
      .catch(() => {});
    const now = new Date();
    await prisma.product.updateMany({ where: { id: { in: sorted.filter((p) => !p.offerId).map((p) => p.id) } }, data: { lowStockNotifiedAt: now } });
    await prisma.productPoint.updateMany({ where: { id: { in: sorted.filter((p) => p.offerId).map((p) => p.offerId) } }, data: { lowStockNotifiedAt: now } });
    vendorsNotified++;
  }

  console.log(`[lowStockJob] tiendas avisadas=${vendorsNotified} productos avisados=${products.length} marcas limpiadas=${restockedCount.count}`);
  return { vendorsNotified, productsNotified: products.length, restockedCleared: restockedCount.count };
}

// 7:30am hora Cuba — entre el recordatorio de inactividad (7:00) y el de
// pago (8:00), antes del cron de reportes de fraude (9:00).
export function startLowStockJob() {
  cron.schedule(
    "30 7 * * *",
    () => {
      runLowStockJob().catch((err) => console.error("[lowStockJob] error:", err));
    },
    { timezone: "America/Havana" }
  );
}
