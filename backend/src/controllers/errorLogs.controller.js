import { prisma } from "../lib/prisma.js";

// Bloque 33: panel de Admin > Errores — único lugar donde se ve el detalle
// técnico real de una falla (mensaje de excepción, código de estado,
// contexto). "origin" llega como lista separada por coma (ej.
// "BOT_TIENDA,BOT_GENERAL" para el filtro "Solo bots" del frontend) — el
// backend no necesita saber nada de los grupos de filtro de la UI, solo
// filtra por los valores de ErrorOrigin que le llegan.
export async function listErrorLogs(req, res) {
  const origins = typeof req.query.origin === "string" && req.query.origin.length ? req.query.origin.split(",") : undefined;
  const resolvedParam = req.query.resolved;
  // Búsqueda por número ("E-00123", "123"): trae ese error sin importar los filtros.
  const codeMatch = typeof req.query.code === "string" ? req.query.code.match(/^\s*(?:e-?)?0*(\d{1,9})\s*$/i) : null;

  const errors = await prisma.errorLog.findMany({
    where: codeMatch
      ? { code: Number(codeMatch[1]) }
      : {
          origin: origins ? { in: origins } : undefined,
          resolved: resolvedParam === "true" ? true : resolvedParam === "false" ? false : undefined,
        },
    orderBy: { createdAt: "desc" },
    take: 300,
  });
  res.json({ errors });
}

// Badge de la barra lateral de Admin (AdminLayout.jsx) — endpoint liviano
// aparte de listErrorLogs para no traer 300 mensajes/contextos completos
// solo para mostrar un número.
// El número del menú lateral de Errores suma los errores sin resolver y los tickets de las tiendas todavía abiertos.
export async function getUnresolvedErrorCount(_req, res) {
  const [errors, tickets] = await Promise.all([
    prisma.errorLog.count({ where: { resolved: false } }),
    prisma.supportTicket.count({ where: { status: { in: ["NEW", "IN_REVIEW", "WAITING_REPORTER"] } } }),
  ]);
  res.json({ count: errors + tickets, errors, tickets });
}

// Nunca se borra un error — solo se marca, mantiene el historial completo
// (mismo criterio que AdminSuggestions "Marcar como revisada").
export async function resolveErrorLog(req, res) {
  const { id } = req.params;
  // Cómo se resolvió es opcional, pero es lo que el asistente aprende para la próxima vez.
  const resolution = typeof req.body?.resolution === "string" ? req.body.resolution.trim().slice(0, 1000) || null : null;
  const error = await prisma.errorLog.update({ where: { id }, data: { resolved: true, resolvedAt: new Date(), resolvedById: req.user?.id ?? null, ...(resolution ? { resolution } : {}) } });
  res.json({ error });
}
