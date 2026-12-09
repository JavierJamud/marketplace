import { z } from "zod";
import { prisma } from "./prisma.js";
import { clip } from "./assistantData.js";
import { ledgerBalances } from "./agentLedger.js";
import { payoutWindow } from "./agentWallet.js";
import { termsText } from "../controllers/agentMemberships.controller.js";

// Herramientas de SOLO LECTURA del asistente de los agentes de ventas. El agente sale de la sesión (ctx.userId): ninguna herramienta
// recibe un id de agente ni de tienda. Solo se ven datos de las tiendas con las que trabaja (membresía aprobada o en pausa); nunca el
// total de un pedido ni datos de un cliente, igual que en su panel.

async function agentOf(userId) {
  const agent = await prisma.salesAgent.findUnique({ where: { userId }, select: { id: true, code: true, kycSubmittedAt: true } });
  if (!agent) throw new Error("Sin perfil de agente");
  return agent;
}

const limitSchema = (max, def) => z.number().int().min(1).max(max).default(def);

export const AGENT_TOOLS = {
  mi_cuenta: {
    description: "Tu cuenta de agente: tu código único, si tu verificación de identidad está enviada y con cuántas tiendas trabajas o esperas respuesta.",
    args: "{}",
    schema: z.object({}),
    async run(_args, { userId }) {
      const agent = await agentOf(userId);
      const rows = await prisma.agentMembership.groupBy({ by: ["status"], where: { agentId: agent.id }, _count: true });
      const count = (s) => rows.find((r) => r.status === s)?._count ?? 0;
      return { codigo: agent.code, verificacionEnviada: !!agent.kycSubmittedAt, tiendasAprobadas: count("APPROVED"), enPausa: count("PAUSED"), solicitudesEsperando: count("PENDING"), rechazadas: count("REJECTED") };
    },
  },
  mis_tiendas: {
    description: "Las tiendas con las que trabajas o a las que pediste trabajar: estado, tu comisión, la moneda y el método con que te paga cada una.",
    args: "{}",
    schema: z.object({}),
    async run(_args, { userId }) {
      const agent = await agentOf(userId);
      const rows = await prisma.agentMembership.findMany({ where: { agentId: agent.id }, orderBy: { updatedAt: "desc" }, take: 30, include: { vendor: { select: { companyName: true } } } });
      return {
        tiendas: rows.map((m) => ({
          tienda: m.vendor.companyName,
          estado: { PENDING: "esperando respuesta", APPROVED: "trabajas con ella", PAUSED: "en pausa", REJECTED: "no aprobada" }[m.status],
          condiciones: m.status === "APPROVED" || m.status === "PAUSED" ? termsText(m) || null : null,
          indicacionDePago: m.status === "APPROVED" || m.status === "PAUSED" ? clip(m.payoutNote, 160) || null : null,
          respuestaDeLaTienda: clip(m.reviewNote, 160) || null,
        })),
      };
    },
  },
  mis_ganancias: {
    description: "Lo que has ganado con CADA tienda (no hay un saldo único): disponible para pedir, en proceso, ya pedido y ganado en total, por moneda. Dice si hoy se pueden pedir pagos (solo los sábados).",
    args: "{}",
    schema: z.object({}),
    async run(_args, { userId }) {
      const agent = await agentOf(userId);
      const rows = await prisma.agentMembership.findMany({ where: { agentId: agent.id, status: { in: ["APPROVED", "PAUSED"] } }, take: 30, include: { vendor: { select: { companyName: true } } } });
      const out = [];
      for (const m of rows) out.push({ tienda: m.vendor.companyName, saldos: (await ledgerBalances(m.id)).map((b) => ({ moneda: b.currency, disponible: b.available, enProceso: b.processing, yaSolicitado: b.reserved, gananciaTotal: b.earned })) });
      const w = payoutWindow();
      return { hoySePuedePedirPago: w.open, proximoDiaDePago: w.nextLabel, porTienda: out };
    },
  },
  productos_de_una_tienda: {
    description: "Productos publicados de una tienda con la que trabajas (solo lectura): nombre, precio, moneda y si hay en existencia. Úsala para saber qué puedes ofrecer.",
    args: '{ "tienda": "nombre de la tienda", "busqueda": "texto del producto" (opcional), "limite": 1-15 }',
    schema: z.object({ tienda: z.string().trim().min(2).max(80), busqueda: z.string().trim().max(60).optional(), limite: limitSchema(15, 10) }),
    async run({ tienda, busqueda, limite }, { userId }) {
      const agent = await agentOf(userId);
      const m = await prisma.agentMembership.findFirst({
        where: { agentId: agent.id, status: "APPROVED", vendor: { companyName: { contains: tienda, mode: "insensitive" } } },
        include: { vendor: { select: { id: true, companyName: true } } },
      });
      if (!m) return { error: "No trabajas con una tienda con ese nombre (o todavía no te aprobó)." };
      const products = await prisma.product.findMany({
        where: { vendorId: m.vendor.id, isActive: true, ...(busqueda ? { name: { contains: busqueda, mode: "insensitive" } } : {}) },
        orderBy: { salesCount: "desc" },
        take: limite,
        select: { name: true, price: true, currency: true, stock: true, unlimitedStock: true },
      });
      const pct = m.commissionType === "PERCENT" ? Number(m.commissionValue) : null;
      return { tienda: m.vendor.companyName, comision: termsText(m), productos: products.map((p) => ({ nombre: clip(p.name, 80), precio: Number(p.price), moneda: p.currency, enExistencia: p.unlimitedStock || p.stock > 0, unidadesQueQuedan: p.unlimitedStock ? "disponible siempre" : Math.max(0, p.stock), gananciaPorUnidad: pct === null ? null : Math.round(Number(p.price) * pct) / 100 })) };
    },
  },
  tiendas_que_reciben_agentes: {
    description: "Tiendas de la plataforma que aceptan solicitudes de agentes y a las que todavía no les has pedido trabajar.",
    args: '{ "limite": 1-12 }',
    schema: z.object({ limite: limitSchema(12, 8) }),
    async run({ limite }, { userId }) {
      const agent = await agentOf(userId);
      const asked = (await prisma.agentMembership.findMany({ where: { agentId: agent.id }, select: { vendorId: true } })).map((m) => m.vendorId);
      const stores = await prisma.vendor.findMany({
        where: { isBlocked: false, status: "ACTIVE", isPrivate: false, deletedAt: null, acceptsAgents: true, id: { notIn: asked } },
        orderBy: { companyName: "asc" },
        take: limite,
        select: { companyName: true, businessCategory: { select: { name: true } } },
      });
      return { tiendas: stores.map((s) => ({ nombre: s.companyName, rubro: s.businessCategory?.name ?? null })) };
    },
  },
  como_funciona_el_programa: {
    description: "Las reglas del programa de agentes: un solo código para todas las tiendas, cómo se gana, cuándo se cobra, qué ves y qué no, y cómo se compartan los productos.",
    args: "{}",
    schema: z.object({}),
    async run() {
      return {
        reglas: [
          "Tienes un solo código de agente y sirve en el carrito de todas las tiendas que te aprobaron.",
          "Cada tienda decide si te aprueba y fija tu comisión (un porcentaje de la venta o un monto fijo por venta), la moneda y el método de pago.",
          "No hay comisión mínima ni máxima: cada tienda decide cuánto ganas con ella (por ejemplo un 4 % del precio de cada unidad vendida, o un monto fijo por pedido).",
          "Ves cuánto ganas por cada unidad de cada producto y cuántas unidades le quedan a la tienda.",
          "Si la tienda lo permite, puedes crear pedidos y aprobar los que llegan con tu código.",
          "No hay un saldo único: lo que ganas con cada tienda lo cobras a esa tienda, en su moneda y con su método.",
          "Los pagos se piden solo los sábados, completos o en parte, y la tienda te paga directamente.",
          "Las comisiones pueden quedar en proceso unos días (plazo de reclamo de la tienda) antes de poder pedirse.",
          "Solo ves la comisión de cada pedido hecho con tu código; nunca el total del pedido ni los datos del cliente.",
          "Una compra a tu nombre no genera comisión.",
          "Las conversaciones con este asistente las pueden ver las tiendas con las que trabajas y la administración, para mejorar el servicio.",
        ],
      };
    },
  },
  conversaciones_anteriores: {
    description: "Busca en TUS conversaciones anteriores con este asistente (otras conversaciones, no la actual). Sin 'busqueda' devuelve las más recientes con su título.",
    args: '{ "busqueda": "texto a buscar" (opcional), "limite": 1-8 }',
    schema: z.object({ busqueda: z.string().trim().max(80).optional(), limite: limitSchema(8, 5) }),
    async run({ busqueda, limite }, { userId, conversationId }) {
      const owner = { scope: "AGENT", userId, vendorId: null };
      if (busqueda) {
        const rows = await prisma.assistantMessage.findMany({
          where: { ...owner, ...(conversationId ? { conversationId: { not: conversationId } } : {}), content: { contains: busqueda, mode: "insensitive" } },
          orderBy: { createdAt: "desc" },
          take: limite,
          select: { role: true, content: true, createdAt: true, conversation: { select: { title: true } } },
        });
        return { coincidencias: rows.map((r) => ({ conversacion: clip(r.conversation?.title, 60), fecha: r.createdAt.toISOString().slice(0, 10), quien: r.role === "user" ? "persona" : "asistente", texto: clip(r.content, 240) })) };
      }
      const convs = await prisma.assistantConversation.findMany({ where: { ...owner, ...(conversationId ? { id: { not: conversationId } } : {}) }, orderBy: { updatedAt: "desc" }, take: limite, select: { title: true, updatedAt: true } });
      return { conversaciones: convs.map((c) => ({ titulo: clip(c.title, 60), ultimaActividad: c.updatedAt.toISOString().slice(0, 10) })) };
    },
  },
};

// Pantallas a las que el asistente puede enviar al agente (solo estas rutas).
export const AGENT_LINKS = {
  "/agente": "Resumen y tu código",
  "/agente/tiendas": "Tiendas y solicitudes",
  "/agente/ganancias": "Mis ganancias",
  "/agentes-de-ventas": "Cómo funciona el programa",
};
