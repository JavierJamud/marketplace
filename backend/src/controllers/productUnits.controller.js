import { z } from "zod";
import { prisma } from "../lib/prisma.js";
import { AppError } from "../utils/AppError.js";
import { resolveMyVendor } from "../utils/resolveVendor.js";
import { logActivity } from "../lib/activityLog.js";
import { addUnits, findConflicts, normalizeCode, parseCodes, resolveCode, syncUnitStock, unitCounts } from "../lib/productUnits.js";

// Series por unidad de un producto (ver lib/productUnits.js): la tienda las pega o las escanea, ve cuántas hay y cuáles se vendieron.

async function myProduct(req) {
  const vendor = await resolveMyVendor(req.user.id);
  const product = await prisma.product.findFirst({ where: { id: req.params.id, vendorId: vendor.id }, select: { id: true, name: true, vendorId: true, serialTracking: true, unlimitedStock: true, sizes: true, stock: true } });
  if (!product) throw new AppError("Producto no encontrado.", 404);
  return { vendor, product };
}

const listSchema = z.object({
  q: z.string().trim().max(80).optional(),
  status: z.enum(["AVAILABLE", "RESERVED", "SOLD"]).optional(),
  page: z.coerce.number().int().min(1).max(500).default(1),
});
const PAGE = 40;

export async function listUnits(req, res) {
  const { product } = await myProduct(req);
  const { q, status, page } = listSchema.parse(req.query);
  const where = { productId: product.id, ...(status ? { status } : {}), ...(q ? { code: { contains: normalizeCode(q) } } : {}) };
  const [rows, total, counts] = await Promise.all([
    prisma.productUnit.findMany({
      where, orderBy: [{ createdAt: "desc" }, { id: "desc" }], skip: (page - 1) * PAGE, take: PAGE,
      select: { id: true, code: true, status: true, soldAt: true, createdAt: true, orderItem: { select: { order: { select: { code: true } } } } },
    }),
    prisma.productUnit.count({ where }),
    unitCounts(prisma, product.id),
  ]);
  res.json({
    serialTracking: product.serialTracking, counts, total, page, pages: Math.max(1, Math.ceil(total / PAGE)),
    units: rows.map((u) => ({ id: u.id, code: u.code, status: u.status, soldAt: u.soldAt, createdAt: u.createdAt, orderCode: u.orderItem?.order?.code ?? null })),
  });
}

const addSchema = z.object({
  codes: z.union([z.string().max(300000), z.array(z.string().max(120)).max(6000)]),
  enable: z.boolean().optional(),
  // Series que ya estaban en otro producto y la persona confirmó pasar a este.
  move: z.array(z.string().max(120)).max(6000).optional(),
});

// Antes de guardar: de una lista de series, cuáles ya existen y dónde (para avisar en el momento, sin guardar nada).
export async function checkUnits(req, res) {
  const vendor = await resolveMyVendor(req.user.id);
  const { codes: input, productId } = z.object({ codes: z.union([z.string().max(300000), z.array(z.string().max(120)).max(6000)]), productId: z.string().max(40).optional() }).parse(req.body);
  const { codes } = parseCodes(input);
  if (!codes.length) return res.json({ conflicts: [] });
  const { conflicts } = await findConflicts(prisma, { vendorId: vendor.id, productId: productId ?? null, codes });
  res.json({ conflicts: conflicts.filter((c) => !c.sameProduct).map(({ unitId, fromProductId, ...c }) => c) });
}

// Pega una lista de series. Con `enable`, el producto empieza a llevar series (su stock pasa a ser cuántas unidades hay).
export async function addProductUnits(req, res) {
  const { vendor, product } = await myProduct(req);
  const { codes: input, enable, move } = addSchema.parse(req.body);
  const { codes, invalid, repeated } = parseCodes(input);
  if (!codes.length) throw new AppError(invalid.length ? `Ninguna serie es válida. Usa letras, números, punto, guion o barra (ej.: ${invalid[0]}).` : "Pega al menos una serie.", 400);
  const turningOn = !product.serialTracking;
  if (turningOn && !enable) throw new AppError("Activa primero \"Cada unidad con su serie\" en este producto.", 409);
  if (turningOn && (product.unlimitedStock || product.sizes.length)) {
    throw new AppError(product.unlimitedStock ? "Este producto está en \"disponible siempre\": quítalo para llevar series." : "Este producto tiene tallas: las series no se combinan con tallas.", 409);
  }
  const previousStock = product.stock;
  const result = await prisma.$transaction(async (tx) => {
    if (turningOn) await tx.product.update({ where: { id: product.id }, data: { serialTracking: true } });
    return addUnits(tx, { vendorId: vendor.id, productId: product.id, codes, move });
  });
  logActivity({ actorId: req.user.id, actorRole: "VENDOR", vendorId: vendor.id, action: "product_units_added", description: `Registró ${result.added} serie(s) de "${product.name}"${result.moved.length ? `, ${result.moved.length} pasada(s) desde otro producto` : ""}`, meta: { productId: product.id, added: result.added, moved: result.moved } });
  res.status(201).json({ ...result, invalid, repeated, previousStock, serialTracking: true });
}

export async function deleteUnit(req, res) {
  const { vendor, product } = await myProduct(req);
  const unit = await prisma.productUnit.findFirst({ where: { id: req.params.unitId, productId: product.id } });
  if (!unit) throw new AppError("Serie no encontrada.", 404);
  if (unit.status !== "AVAILABLE") throw new AppError(unit.status === "SOLD" ? "Esa unidad ya se vendió: queda como historial." : "Esa unidad está en un pedido sin confirmar. Anula o edita el pedido primero.", 409);
  await prisma.productUnit.delete({ where: { id: unit.id } });
  const available = await syncUnitStock(prisma, product.id);
  logActivity({ actorId: req.user.id, actorRole: "VENDOR", vendorId: vendor.id, action: "product_unit_removed", description: `Quitó la serie ${unit.code} de "${product.name}"`, meta: { productId: product.id } });
  res.json({ ok: true, available });
}

// Deja de llevar series: el producto vuelve a su stock normal (el último que tenía). Las series quedan guardadas.
export async function setSerialTracking(req, res) {
  const { vendor, product } = await myProduct(req);
  const { enabled } = z.object({ enabled: z.literal(false) }).parse(req.body);
  if (!enabled && product.serialTracking) {
    const busy = await prisma.productUnit.count({ where: { productId: product.id, status: "RESERVED" } });
    if (busy) throw new AppError(`Hay ${busy} unidad(es) en pedidos sin confirmar. Confírmalos o anúlalos primero.`, 409);
    await prisma.product.update({ where: { id: product.id }, data: { serialTracking: false } });
    logActivity({ actorId: req.user.id, actorRole: "VENDOR", vendorId: vendor.id, action: "product_serials_off", description: `"${product.name}" dejó de llevar series`, meta: { productId: product.id } });
  }
  res.json({ ok: true, serialTracking: false });
}

// Lo que dice un código escaneado: una unidad (con su estado) o un producto, o nada.
const scanSchema = z.object({ code: z.string().trim().min(1).max(100) });

export async function scanForVendor(req, res) {
  const vendor = await resolveMyVendor(req.user.id);
  res.json(await scanResult(vendor.id, scanSchema.parse(req.query).code));
}

export async function scanResult(vendorId, rawCode) {
  const found = await resolveCode(prisma, vendorId, rawCode);
  if (!found) return { found: false, code: normalizeCode(rawCode) };
  const brief = (p) => ({ id: p.id, name: p.name, price: Number(p.price), currency: p.currency, image: p.images?.[0] ?? null, stock: p.stock ?? null, unlimitedStock: !!p.unlimitedStock, isActive: p.isActive !== false });
  if (found.kind === "unit") return { found: true, kind: "unit", code: found.code, status: found.status, product: brief(found.product) };
  const p = found.product;
  return { found: true, kind: "product", code: found.code, serialTracking: p.serialTracking, product: brief(p) };
}
