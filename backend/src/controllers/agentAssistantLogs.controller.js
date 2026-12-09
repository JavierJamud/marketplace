import { prisma } from "../lib/prisma.js";
import { AppError } from "../utils/AppError.js";

// Registro de las conversaciones que los agentes de ventas tienen con el asistente de IA, para mejorar el servicio y entrenar a la
// IA. Una tienda ve solo las de los agentes que trabajan con ella (aprobados o en pausa); la administración ve todas. El agente
// lo sabe: se lo dice su propio chat y las reglas del programa.

const LIST_TAKE = 60;

async function myVendorId(userId) {
  const vendor = await prisma.vendor.findUnique({ where: { userId }, select: { id: true } });
  if (!vendor) throw new AppError("No tienes una tienda registrada.", 404);
  return vendor.id;
}

async function agentUserIdsOf(vendorId) {
  const rows = await prisma.agentMembership.findMany({ where: { vendorId, status: { in: ["APPROVED", "PAUSED"] } }, select: { agent: { select: { userId: true } } } });
  return rows.map((r) => r.agent.userId);
}

async function listFor(userIds) {
  const where = userIds ? { scope: "AGENT", userId: { in: userIds } } : { scope: "AGENT" };
  const rows = await prisma.assistantConversation.findMany({ where, orderBy: { updatedAt: "desc" }, take: LIST_TAKE, select: { id: true, title: true, userId: true, updatedAt: true, _count: { select: { messages: true } } } });
  const people = await prisma.user.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.userId))] } }, select: { id: true, fullName: true, salesAgentProfile: { select: { code: true } } } });
  const byId = new Map(people.map((p) => [p.id, p]));
  return rows.map((r) => ({ id: r.id, title: r.title, updatedAt: r.updatedAt, messages: r._count.messages, agent: { name: byId.get(r.userId)?.fullName ?? "Agente", code: byId.get(r.userId)?.salesAgentProfile?.code ?? null } }));
}

async function openOne(id, userIds) {
  const conversation = await prisma.assistantConversation.findFirst({ where: { id, scope: "AGENT", ...(userIds ? { userId: { in: userIds } } : {}) }, select: { id: true, title: true, userId: true } });
  if (!conversation) throw new AppError("No encontré esa conversación.", 404);
  const messages = await prisma.assistantMessage.findMany({ where: { conversationId: conversation.id }, orderBy: { createdAt: "asc" }, take: 200, select: { id: true, role: true, content: true, toolsUsed: true, createdAt: true } });
  return { id: conversation.id, title: conversation.title, messages };
}

export async function listForVendor(req, res) {
  const vendorId = await myVendorId(req.user.id);
  res.json({ conversations: await listFor(await agentUserIdsOf(vendorId)) });
}

export async function openForVendor(req, res) {
  const vendorId = await myVendorId(req.user.id);
  res.json({ conversation: await openOne(String(req.params.id), await agentUserIdsOf(vendorId)) });
}

export async function listForAdmin(_req, res) {
  res.json({ conversations: await listFor(null) });
}

export async function openForAdmin(req, res) {
  res.json({ conversation: await openOne(String(req.params.id), null) });
}
