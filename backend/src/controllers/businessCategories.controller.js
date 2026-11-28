import { vendorPlaceWhere, zoneFromQuery } from "../lib/salePointPublic.js";
import { z } from "zod";
import * as Icons from "lucide-react";
import { prisma } from "../lib/prisma.js";
import { vendorZoneWhere } from "../lib/vendorZone.js";
import { AppError } from "../utils/AppError.js";
import { slugify } from "../utils/slugify.js";

// Bloque 18: "tipo de negocio" de la tienda — no confundir con Category
// (esa es de producto/rubro heredada de bloques anteriores, sin tocar).
// "Todos" nunca es una fila acá — es solo la opción de filtro sin filtro
// real, resuelta enteramente en el frontend.

// Bloque 112 (bug real reportado en vivo, con captura): el admin copió
// "users" tal cual aparece en la URL/título de lucide.dev/icons/users —
// pero el export real de lucide-react para ESE ícono es "Users" (PascalCase,
// mayúscula inicial). La validación exigía coincidencia exacta y rechazaba
// "users" como "no existe", aunque el ícono sí existe con ese nombre
// aproximado. Se agrega una normalización tolerante: si el nombre exacto no
// matchea, se separa por cualquier separador no alfanumérico (guiones,
// espacios) y se arma la versión PascalCase esperada por lucide-react antes
// de darlo por inválido — cubre "users"→"Users", "shopping-bag"→"ShoppingBag",
// "circle check big"→"CircleCheckBig", etc. Devuelve el nombre CANÓNICO real
// (nunca el que escribió el admin) para que lo que se guarda en la base
// siempre sea exactamente lo que CategoryIcon.jsx puede resolver después —
// alguna normalización floja del lado de guardado sin esto habría dejado el
// mismo problema, solo que invisible hasta la próxima vez que se intentara
// RENDERIZAR el ícono guardado.
function toPascalCase(name) {
  return name
    .trim()
    .replace(/[^a-zA-Z0-9]+/g, " ")
    .split(" ")
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())
    .join("");
}

function resolveLucideIconName(name) {
  if (typeof name !== "string" || !name.trim()) return null;
  const exact = name.trim();
  // lucide-react también exporta alias "*Icon" (ej. "GiftIcon") por cada
  // ícono — se acepta el nombre "canónico" (sin sufijo) para que el admin
  // siempre guarde el mismo nombre que ve documentado en tokens-cheatsheet.md.
  if (Icons[exact] && !exact.endsWith("Icon")) return exact;
  const pascal = toPascalCase(exact);
  if (Icons[pascal] && !pascal.endsWith("Icon")) return pascal;
  return null;
}

// Público — solo activas, ya ordenadas para el Home/filtro de Tiendas.
// Bloque 39 (Parte 3): se suma vendorCount (tiendas activas reales de cada
// rubro) — el bot general lo usa para elegir la categoría MÁS relevante de
// verdad en sus chips iniciales, en vez de una al azar entre las activas.
export async function listBusinessCategories(req, res) {
  // Con un lugar elegido, el conteo es de las tiendas de ese lugar y solo salen los tipos que tienen alguna.
  const zone = vendorZoneWhere(req.query);
  // El registro y el perfil del vendedor necesitan todos los tipos. Los filtros públicos piden ?inUse=true: solo los tipos con
  // alguna tienda que el cliente pueda ver, contando únicamente productos visibles (no ocultos ni fuera del cupo del plan).
  const inUse = req.query.inUse === "true";
  const visibleProducts = inUse ? { some: { isActive: true, hiddenFromStore: false, overQuota: false } } : { some: { isActive: true } };
  const categories = await prisma.businessCategory.findMany({
    where: { active: true },
    orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
    // Bloque 64: cuenta solo tiendas con al menos 1 producto publicado —
    // mismo criterio de visibilidad que listVendors/getVendorBySlug, para
    // que el número no incluya tiendas que el cliente no puede ver de
    // todas formas.
    select: {
      id: true,
      name: true,
      slug: true,
      icon: true,
      _count: { select: { vendors: { where: { isBlocked: false, status: "ACTIVE", isPrivate: false, products: visibleProducts, ...(zone ? { locations: zone } : {}), AND: [vendorPlaceWhere(zoneFromQuery(req.query), visibleProducts.some) ?? {}] } } } },
    },
  });
  const rows = categories.map(({ _count, ...c }) => ({ ...c, vendorCount: _count.vendors }));
  res.json({ categories: zone || inUse ? rows.filter((c) => c.vendorCount > 0) : rows });
}

// --- Admin -------------------------------------------------------------

export async function listBusinessCategoriesAdmin(_req, res) {
  const categories = await prisma.businessCategory.findMany({
    orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
    include: { _count: { select: { vendors: true } } },
  });
  res.json({ categories });
}

// GET /admin/business-categories/:id/vendors: las tiendas de un rubro, con enlace para gestionarlas, y en qué categorías de
// producto venden de verdad. El rubro es cómo se presenta la tienda; sus productos pueden ser de otras categorías (no se le
// limita), y esto deja ver cuándo el rubro ya no la describe bien.
export async function listBusinessCategoryVendors(req, res) {
  const category = await prisma.businessCategory.findUnique({ where: { id: req.params.id }, select: { id: true, name: true } });
  if (!category) throw new AppError("Categoría no encontrada.", 404);
  const vendors = await prisma.vendor.findMany({
    where: { businessCategoryId: category.id, deletedAt: null },
    select: { id: true, companyName: true, slug: true, logoUrl: true, isBlocked: true, verificationStatus: true, planType: true, createdAt: true },
    orderBy: { companyName: "asc" },
  });
  const ids = vendors.map((v) => v.id);
  const groups = ids.length
    ? await prisma.product.groupBy({ by: ["vendorId", "categoryId"], where: { vendorId: { in: ids }, isActive: true }, _count: { _all: true } })
    : [];
  const categoryIds = [...new Set(groups.map((g) => g.categoryId).filter(Boolean))];
  const names = new Map((await prisma.category.findMany({ where: { id: { in: categoryIds } }, select: { id: true, name: true } })).map((c) => [c.id, c.name]));
  const byVendor = new Map(ids.map((id) => [id, []]));
  for (const g of groups) byVendor.get(g.vendorId).push({ name: g.categoryId ? names.get(g.categoryId) ?? "Sin categoría" : "Sin categoría", count: g._count._all });
  res.json({
    category,
    vendors: vendors.map((v) => {
      const sells = byVendor.get(v.id).sort((a, b) => b.count - a.count);
      return { ...v, activeProducts: sells.reduce((n, s) => n + s.count, 0), sells: sells.slice(0, 4), moreCategories: Math.max(0, sells.length - 4) };
    }),
  });
}

const createSchema = z.object({
  name: z.string().trim().min(2),
  icon: z.string().trim().min(1),
  sortOrder: z.number().int().optional(),
});

// Nunca dos tipos de negocio con el mismo nombre, sin importar tildes ni mayúsculas.
const foldName = (s) => String(s).normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();
async function assertNameFree(name, exceptId) {
  const all = await prisma.businessCategory.findMany({ select: { id: true, name: true } });
  if (all.some((c) => c.id !== exceptId && foldName(c.name) === foldName(name))) {
    throw new AppError(`Ya existe un tipo de negocio llamado "${name}".`, 409);
  }
}

export async function createBusinessCategory(req, res) {
  const data = createSchema.parse(req.body);
  await assertNameFree(data.name);
  const icon = resolveLucideIconName(data.icon);
  if (!icon) throw new AppError(`"${data.icon}" no es un ícono válido de lucide-react.`, 400);

  let slug = slugify(data.name);
  const slugTaken = await prisma.businessCategory.findUnique({ where: { slug } });
  if (slugTaken) slug = `${slug}-${Date.now().toString(36)}`;

  let sortOrder = data.sortOrder;
  if (sortOrder === undefined) {
    const last = await prisma.businessCategory.findFirst({ orderBy: { sortOrder: "desc" } });
    sortOrder = (last?.sortOrder ?? -1) + 1;
  }

  const category = await prisma.businessCategory.create({ data: { name: data.name, slug, icon, sortOrder } });
  res.status(201).json({ category });
}

const updateSchema = z.object({
  name: z.string().trim().min(2).optional(),
  icon: z.string().trim().min(1).optional(),
  active: z.boolean().optional(),
  sortOrder: z.number().int().optional(),
});

export async function updateBusinessCategory(req, res) {
  const { id } = req.params;
  const data = updateSchema.parse(req.body);

  const existing = await prisma.businessCategory.findUnique({ where: { id } });
  if (!existing) throw new AppError("Categoría no encontrada.", 404);
  if (data.name) await assertNameFree(data.name, id);

  if (data.icon) {
    const icon = resolveLucideIconName(data.icon);
    if (!icon) throw new AppError(`"${data.icon}" no es un ícono válido de lucide-react.`, 400);
    data.icon = icon;
  }

  const category = await prisma.businessCategory.update({ where: { id }, data });
  res.json({ category });
}

// Solo se puede borrar sin tiendas asociadas — si tiene, se fuerza a
// desactivar en su lugar (no rompe las tiendas que ya la tienen asignada).
export async function deleteBusinessCategory(req, res) {
  const { id } = req.params;
  const category = await prisma.businessCategory.findUnique({ where: { id }, include: { _count: { select: { vendors: true } } } });
  if (!category) throw new AppError("Categoría no encontrada.", 404);

  if (category._count.vendors > 0) {
    throw new AppError(
      `No se puede eliminar: ${category._count.vendors} tienda(s) tienen este tipo de negocio asignado. Desactivala en su lugar.`,
      409
    );
  }

  await prisma.businessCategory.delete({ where: { id } });
  res.status(204).end();
}
