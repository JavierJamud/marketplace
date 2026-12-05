// Series o códigos por unidad. Un producto con `serialTracking` guarda cada unidad (un panel, un equipo) como una fila de ProductUnit
// con su serie propia. Su stock deja de teclearse: es cuántas unidades están AVAILABLE. Ciclo de una unidad:
//   AVAILABLE -> RESERVED (puesta en un pedido que aún no se confirma) -> SOLD (el pedido se confirma)
//   y de vuelta a AVAILABLE si el pedido se anula, se borra o se edita.
// Todo recibe `db` (el cliente o una transacción) para poder correr dentro de la transacción del pedido.
import { AppError } from "../utils/AppError.js";

export const MAX_UNITS_PER_PASTE = 5000;
const CODE_RE = /^[A-Z0-9][A-Z0-9._\/-]{0,79}$/;

// El código se compara siempre en mayúsculas y sin espacios.
export const normalizeCode = (raw) => String(raw ?? "").trim().toUpperCase().replace(/\s+/g, "");

// Texto pegado (una por línea, o separadas por espacio, coma o punto y coma) -> series únicas y las que no sirven.
export function parseCodes(input) {
  const parts = Array.isArray(input) ? input : String(input ?? "").split(/[\s,;]+/);
  const seen = new Set();
  const codes = [];
  const invalid = [];
  let repeated = 0;
  for (const part of parts) {
    const code = normalizeCode(part);
    if (!code) continue;
    if (!CODE_RE.test(code)) { invalid.push(String(part).trim().slice(0, 40)); continue; }
    if (seen.has(code)) { repeated += 1; continue; }
    seen.add(code);
    codes.push(code);
  }
  return { codes, invalid, repeated };
}

// El stock de un producto con series es cuántas unidades están disponibles.
export async function syncUnitStock(db, productId) {
  const available = await db.productUnit.count({ where: { productId, status: "AVAILABLE" } });
  await db.product.updateMany({ where: { id: productId, serialTracking: true }, data: { stock: available } });
  return available;
}

export async function unitCounts(db, productId) {
  const rows = await db.productUnit.groupBy({ by: ["status"], where: { productId }, _count: { _all: true } });
  const n = (s) => rows.find((r) => r.status === s)?._count._all ?? 0;
  return { available: n("AVAILABLE"), reserved: n("RESERVED"), sold: n("SOLD") };
}

// Agrega series nuevas a un producto. Una serie ya usada en otro producto de la tienda (o igual al código de otro producto) no se
// duplica: se devuelve en `taken` con el nombre de quien la tiene.
// Dónde está ya cada código: en una unidad de otro producto (se puede mover si sigue disponible), en esta misma lista, o como código de
// otro producto. Sirve tanto para avisar antes de guardar como para decidir al guardar.
export async function findConflicts(db, { vendorId, productId, codes }) {
  const existing = await db.productUnit.findMany({
    where: { vendorId, code: { in: codes } },
    select: { id: true, code: true, status: true, productId: true, product: { select: { name: true } } },
  });
  const existingMap = new Map(existing.map((u) => [u.code, u]));
  const barcodes = await db.product.findMany({ where: { vendorId, barcode: { in: codes, mode: "insensitive" } }, select: { barcode: true, name: true } });
  const barcodeMap = new Map(barcodes.map((p) => [normalizeCode(p.barcode), p.name]));
  const conflicts = [];
  const free = [];
  for (const code of codes) {
    const u = existingMap.get(code);
    if (u) {
      const sameProduct = u.productId === productId;
      conflicts.push({
        code, in: u.product?.name ?? "otro producto", sameProduct, status: u.status, unitId: u.id, fromProductId: u.productId,
        // Solo una unidad de otro producto que sigue disponible se puede pasar a este: una vendida o ya en un pedido no.
        canMove: !sameProduct && u.status === "AVAILABLE",
      });
    } else if (barcodeMap.has(code)) conflicts.push({ code, in: barcodeMap.get(code), sameProduct: false, isProductCode: true, canMove: false });
    else free.push(code);
  }
  return { conflicts, free };
}

// Agrega series nuevas a un producto. Una serie ya usada en otro producto de la tienda (o igual al código de otro producto) no se
// duplica: se devuelve en `taken` con el nombre de quien la tiene. Las que la persona confirmó mover (`move`) y siguen disponibles
// pasan del otro producto a este, y se recalcula el stock de los dos.
export async function addUnits(db, { vendorId, productId, codes, move = [] }) {
  if (codes.length > MAX_UNITS_PER_PASTE) throw new AppError(`Pega hasta ${MAX_UNITS_PER_PASTE} series cada vez.`, 400);
  const { conflicts, free } = await findConflicts(db, { vendorId, productId, codes });
  const moveSet = new Set((move ?? []).map(normalizeCode));
  const toMove = conflicts.filter((c) => c.canMove && moveSet.has(c.code));
  const moved = [];
  if (toMove.length) {
    const r = await db.productUnit.updateMany({ where: { id: { in: toMove.map((c) => c.unitId) }, status: "AVAILABLE" }, data: { productId } });
    if (r.count !== toMove.length) throw new AppError("Alguna serie acaba de usarse en un pedido y ya no se puede mover. Revisa e intenta de nuevo.", 409);
    for (const c of toMove) moved.push({ code: c.code, from: c.in });
    for (const fromId of new Set(toMove.map((c) => c.fromProductId))) await syncUnitStock(db, fromId);
  }
  const movedCodes = new Set(moved.map((m) => m.code));
  const taken = conflicts.filter((c) => !movedCodes.has(c.code)).map(({ code, in: name, sameProduct, isProductCode, status, canMove }) => ({ code, in: name, sameProduct, isProductCode: !!isProductCode, status: status ?? null, canMove }));
  if (free.length) await db.productUnit.createMany({ data: free.map((code) => ({ vendorId, productId, code })), skipDuplicates: true });
  const available = await syncUnitStock(db, productId);
  return { added: free.length + moved.length, moved, taken, available };
}

// Las series que la persona eligió (escaneando) deben existir, ser del producto y estar disponibles.
export async function loadPicked(db, vendorId, orderItems, picked) {
  const wanted = [...picked.values()].flat();
  if (!wanted.length) return new Map();
  const units = await db.productUnit.findMany({ where: { vendorId, code: { in: wanted } } });
  const byCode = new Map(units.map((u) => [u.code, u]));
  for (const [productId, codes] of picked) {
    const qty = orderItems.filter((i) => i.productId === productId).reduce((n, i) => n + i.quantity, 0);
    if (codes.length > qty) throw new AppError(`Escaneaste ${codes.length} series para ${qty} unidad(es) de ese producto.`, 400);
    for (const code of codes) {
      const u = byCode.get(code);
      if (!u || u.productId !== productId) throw new AppError(`La serie ${code} no es de ese producto.`, 400);
      if (u.status !== "AVAILABLE") throw new AppError(`La serie ${code} ya no está disponible (${u.status === "SOLD" ? "ya se vendió" : "está en otro pedido"}).`, 409);
    }
  }
  return byCode;
}

// { productId: [series...] } que manda el formulario -> Map con las series ya limpias, sin productos vacíos.
export function pickedMap(serialPicks) {
  const map = new Map();
  for (const [productId, list] of Object.entries(serialPicks ?? {})) {
    const { codes } = parseCodes(list);
    if (codes.length) map.set(productId, codes);
  }
  return map;
}

// Un pedido nuevo: las series que se escanearon quedan RESERVED en las líneas de ese producto. `picked`: Map productId -> series.
export async function reservePicked(db, { vendorId, orderItems, picked }) {
  if (!picked.size) return 0;
  const byCode = await loadPicked(db, vendorId, orderItems, picked);
  let reserved = 0;
  for (const [productId, codes] of picked) {
    const lines = orderItems.filter((i) => i.productId === productId);
    let k = 0;
    for (const line of lines) {
      const take = codes.slice(k, k + line.quantity);
      k += take.length;
      if (!take.length) continue;
      const ids = take.map((c) => byCode.get(c).id);
      const r = await db.productUnit.updateMany({ where: { id: { in: ids }, status: "AVAILABLE" }, data: { status: "RESERVED", orderItemId: line.id, reservedAt: new Date() } });
      if (r.count !== ids.length) throw new AppError("Alguna serie acaba de usarse en otro pedido. Vuelve a escanear.", 409);
      reserved += r.count;
    }
    await syncUnitStock(db, productId);
  }
  return reserved;
}

// Se confirma la venta: cada línea de un producto con series completa sus unidades (las escaneadas y, si faltan, las más antiguas
// disponibles) y las pasa a SOLD. Si no alcanzan, falla el pedido entero. Devuelve los ids de productos con series que se tocaron.
export async function sellOrderUnits(tx, order, trackedIds) {
  const touched = new Set();
  for (const item of order.items) {
    if (!item.productId || !trackedIds.has(item.productId)) continue;
    touched.add(item.productId);
    const mine = await tx.productUnit.findMany({ where: { orderItemId: item.id }, select: { id: true }, orderBy: { createdAt: "asc" } });
    if (mine.length > item.quantity) {
      await tx.productUnit.updateMany({ where: { id: { in: mine.slice(item.quantity).map((u) => u.id) } }, data: { status: "AVAILABLE", orderItemId: null, reservedAt: null } });
      mine.length = item.quantity;
    }
    const need = item.quantity - mine.length;
    if (need > 0) {
      const rows = await tx.$queryRaw`
        UPDATE "ProductUnit" SET "status" = 'RESERVED'::"ProductUnitStatus", "orderItemId" = ${item.id}, "reservedAt" = NOW()
        WHERE "id" IN (SELECT "id" FROM "ProductUnit" WHERE "productId" = ${item.productId} AND "status" = 'AVAILABLE'::"ProductUnitStatus" ORDER BY "createdAt", "id" LIMIT ${need} FOR UPDATE SKIP LOCKED)
        RETURNING "id"`;
      if (rows.length < need) {
        const available = await tx.productUnit.count({ where: { productId: item.productId, status: "AVAILABLE" } });
        throw new AppError(`Stock insuficiente para confirmar "${item.name}": pedido ${item.quantity}, unidades con serie disponibles ${available + mine.length}.`, 409, {
          insufficientStock: [{ productId: item.productId, name: item.name, size: null, requested: item.quantity, available: available + mine.length }],
        });
      }
    }
    await tx.productUnit.updateMany({ where: { orderItemId: item.id }, data: { status: "SOLD", soldAt: new Date() } });
  }
  for (const productId of touched) await syncUnitStock(tx, productId);
  return touched;
}

// El pedido se anula, se borra o se edita: sus unidades (reservadas o vendidas) vuelven al almacén.
export async function releaseOrderUnits(db, orderId) {
  const items = await db.orderItem.findMany({ where: { orderId }, select: { id: true } });
  if (!items.length) return 0;
  const units = await db.productUnit.findMany({ where: { orderItemId: { in: items.map((i) => i.id) } }, select: { id: true, productId: true } });
  if (!units.length) return 0;
  await db.productUnit.updateMany({ where: { id: { in: units.map((u) => u.id) } }, data: { status: "AVAILABLE", orderItemId: null, reservedAt: null, soldAt: null } });
  for (const productId of new Set(units.map((u) => u.productId))) await syncUnitStock(db, productId);
  return units.length;
}

// Las series de cada línea de un pedido, para escribirlas solas en la factura.
export async function serialsByItem(db, itemIds) {
  if (!itemIds.length) return new Map();
  const units = await db.productUnit.findMany({ where: { orderItemId: { in: itemIds } }, select: { code: true, orderItemId: true }, orderBy: { createdAt: "asc" } });
  const map = new Map();
  for (const u of units) map.set(u.orderItemId, [...(map.get(u.orderItemId) ?? []), u.code]);
  return map;
}

// Un código leído por el escáner: primero entre las series de unidades, luego entre los códigos de producto.
export async function resolveCode(db, vendorId, raw) {
  const code = normalizeCode(raw);
  if (!code) return null;
  const unit = await db.productUnit.findUnique({
    where: { vendorId_code: { vendorId, code } },
    select: { id: true, code: true, status: true, product: { select: { id: true, name: true, price: true, currency: true, images: true, stock: true, isActive: true, serialTracking: true } } },
  });
  if (unit) return { kind: "unit", code, status: unit.status, product: unit.product };
  const product = await db.product.findFirst({
    where: { vendorId, barcode: { equals: code, mode: "insensitive" } },
    select: { id: true, name: true, price: true, currency: true, images: true, serialTracking: true, stock: true, unlimitedStock: true, isActive: true },
  });
  return product ? { kind: "product", code, product } : null;
}
