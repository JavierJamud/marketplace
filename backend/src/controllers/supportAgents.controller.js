import bcrypt from "bcryptjs";
import { z } from "zod";
import { prisma } from "../lib/prisma.js";
import { AppError } from "../utils/AppError.js";
import { logActivity } from "../lib/activityLog.js";
import { finalizeUserDeletion } from "../lib/accountDeletion.js";
import { emailTakenInRealm } from "../lib/accountRealm.js";
import { sendAdminDirectEmail } from "../lib/email.js";
import { env } from "../config/env.js";

// Agentes de soporte de la plataforma (rol SUPPORT, ver lib/roles.js): solo el administrador completo los crea, los suspende y los
// elimina (supportScope.js deja esta sección fuera de soporte), y cada cambio pide el código de acción del administrador.
const SELECT = { id: true, fullName: true, email: true, phone: true, isSuspended: true, lastLoginAt: true, createdAt: true, whatsappVerifiedPhone: true };

export async function listSupportAgents(_req, res) {
  const agents = await prisma.user.findMany({ where: { role: "SUPPORT", deletedAt: null }, select: SELECT, orderBy: { createdAt: "asc" } });
  res.json({ agents: agents.map(({ whatsappVerifiedPhone, ...a }) => ({ ...a, whatsappConfirmed: !!whatsappVerifiedPhone })) });
}

const createSchema = z.object({
  fullName: z.string().trim().min(3, "Escribe el nombre completo.").max(80),
  email: z.string().trim().toLowerCase().email("Escribe un correo válido.").max(120),
  phone: z.string().trim().regex(/^\+[1-9]\d{7,14}$/, "El WhatsApp debe incluir código de país (ej. +5355512345).").optional().or(z.literal("")),
  password: z
    .string()
    .min(10, "La contraseña inicial debe tener al menos 10 caracteres.")
    .max(100)
    .regex(/[A-Za-z]/, "Debe incluir letras.")
    .regex(/\d/, "Debe incluir números."),
});

export async function createSupportAgent(req, res) {
  const data = createSchema.parse(req.body ?? {});
  if (await emailTakenInRealm(data.email, "business")) throw new AppError("Ese correo ya está en uso por otra cuenta del equipo o de una tienda.", 409);
  const agent = await prisma.user.create({
    data: { email: data.email, passwordHash: await bcrypt.hash(data.password, 10), role: "SUPPORT", fullName: data.fullName, phone: data.phone || null },
    select: SELECT,
  });
  logActivity({ actorId: req.user.id, actorRole: "ADMIN", action: "support_agent_created", description: `Creó la cuenta de soporte de ${agent.fullName} (${agent.email})` });
  // El correo le avisa que existe su cuenta; la contraseña inicial se la da el administrador por otro medio, nunca va en el correo.
  void sendAdminDirectEmail({
    to: agent.email,
    subject: "Tu cuenta de soporte",
    recipientName: agent.fullName,
    message: `Un administrador creó tu cuenta de <strong>soporte</strong>. Entra con este correo y la contraseña inicial que te dio; cámbiala desde Mi perfil al entrar.`,
    cta: { label: "Entrar al panel", url: `${env.frontendUrl}/admin/ingresar` },
  }).catch(() => {});
  res.status(201).json({ agent });
}

const updateSchema = z.object({ isSuspended: z.boolean() });

export async function updateSupportAgent(req, res) {
  const { isSuspended } = updateSchema.parse(req.body ?? {});
  const agent = await prisma.user.findFirst({ where: { id: req.params.id, role: "SUPPORT", deletedAt: null }, select: SELECT });
  if (!agent) throw new AppError("Agente de soporte no encontrado.", 404);
  const now = new Date();
  await prisma.$transaction([
    prisma.user.update({ where: { id: agent.id }, data: { isSuspended } }),
    // Suspender corta sus sesiones al momento.
    ...(isSuspended ? [prisma.session.updateMany({ where: { userId: agent.id, revokedAt: null }, data: { revokedAt: now } })] : []),
  ]);
  logActivity({ actorId: req.user.id, actorRole: "ADMIN", action: isSuspended ? "support_agent_suspended" : "support_agent_reactivated", description: `${isSuspended ? "Suspendió" : "Reactivó"} la cuenta de soporte de ${agent.fullName}` });
  res.json({ agent: { ...agent, isSuspended } });
}

export async function deleteSupportAgent(req, res) {
  const agent = await prisma.user.findFirst({ where: { id: req.params.id, role: "SUPPORT", deletedAt: null }, select: SELECT });
  if (!agent) throw new AppError("Agente de soporte no encontrado.", 404);
  await finalizeUserDeletion(agent.id, { source: "ADMIN", byId: req.user.id, reason: "Cuenta de soporte eliminada por un administrador." });
  logActivity({ actorId: req.user.id, actorRole: "ADMIN", action: "support_agent_deleted", description: `Eliminó la cuenta de soporte de ${agent.fullName}` });
  res.json({ ok: true });
}
