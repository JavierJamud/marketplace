import { prisma } from "../lib/prisma.js";
import { errorLessons, sectionUsage, clientClicks, adminWork } from "./platformKnowledgeUsage.js";

// Base de conocimiento del asistente del admin (pedido explícito: "el bot crea su propia base de
// conocimiento en una sección aparte del admin donde aprende cómo funciona la plataforma, cómo
// publican los clientes y cómo se trabaja; con eso hace las métricas y las recomendaciones").
//
// `learnPlatform()` recorre la base con consultas de solo lectura, calcula patrones de la
// plataforma y guarda cada hallazgo como una entrada AUTO (se recalcula; la clave estable evita
// duplicados). Las entradas MANUAL las escribe el admin y nunca se tocan aquí. Todo es cálculo
// directo sobre datos reales: no hay cifras inventadas ni texto generado por una IA.

const DAY = 86400000;
const CUBA_OFFSET_MS = -5 * 3600000;
const WEEKDAYS = ["domingo", "lunes", "martes", "miércoles", "jueves", "viernes", "sábado"];

export const KNOWLEDGE_AREAS = {
  general: "Cómo funciona la plataforma",
  contenido: "Publicaciones y contenido",
  ventas: "Ventas y pedidos",
  demanda: "Lo que buscan los clientes",
  clientes: "Clientes",
  tiendas: "Tiendas y planes",
  venta_rapida: "Venta rápida",
  errores: "Errores y soluciones",
  uso: "Cómo usan la plataforma",
  admin: "Cómo trabaja el admin",
};

const list = (names, max = 5) => {
  const shown = names.slice(0, max);
  return shown.join(", ") + (names.length > max ? ` y ${names.length - max} más` : "");
};
const pct = (a, b) => (b > 0 ? Math.round((a / b) * 100) : 0);

async function howItWorks() {
  const [plans, totals] = await Promise.all([
    prisma.planConfig.findMany({ orderBy: { sortOrder: "asc" }, select: { displayName: true, isFree: true, priceUsd: true, contactOnly: true } }),
    Promise.all([
      prisma.vendor.count({ where: { deletedAt: null, status: "ACTIVE", isBlocked: false } }),
      prisma.product.count({ where: { isActive: true } }),
      prisma.user.count({ where: { role: "CUSTOMER", deletedAt: null } }),
    ]),
  ]);
  const [stores, products, customers] = totals;
  const planText = plans.map((p) => `${p.displayName} (${p.contactOnly ? "a convenir" : p.isFree ? "gratis por ahora" : `${p.priceUsd} USD al mes`})`).join(", ");
  return {
    key: "general-como-funciona",
    area: "general",
    title: "Cómo funciona Baznova hoy",
    summary: `Marketplace multivendedor. Hay ${stores} tiendas activas, ${products} productos publicados y ${customers} clientes registrados. Los clientes compran en cualquier tienda y cada pedido va a una sola tienda. Las tiendas publican productos con foto obligatoria, eligen su envío (por producto o de toda la tienda) y reciben los pedidos en su panel y por WhatsApp. Planes: ${planText || "sin planes configurados"}. La insignia de tienda verificada exige completar la verificación. Los clientes también publican anuncios en Venta rápida.`,
    recommendation: "Usa estas cifras como punto de partida: cuando algo cambie mucho entre una actualización y otra (tiendas, productos, clientes), revisa qué lo causó.",
    metrics: { tiendasActivas: stores, productosPublicados: products, clientes: customers },
    importance: 1,
  };
}

async function contentByStore() {
  const since30 = new Date(Date.now() - 30 * DAY);
  const since7 = new Date(Date.now() - 7 * DAY);
  const [grouped30, grouped7, activeStores, noPhoto, total] = await Promise.all([
    prisma.product.groupBy({ by: ["vendorId"], where: { createdAt: { gte: since30 }, vendor: { deletedAt: null } }, _count: { _all: true } }),
    prisma.product.groupBy({ by: ["vendorId"], where: { createdAt: { gte: since7 }, vendor: { deletedAt: null } }, _count: { _all: true } }),
    prisma.vendor.findMany({ where: { deletedAt: null, status: "ACTIVE", isBlocked: false }, select: { id: true, companyName: true } }),
    prisma.product.count({ where: { isActive: true, images: { isEmpty: true } } }),
    prisma.product.count({ where: { isActive: true } }),
  ]);
  const name = new Map(activeStores.map((v) => [v.id, v.companyName]));
  const rank = (rows) => rows.filter((r) => name.has(r.vendorId)).sort((a, b) => b._count._all - a._count._all).map((r) => ({ tienda: name.get(r.vendorId), productos: r._count._all }));
  const top30 = rank(grouped30);
  const top7 = rank(grouped7);
  const published30 = new Set(grouped30.map((r) => r.vendorId));
  const silent = activeStores.filter((v) => !published30.has(v.id)).map((v) => v.companyName);
  const sum30 = top30.reduce((s, r) => s + r.productos, 0);
  const lead = top30[0];
  return {
    key: "contenido-por-tienda",
    area: "contenido",
    title: "Quién publica más contenido",
    summary: lead
      ? `En los últimos 30 días se publicaron ${sum30} productos nuevos. Publica más ${lead.tienda} (${lead.productos}); ${top30.length > 1 ? `le siguen ${list(top30.slice(1, 4).map((r) => `${r.tienda} (${r.productos})`))}` : "ninguna otra tienda publicó"}. Esta semana: ${top7.length > 0 ? list(top7.slice(0, 3).map((r) => `${r.tienda} (${r.productos})`)) : "ninguna tienda publicó"}. ${silent.length} de ${activeStores.length} tiendas activas no publicaron nada en 30 días${silent.length > 0 ? `: ${list(silent)}` : ""}.`
      : `En los últimos 30 días no se publicó ningún producto nuevo. Hay ${activeStores.length} tiendas activas.`,
    recommendation:
      silent.length > 0
        ? `Escríbeles a las tiendas que no publican (${list(silent, 3)}) y recuérdales que más productos nuevos las hacen salir más en el catálogo. Reconoce a ${lead?.tienda ?? "las que más publican"} para animar al resto.`
        : "Todas las tiendas activas publicaron algo este mes. Pídeles mantener el ritmo con productos nuevos cada semana.",
    metrics: { productosNuevos30d: sum30, ranking30d: top30.slice(0, 10), ranking7d: top7.slice(0, 10), tiendasSinPublicar30d: silent.length, tiendasActivas: activeStores.length, productosSinFoto: noPhoto, productosActivos: total },
    importance: silent.length > activeStores.length / 2 ? 3 : 2,
  };
}

async function publishingRhythm() {
  const weeks = 8;
  const since = new Date(Date.now() - weeks * 7 * DAY);
  const rows = await prisma.product.findMany({ where: { createdAt: { gte: since }, vendor: { deletedAt: null } }, select: { createdAt: true } });
  const buckets = Array.from({ length: weeks }, () => 0);
  for (const r of rows) {
    const idx = weeks - 1 - Math.floor((Date.now() - r.createdAt.getTime()) / (7 * DAY));
    if (idx >= 0 && idx < weeks) buckets[idx]++;
  }
  const recent = buckets.slice(-2).reduce((a, b) => a + b, 0);
  const before = buckets.slice(-4, -2).reduce((a, b) => a + b, 0);
  const trend = before === 0 ? (recent > 0 ? "sube" : "estable") : recent > before * 1.15 ? "sube" : recent < before * 0.85 ? "baja" : "estable";
  return {
    key: "contenido-ritmo",
    area: "contenido",
    title: "Ritmo de publicación por semana",
    summary: `Productos nuevos por semana (de la más antigua a la más reciente): ${buckets.join(", ")}. Las últimas 2 semanas suman ${recent} frente a ${before} de las 2 anteriores: el ritmo ${trend}.`,
    recommendation: trend === "baja" ? "El contenido nuevo está cayendo: pide a las tiendas más activas que publiquen y revisa si alguna dejó de entrar a su panel." : trend === "sube" ? "El ritmo sube: aprovecha para destacar las tiendas nuevas y los productos recién publicados en redes." : "Ritmo estable: para crecer hace falta que más tiendas publiquen cada semana.",
    metrics: { productosPorSemana: buckets, ultimas2: recent, anteriores2: before, tendencia: trend },
    importance: trend === "baja" ? 3 : 2,
  };
}

async function salesByWeekday() {
  const since = new Date(Date.now() - 90 * DAY);
  const orders = await prisma.order.findMany({ where: { createdAt: { gte: since }, status: { not: "CANCELLED" } }, select: { createdAt: true, total: true } });
  if (orders.length < 5) {
    return {
      key: "ventas-dia-semana",
      area: "ventas",
      title: "Mejor día para vender",
      summary: `Hay solo ${orders.length} pedidos en 90 días: todavía no alcanzan para decir qué día se vende más.`,
      recommendation: "Cuando haya más pedidos, el asistente comparará los días de la semana. Mientras, impulsa que las tiendas reciban sus primeros pedidos con ofertas y productos con foto.",
      metrics: { pedidos90d: orders.length },
      importance: 1,
    };
  }
  const count = Array(7).fill(0);
  const total = Array(7).fill(0);
  for (const o of orders) {
    const d = new Date(o.createdAt.getTime() + CUBA_OFFSET_MS).getUTCDay();
    count[d]++;
    total[d] += Number(o.total);
  }
  const order = [...count.keys()].sort((a, b) => count[b] - count[a]);
  const best = order[0];
  const worst = order[order.length - 1];
  return {
    key: "ventas-dia-semana",
    area: "ventas",
    title: "Mejor día para vender",
    summary: `En 90 días hubo ${orders.length} pedidos. El día con más pedidos es el ${WEEKDAYS[best]} (${count[best]}) y el de menos el ${WEEKDAYS[worst]} (${count[worst]}). Por día: ${WEEKDAYS.map((d, i) => `${d} ${count[i]}`).join(", ")}.`,
    recommendation: `Lanza ofertas y publicaciones en redes justo antes del ${WEEKDAYS[best]}, y usa el ${WEEKDAYS[worst]} para campañas que reactiven a los clientes.`,
    metrics: { pedidos90d: orders.length, pedidosPorDia: Object.fromEntries(WEEKDAYS.map((d, i) => [d, count[i]])) },
    importance: 2,
  };
}

async function salesConcentration() {
  const since = new Date(Date.now() - 30 * DAY);
  const [grouped, activeStores] = await Promise.all([
    prisma.order.groupBy({ by: ["vendorId"], where: { createdAt: { gte: since }, status: { not: "CANCELLED" } }, _count: { _all: true }, _sum: { total: true } }),
    prisma.vendor.findMany({ where: { deletedAt: null, status: "ACTIVE", isBlocked: false }, select: { id: true, companyName: true } }),
  ]);
  const name = new Map(activeStores.map((v) => [v.id, v.companyName]));
  const rows = grouped.filter((r) => name.has(r.vendorId)).sort((a, b) => b._count._all - a._count._all);
  const totalOrders = rows.reduce((s, r) => s + r._count._all, 0);
  const selling = new Set(rows.map((r) => r.vendorId));
  const notSelling = activeStores.filter((v) => !selling.has(v.id)).map((v) => v.companyName);
  const top3 = rows.slice(0, 3);
  const share = pct(top3.reduce((s, r) => s + r._count._all, 0), totalOrders);
  return {
    key: "ventas-concentracion",
    area: "ventas",
    title: "Qué tiendas concentran los pedidos",
    summary:
      totalOrders === 0
        ? `En 30 días no hubo pedidos. Hay ${activeStores.length} tiendas activas.`
        : `En 30 días hubo ${totalOrders} pedidos en ${rows.length} tiendas. Las 3 que más reciben (${list(top3.map((r) => `${name.get(r.vendorId)} ${r._count._all}`), 3)}) tienen el ${share}% de los pedidos. ${notSelling.length} tiendas activas no recibieron ninguno${notSelling.length > 0 ? `: ${list(notSelling)}` : ""}.`,
    recommendation:
      notSelling.length > 0
        ? `Ayuda a las tiendas sin pedidos (${list(notSelling, 3)}) a vender: revisa que tengan fotos, precios claros, envío definido y una oferta. Las que ya venden bien pueden servir de ejemplo.`
        : "Todas las tiendas activas recibieron pedidos este mes. Mantén el seguimiento a las que bajan.",
    metrics: { pedidos30d: totalOrders, tiendasConPedidos: rows.length, tiendasSinPedidos: notSelling.length, concentracionTop3: share },
    importance: notSelling.length > activeStores.length / 2 ? 3 : 2,
  };
}

async function customerSearches() {
  const terms = await prisma.searchTerm.findMany({ where: { blocked: false }, orderBy: { count: "desc" }, take: 40, select: { term: true, count: true, lastSearchedAt: true } });
  if (terms.length === 0) {
    return { key: "demanda-busquedas", area: "demanda", title: "Qué buscan los clientes", summary: "Todavía no hay búsquedas registradas.", recommendation: "Cuando los clientes empiecen a buscar, aquí verás qué piden y qué no encuentran.", metrics: {}, importance: 1 };
  }
  const checked = [];
  for (const t of terms.slice(0, 20)) {
    const found = await prisma.product.count({ where: { isActive: true, name: { contains: t.term, mode: "insensitive" } } });
    checked.push({ termino: t.term, busquedas: t.count, productos: found });
  }
  const missing = checked.filter((c) => c.productos === 0);
  return {
    key: "demanda-busquedas",
    area: "demanda",
    title: "Qué buscan los clientes",
    summary: `Lo más buscado: ${list(checked.slice(0, 6).map((c) => `${c.termino} (${c.busquedas})`), 6)}. ${missing.length > 0 ? `Buscan y no hay ningún producto con ese nombre: ${list(missing.map((c) => `${c.termino} (${c.busquedas})`))}.` : "Todo lo más buscado tiene productos publicados."}`,
    recommendation: missing.length > 0 ? `Pide a las tiendas que publiquen ${list(missing.slice(0, 3).map((c) => c.termino), 3)}: es demanda real sin oferta. También sirve como idea para tus publicaciones en redes.` : "Hay oferta para lo que piden. Usa los términos más buscados como títulos de ofertas y publicaciones.",
    metrics: { masBuscados: checked.slice(0, 15), sinProductos: missing.slice(0, 10) },
    importance: missing.length > 0 ? 3 : 2,
  };
}

async function productRequests() {
  const since = new Date(Date.now() - 30 * DAY);
  const grouped = await prisma.productRequest.groupBy({ by: ["productId"], where: { createdAt: { gte: since } }, _count: { _all: true }, orderBy: { _count: { productId: "desc" } }, take: 5 });
  const products = await prisma.product.findMany({ where: { id: { in: grouped.map((g) => g.productId) } }, select: { id: true, name: true, vendor: { select: { companyName: true } } } });
  const info = new Map(products.map((p) => [p.id, p]));
  const rows = grouped.map((g) => ({ producto: info.get(g.productId)?.name ?? "producto", tienda: info.get(g.productId)?.vendor.companyName ?? "", pedidos: g._count._all }));
  return {
    key: "demanda-solicitudes",
    area: "demanda",
    title: "Productos agotados que piden los clientes",
    summary: rows.length === 0 ? "En 30 días nadie pidió reponer un producto agotado." : `Clientes pidieron reponer: ${list(rows.map((r) => `${r.producto} de ${r.tienda} (${r.pedidos})`), 5)}.`,
    recommendation: rows.length === 0 ? "Sin solicitudes pendientes de reposición." : "Avisa a esas tiendas que tienen clientes esperando: reponer ese stock es venta casi segura.",
    metrics: { solicitudes30d: rows },
    importance: rows.length > 0 ? 2 : 1,
  };
}

async function customersGrowth() {
  const now = Date.now();
  const [new30, prev30, withOrders, total] = await Promise.all([
    prisma.user.count({ where: { role: "CUSTOMER", deletedAt: null, createdAt: { gte: new Date(now - 30 * DAY) } } }),
    prisma.user.count({ where: { role: "CUSTOMER", deletedAt: null, createdAt: { gte: new Date(now - 60 * DAY), lt: new Date(now - 30 * DAY) } } }),
    prisma.order.groupBy({ by: ["customerId"], where: { customerId: { not: null }, status: { not: "CANCELLED" } } }),
    prisma.user.count({ where: { role: "CUSTOMER", deletedAt: null } }),
  ]);
  const buyers = withOrders.length;
  const trend = prev30 === 0 ? (new30 > 0 ? "sube" : "estable") : new30 > prev30 * 1.15 ? "sube" : new30 < prev30 * 0.85 ? "baja" : "estable";
  return {
    key: "clientes-crecimiento",
    area: "clientes",
    title: "Crecimiento y compra de clientes",
    summary: `Hay ${total} clientes registrados. En 30 días se registraron ${new30} (los 30 anteriores: ${prev30}): el registro ${trend}. Han comprado alguna vez ${buyers} (${pct(buyers, total)}% de los registrados).`,
    recommendation: pct(buyers, total) < 40 ? "Muchos clientes se registran y no compran. Prueba ofertas de primera compra y avisos a quienes dejaron productos en el carrito." : "Buena parte de los clientes compra. Enfócate en que repitan: ofertas y avisos de productos nuevos de las tiendas que ya compraron.",
    metrics: { clientes: total, nuevos30d: new30, nuevosAnteriores30d: prev30, conCompra: buyers, tendencia: trend },
    importance: 2,
  };
}

async function classifieds() {
  const since = new Date(Date.now() - 30 * DAY);
  const [created, owners] = await Promise.all([
    prisma.customerListing.count({ where: { createdAt: { gte: since } } }),
    prisma.customerListing.groupBy({ by: ["ownerId"], where: { createdAt: { gte: since } } }),
  ]);
  return {
    key: "venta-rapida-actividad",
    area: "venta_rapida",
    title: "Qué publican los clientes en Venta rápida",
    summary: `En 30 días los clientes publicaron ${created} anuncios, de ${owners.length} personas distintas.`,
    recommendation: created === 0 ? "Nadie publicó en Venta rápida este mes: muéstrala más en la portada y en redes." : "Revisa que los anuncios nuevos cumplan las reglas y comparte los mejores en redes para atraer más clientes que publiquen.",
    metrics: { anuncios30d: created, personas30d: owners.length },
    importance: 1,
  };
}

async function storesHealth() {
  const since14 = new Date(Date.now() - 14 * DAY);
  const [newStores, noProducts, plansGroup, unverified, active] = await Promise.all([
    prisma.vendor.findMany({ where: { deletedAt: null, createdAt: { gte: since14 } }, select: { companyName: true, _count: { select: { products: true } } } }),
    prisma.vendor.count({ where: { deletedAt: null, status: "ACTIVE", isBlocked: false, products: { none: {} } } }),
    prisma.vendor.groupBy({ by: ["planType"], where: { deletedAt: null, status: "ACTIVE", isBlocked: false }, _count: { _all: true } }),
    prisma.vendor.count({ where: { deletedAt: null, status: "ACTIVE", isBlocked: false, verificationStatus: { not: "VERIFIED" } } }),
    prisma.vendor.count({ where: { deletedAt: null, status: "ACTIVE", isBlocked: false } }),
  ]);
  const newEmpty = newStores.filter((s) => s._count.products === 0).map((s) => s.companyName);
  return {
    key: "tiendas-salud",
    area: "tiendas",
    title: "Estado de las tiendas y sus planes",
    summary: `Hay ${active} tiendas activas; ${unverified} sin verificar y ${noProducts} sin ningún producto. En las últimas 2 semanas se crearon ${newStores.length} tiendas${newEmpty.length > 0 ? `, y estas aún no publican nada: ${list(newEmpty)}` : ""}. Por plan: ${plansGroup.map((g) => `${g.planType} ${g._count._all}`).join(", ") || "sin datos"}.`,
    recommendation: newEmpty.length > 0 ? `Dale la bienvenida y ayuda a publicar su primer producto a ${list(newEmpty, 3)}: una tienda sin productos no se ve y se pierde.` : unverified > active / 2 ? "Más de la mitad de las tiendas no está verificada: muestra el beneficio de la insignia para que completen la verificación." : "Las tiendas nuevas ya están publicando. Sigue acompañándolas en su verificación.",
    metrics: { tiendasActivas: active, sinVerificar: unverified, sinProductos: noProducts, nuevas14d: newStores.length, nuevasSinProductos: newEmpty.length, porPlan: Object.fromEntries(plansGroup.map((g) => [g.planType, g._count._all])) },
    importance: newEmpty.length > 0 || noProducts > 0 ? 3 : 2,
  };
}

async function categoriesCoverage() {
  const grouped = await prisma.product.groupBy({ by: ["categoryId"], where: { isActive: true, categoryId: { not: null } }, _count: { _all: true } });
  const cats = await prisma.category.findMany({ select: { id: true, name: true } });
  const counts = new Map(grouped.map((g) => [g.categoryId, g._count._all]));
  const withCount = cats.map((c) => ({ categoria: c.name, productos: counts.get(c.id) ?? 0 }));
  const top = [...withCount].sort((a, b) => b.productos - a.productos).slice(0, 5);
  const empty = withCount.filter((c) => c.productos === 0).map((c) => c.categoria);
  return {
    key: "contenido-categorias",
    area: "contenido",
    title: "Qué categorías tienen más y menos productos",
    summary: `Con más productos: ${list(top.map((c) => `${c.categoria} (${c.productos})`), 5) || "sin datos"}. ${empty.length > 0 ? `${empty.length} de ${cats.length} categorías no tienen ningún producto${empty.length <= 8 ? `: ${list(empty, 8)}` : ""}.` : "Todas las categorías tienen productos."}`,
    recommendation: empty.length > 20 ? `Casi todas las categorías están vacías: concentra el crecimiento en las que ya funcionan (${list(top.slice(0, 3).map((c) => c.categoria), 3)}) y pide a las tiendas más productos en ellas antes de abrir categorías nuevas.` : empty.length > 0 ? "Busca tiendas que puedan publicar en las categorías vacías, o escóndelas si no vas a cubrirlas: un cliente que entra a una categoría vacía se va." : "El catálogo cubre todas las categorías.",
    metrics: { masProductos: top, categoriasVacias: empty.length },
    importance: empty.length > 5 ? 2 : 1,
  };
}

const LEARNERS = [howItWorks, contentByStore, publishingRhythm, categoriesCoverage, salesByWeekday, salesConcentration, customerSearches, productRequests, customersGrowth, classifieds, storesHealth, errorLessons, sectionUsage, clientClicks, adminWork];

// Recalcula la base de conocimiento. Una pieza que falle no tira a las demás.
export async function learnPlatform() {
  const learned = [];
  const failed = [];
  // Lo que el admin editó a mano queda fijado: se sigue contando como aprendido, pero no se pisa.
  const pinned = new Set((await prisma.platformKnowledge.findMany({ where: { kind: "AUTO", pinned: true }, select: { key: true } })).map((p) => p.key));
  for (const learn of LEARNERS) {
    try {
      const out = await learn();
      for (const e of Array.isArray(out) ? out : [out]) {
        if (!pinned.has(e.key)) {
          const data = { kind: "AUTO", area: e.area, title: e.title, summary: e.summary, recommendation: e.recommendation ?? null, metrics: e.metrics ?? undefined, importance: e.importance ?? 2, learnedAt: new Date() };
          await prisma.platformKnowledge.upsert({ where: { key: e.key }, create: { key: e.key, ...data }, update: data });
        }
        learned.push(e.key);
      }
    } catch (err) {
      console.error(`[knowledge] ${learn.name} falló:`, err);
      failed.push(learn.name);
    }
  }
  // Una entrada AUTO que ya no se genera (se quitó una pieza) deja de mostrarse.
  await prisma.platformKnowledge.deleteMany({ where: { kind: "AUTO", pinned: false, key: { notIn: learned } } });
  return { learned: learned.length, failed };
}

export async function listKnowledge({ area = null, onlyActive = false } = {}) {
  return prisma.platformKnowledge.findMany({
    where: { ...(area ? { area } : {}), ...(onlyActive ? { active: true } : {}) },
    orderBy: [{ importance: "desc" }, { learnedAt: "desc" }],
  });
}

// Si la base nunca se llenó (o está vieja), se aprende antes de responder.
export async function ensureFreshKnowledge(maxAgeMs = 24 * 3600000) {
  const latest = await prisma.platformKnowledge.findFirst({ where: { kind: "AUTO" }, orderBy: { learnedAt: "desc" }, select: { learnedAt: true } });
  if (!latest || Date.now() - latest.learnedAt.getTime() > maxAgeMs) await learnPlatform();
}
