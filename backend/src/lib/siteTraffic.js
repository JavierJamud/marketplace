import { prisma } from "./prisma.js";

// Visitas al sitio público por día y zona (SiteTrafficDay). La página avisa al cambiar de pantalla; aquí solo se suma.
// Las zonas son una lista cerrada: lo que no está en ella se descarta (nadie puede crear filas con nombres inventados).
export const SITE_AREAS = {
  inicio: "Inicio",
  catalogo: "Catálogo y búsqueda",
  tiendas: "Lista de tiendas",
  mapa: "Mapa de negocios",
  tienda: "Página de una tienda",
  producto: "Ficha de producto",
  "ventas-rapidas": "Ventas rápidas",
  carrito: "Carrito y pago",
  cuenta: "Cuenta del cliente",
  planes: "Planes y vender",
  ayuda: "Ayuda, preguntas y contacto",
  rastreo: "Rastrear pedido",
  mesa: "Pedido en mesa (QR)",
  otras: "Otras páginas",
};

// Recorrido de compra, por visita: se guarda en la misma tabla con su propio nombre, pero NO es una pantalla del sitio, así
// que siteTrafficBetween lo deja fuera de las visitas y las páginas vistas. Lo avisa la web (lib/siteTraffic.js del frontend).
export const FUNNEL_STEPS = {
  "embudo-carrito": "Con productos en el carrito",
  "embudo-pago": "Llegaron al pago",
  "embudo-confirmar": "Pulsaron confirmar",
  "embudo-pedido": "Pedido creado",
  "embudo-fallo": "Les falló al confirmar",
};

export function havanaDay(date = new Date()) {
  const s = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Havana" }).format(date);
  return new Date(`${s}T00:00:00Z`);
}

export async function bumpSiteTraffic(area, newSession) {
  const step = Object.hasOwn(FUNNEL_STEPS, area);
  if (!step && !Object.hasOwn(SITE_AREAS, area)) return;
  const day = havanaDay();
  const sessions = newSession && !step ? 1 : 0;
  await prisma.siteTrafficDay
    .upsert({ where: { day_area: { day, area } }, create: { day, area, views: 1, sessions }, update: { views: { increment: 1 }, sessions: { increment: sessions } } })
    .catch(() => {});
}

// Visitas por zona entre dos días de Cuba (desde incluido, hasta excluido, como los da havanaDay): [{ area, label, views,
// sessions }], de la más vista a la menos.
export async function siteTrafficBetween(fromDay, toDay) {
  const rows = await prisma.siteTrafficDay.groupBy({ by: ["area"], where: { day: { gte: fromDay, lt: toDay }, area: { notIn: Object.keys(FUNNEL_STEPS) } }, _sum: { views: true, sessions: true } });
  return rows
    .map((r) => ({ area: r.area, label: SITE_AREAS[r.area] ?? r.area, views: r._sum.views ?? 0, sessions: r._sum.sessions ?? 0 }))
    .sort((a, b) => b.views - a.views);
}

// Cuántas visitas llegaron a cada paso de la compra entre dos días de Cuba. `since`: primer día con datos (para decir desde
// cuándo se mide cuando el periodo empieza antes).
export async function funnelBetween(fromDay, toDay) {
  const keys = Object.keys(FUNNEL_STEPS);
  const [rows, first] = await Promise.all([
    prisma.siteTrafficDay.groupBy({ by: ["area"], where: { day: { gte: fromDay, lt: toDay }, area: { in: keys } }, _sum: { views: true } }),
    prisma.siteTrafficDay.findFirst({ where: { area: { in: keys } }, orderBy: { day: "asc" }, select: { day: true } }),
  ]);
  const views = new Map(rows.map((r) => [r.area, r._sum.views ?? 0]));
  return { steps: keys.map((key) => ({ key, label: FUNNEL_STEPS[key], visits: views.get(key) ?? 0 })), since: first?.day ?? null };
}
