import { prisma } from "../lib/prisma.js";

// Aprendizajes de la base de conocimiento sobre ERRORES y SOLUCIONES, USO de la plataforma y TRABAJO del admin
// (fase 1 de "la base debe recoger todo lo de la plataforma"). Igual que platformKnowledge.service.js: lectura de datos
// reales, cálculo directo, sin texto inventado. Cada función devuelve una entrada o una lista de entradas.
// Privacidad: aquí solo hay patrones y conteos; nunca mensajes de clientes, correos ni teléfonos.

const DAY = 86400000;
const CUBA_OFFSET_MS = -5 * 3600000;
const WEEKDAYS = ["domingo", "lunes", "martes", "miércoles", "jueves", "viernes", "sábado"];
const list = (names, max = 5) => names.slice(0, max).join(", ") + (names.length > max ? ` y ${names.length - max} más` : "");
const pct = (a, b) => (b > 0 ? Math.round((a / b) * 100) : 0);

const ORIGIN_LABEL = { AI_HEALTH_CHECK: "revisión de IA" };
const hash = (text) => {
  let h = 0;
  for (const c of text) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return h.toString(36);
};
// Mismo error con distinto id, número o correo = mismo patrón.
const patternOf = (message) =>
  String(message ?? "")
    .replace(/\S+@\S+/g, "[correo]")
    .replace(/[a-z0-9]{20,}/gi, "#")
    .replace(/\d+/g, "N")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 160);
const clip = (t, n) => (String(t ?? "").length > n ? `${String(t).slice(0, n - 1)}…` : String(t ?? ""));
const hours = (ms) => (ms < 3600000 ? `${Math.max(1, Math.round(ms / 60000))} min` : ms < DAY ? `${Math.round(ms / 3600000)} h` : `${Math.round(ms / DAY)} días`);

export async function errorLessons() {
  const since = new Date(Date.now() - 90 * DAY);
  const rows = await prisma.errorLog.findMany({ where: { createdAt: { gte: since } }, orderBy: { createdAt: "desc" }, take: 4000, select: { origin: true, message: true, resolved: true, resolution: true, resolvedAt: true, createdAt: true } });
  const groups = new Map();
  for (const r of rows) {
    const pattern = patternOf(r.message);
    const key = `${r.origin}|${pattern}`;
    const g = groups.get(key) ?? { origin: r.origin, pattern, count: 0, resolved: 0, last: r.createdAt, times: [], solutions: new Map() };
    g.count++;
    if (r.resolved) {
      g.resolved++;
      if (r.resolvedAt) g.times.push(Math.max(0, r.resolvedAt.getTime() - r.createdAt.getTime()));
      // La revisión automática escribe la solución en el propio mensaje ("resuelto: ...").
      const sol = r.resolution?.trim() || (r.origin === "AI_HEALTH_CHECK" ? r.message.split("resuelto:")[1]?.trim() : null);
      if (sol) g.solutions.set(clip(sol, 220), (g.solutions.get(clip(sol, 220)) ?? 0) + 1);
    }
    groups.set(key, g);
  }
  const all = [...groups.values()];
  const total = rows.length;
  const resolvedTotal = rows.filter((r) => r.resolved).length;
  const times = rows.filter((r) => r.resolved && r.resolvedAt).map((r) => r.resolvedAt.getTime() - r.createdAt.getTime()).sort((a, b) => a - b);
  const median = times.length ? times[Math.floor(times.length / 2)] : null;
  const withSolution = all.filter((g) => g.solutions.size > 0).length;
  const byOrigin = new Map();
  for (const g of all) byOrigin.set(g.origin, (byOrigin.get(g.origin) ?? 0) + g.count);
  const topOrigins = [...byOrigin.entries()].sort((a, b) => b[1] - a[1]);

  const entries = [
    {
      key: "errores-resumen",
      area: "errores",
      title: "Cómo van los errores y cómo se resuelven",
      summary:
        total === 0
          ? "En 90 días no se registró ningún error."
          : `En 90 días hubo ${total} errores de ${all.length} tipos distintos; ${resolvedTotal} (${pct(resolvedTotal, total)}%) están resueltos${median ? ` y se resuelven en una mediana de ${hours(median)}` : ""}. Origen más frecuente: ${list(topOrigins.slice(0, 3).map(([o, n]) => `${ORIGIN_LABEL[o] ?? o} (${n})`), 3)}. ${withSolution} tipos de error tienen una solución anotada.`,
      recommendation: total > 0 && withSolution < all.length / 2 ? "Cuando marques un error como resuelto, escribe cómo lo arreglaste: así el asistente te dice qué hacer la próxima vez que se repita." : "Sigue anotando cómo resuelves cada error: el asistente lo reutiliza cuando se repite.",
      metrics: { errores90d: total, tipos: all.length, resueltos: resolvedTotal, medianaResolucionMs: median, conSolucion: withSolution },
      importance: total - resolvedTotal > 10 ? 3 : 2,
    },
  ];
  // Los 25 tipos más frecuentes y, además, todos los que ya tienen una solución anotada (hasta 25 más): lo resuelto no se pierde.
  const ranked = all.sort((a, b) => b.count - a.count || b.last - a.last);
  const picked = new Set([...ranked.slice(0, 25), ...ranked.filter((g) => g.solutions.size > 0).slice(0, 25)]);
  for (const g of picked) {
    const sols = [...g.solutions.entries()].sort((a, b) => b[1] - a[1]).map(([t, n]) => { const c = t.replace(/[.s]+$/, ""); return n > 1 ? `${c} (${n} veces)` : c; });
    const open = g.count - g.resolved;
    entries.push({
      key: `error-${g.origin}-${hash(g.pattern)}`,
      area: "errores",
      title: `Error: ${clip(g.pattern, 90)}`,
      summary: `Origen ${ORIGIN_LABEL[g.origin] ?? g.origin}. Pasó ${g.count} ${g.count === 1 ? "vez" : "veces"} en 90 días (última: ${g.last.toISOString().slice(0, 10)}); ${g.resolved} resueltas y ${open} sin resolver${g.times.length ? `, tardando ${hours(g.times.sort((a, b) => a - b)[Math.floor(g.times.length / 2)])} en resolverse` : ""}. ${sols.length ? `Cómo se resolvió: ${list(sols, 3)}.` : "Aún no hay una solución anotada."}`,
      recommendation: sols.length ? `Si vuelve a pasar, aplica lo que ya funcionó: ${clip(sols[0], 160)}` : open > 0 ? "Revisa este error y anota cómo lo resuelves al marcarlo como resuelto." : "Se resolvió sin dejar la solución anotada.",
      metrics: { origen: g.origin, veces: g.count, resueltos: g.resolved, sinResolver: open, soluciones: sols.slice(0, 5) },
      importance: open > 0 && g.count >= 3 ? 3 : open > 0 ? 2 : 1,
    });
  }
  return entries;
}

export async function sectionUsage() {
  const since = new Date(Date.now() - 30 * DAY);
  const [rows, vendors] = await Promise.all([
    prisma.vendorSectionUsage.groupBy({ by: ["section", "vendorId"], where: { day: { gte: since } }, _sum: { views: true, activeMs: true, actions: true } }),
    prisma.vendor.count({ where: { deletedAt: null, status: "ACTIVE", isBlocked: false } }),
  ]);
  if (rows.length === 0) {
    return { key: "uso-secciones", area: "uso", title: "Qué secciones usan las tiendas", summary: "Todavía no hay uso registrado en los paneles de las tiendas.", recommendation: "Cuando las tiendas entren a sus paneles, aquí verás qué usan y qué ignoran.", metrics: {}, importance: 1 };
  }
  const bySection = new Map();
  for (const r of rows) {
    const s = bySection.get(r.section) ?? { section: r.section, views: 0, ms: 0, actions: 0, vendors: new Set() };
    s.views += r._sum.views ?? 0;
    s.ms += r._sum.activeMs ?? 0;
    s.actions += r._sum.actions ?? 0;
    s.vendors.add(r.vendorId);
    bySection.set(r.section, s);
  }
  const all = [...bySection.values()];
  const byViews = [...all].sort((a, b) => b.views - a.views);
  const rarely = all.filter((s) => s.vendors.size <= Math.max(1, Math.floor(vendors * 0.25))).sort((a, b) => a.vendors.size - b.vendors.size);
  const friction = all.filter((s) => s.views >= 20 && s.actions === 0).map((s) => s.section);
  const usedBy = (s) => `${s.section} (${s.views} visitas, ${s.vendors.size} tiendas)`;
  return {
    key: "uso-secciones",
    area: "uso",
    title: "Qué secciones usan las tiendas",
    summary: `En 30 días las tiendas usaron más: ${list(byViews.slice(0, 5).map(usedBy), 5)}. ${rarely.length ? `Casi nadie usa: ${list(rarely.map((s) => `${s.section} (${s.vendors.size} de ${vendors} tiendas)`), 5)}.` : "Todas las secciones las usan varias tiendas."} ${friction.length ? `Secciones con muchas visitas y ninguna acción (posible confusión): ${list(friction, 4)}.` : ""}`,
    recommendation: rarely.length ? `Explica con un aviso o un video las secciones poco usadas (${list(rarely.slice(0, 3).map((s) => s.section), 3)}): son funciones que las tiendas pagan o esperan y no aprovechan.` : "El uso está repartido. Mide cuáles secciones llevan a vender más.",
    metrics: { tiendasActivas: vendors, secciones: byViews.slice(0, 12).map((s) => ({ seccion: s.section, visitas: s.views, acciones: s.actions, tiendas: s.vendors.size, minutosActivos: Math.round(s.ms / 60000) })), pocoUsadas: rarely.map((s) => s.section), sinAcciones: friction },
    importance: rarely.length > 3 || friction.length > 0 ? 2 : 1,
  };
}

export async function clientClicks() {
  const now = Date.now();
  const [now30, prev30, traffic] = await Promise.all([
    prisma.productClickEvent.groupBy({ by: ["source"], where: { createdAt: { gte: new Date(now - 30 * DAY) } }, _count: { _all: true } }),
    prisma.productClickEvent.count({ where: { createdAt: { gte: new Date(now - 60 * DAY), lt: new Date(now - 30 * DAY) } } }),
    prisma.siteTrafficDay.groupBy({ by: ["area"], where: { day: { gte: new Date(now - 30 * DAY) } }, _sum: { views: true, sessions: true } }),
  ]);
  const total = now30.reduce((s, r) => s + r._count._all, 0);
  const sources = now30.map((r) => ({ origen: r.source ?? "otro", clics: r._count._all })).sort((a, b) => b.clics - a.clics);
  const areas = traffic.map((t) => ({ zona: t.area, visitas: t._sum.views ?? 0, sesiones: t._sum.sessions ?? 0 })).sort((a, b) => b.visitas - a.visitas);
  const trend = prev30 === 0 ? (total > 0 ? "sube" : "estable") : total > prev30 * 1.15 ? "sube" : total < prev30 * 0.85 ? "baja" : "estable";
  return {
    key: "uso-clics-clientes",
    area: "uso",
    title: "Dónde hacen clic los clientes",
    summary: total === 0 && areas.length === 0 ? "Todavía no hay clics ni visitas registradas de clientes." : `En 30 días los clientes hicieron ${total} clics en productos (los 30 anteriores: ${prev30}; ${trend}). Origen: ${list(sources.map((s) => `${s.origen} ${s.clics} (${pct(s.clics, total)}%)`), 5) || "sin datos"}. Zonas más visitadas: ${list(areas.map((a) => `${a.zona} (${a.visitas} visitas)`), 5) || "sin datos"}.`,
    recommendation: sources[0] ? `La mayoría de los clics sale de "${sources[0].origen}": cuida esa zona (productos bien ordenados, con foto y buen precio). Si "${sources[sources.length - 1].origen}" casi no recibe clics, revisa si se ve en la portada.` : "Cuando haya clics, el asistente dirá desde dónde llegan los clientes a los productos.",
    metrics: { clics30d: total, clicsAnteriores30d: prev30, origenes: sources, zonas: areas.slice(0, 10), tendencia: trend },
    importance: trend === "baja" ? 3 : 2,
  };
}

export async function adminWork() {
  const since = new Date(Date.now() - 30 * DAY);
  const rows = await prisma.activityLog.findMany({ where: { actorRole: "ADMIN", createdAt: { gte: since } }, orderBy: { createdAt: "desc" }, take: 5000, select: { action: true, meta: true, createdAt: true } });
  if (rows.length === 0) {
    return { key: "admin-trabajo", area: "admin", title: "Cómo trabaja el administrador", summary: "En 30 días no hay acciones del administrador registradas.", recommendation: "Cuando uses el panel, el asistente aprenderá tus horarios y en qué secciones trabajas más.", metrics: {}, importance: 1 };
  }
  const sections = new Map();
  const hoursOf = Array(24).fill(0);
  const dayOf = Array(7).fill(0);
  const days = new Set();
  let withReason = 0;
  for (const r of rows) {
    const sec = r.meta?.audit?.section ?? "Otra";
    sections.set(sec, (sections.get(sec) ?? 0) + 1);
    if (r.meta?.audit?.reason) withReason++;
    const local = new Date(r.createdAt.getTime() + CUBA_OFFSET_MS);
    hoursOf[local.getUTCHours()]++;
    dayOf[local.getUTCDay()]++;
    days.add(local.toISOString().slice(0, 10));
  }
  const topSections = [...sections.entries()].sort((a, b) => b[1] - a[1]);
  const topHours = [...hoursOf.keys()].sort((a, b) => hoursOf[b] - hoursOf[a]).slice(0, 3).sort((a, b) => a - b);
  const topDay = [...dayOf.keys()].sort((a, b) => dayOf[b] - dayOf[a])[0];
  const quietDay = [...dayOf.keys()].sort((a, b) => dayOf[a] - dayOf[b])[0];
  return {
    key: "admin-trabajo",
    area: "admin",
    title: "Cómo trabaja el administrador",
    summary: `En 30 días hubo ${rows.length} acciones del administrador en ${days.size} días distintos. Trabaja más en: ${list(topSections.map(([s, n]) => `${s} (${n})`), 5)}. Horas más activas (hora de Cuba): ${topHours.map((h) => `${h}:00`).join(", ")}. Día más activo: ${WEEKDAYS[topDay]}; el menos activo: ${WEEKDAYS[quietDay]}. Escribió motivo en ${pct(withReason, rows.length)}% de las acciones.`,
    recommendation: `Los avisos y pendientes importantes llegan mejor cerca de las ${topHours[0]}:00. ${pct(withReason, rows.length) < 50 ? "Escribe el motivo al decidir (suspender, aprobar, rechazar): el asistente aprende tus criterios y puede proponértelos después." : "Anotar motivos ayuda al asistente a aprender tus criterios."}`,
    metrics: { acciones30d: rows.length, diasConActividad: days.size, secciones: topSections.slice(0, 10), accionesPorHora: hoursOf, accionesPorDia: Object.fromEntries(WEEKDAYS.map((d, i) => [d, dayOf[i]])), conMotivo: withReason },
    importance: 1,
  };
}
