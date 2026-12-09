import crypto from "node:crypto";
import { prisma } from "./prisma.js";

// Código de agente (AG-XXXXXX): lo da la tienda a cada usuario de su equipo y el cliente lo escribe al comprar para decir quién
// lo atendió. No da descuento. Mismo alfabeto que los códigos de WhatsApp: sin 0, O, 1 ni I, que se confunden al copiarlos.
const ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";
export const AGENT_CODE_PREFIX = "AG-";

const randomCode = () => AGENT_CODE_PREFIX + Array.from({ length: 6 }, () => ALPHABET[crypto.randomInt(ALPHABET.length)]).join("");

// ¿Algún agente (de una tienda o con cuenta propia) usa ya este código? `db` puede ser una transacción.
async function codeInUse(db, code) {
  const [staff, own] = await Promise.all([
    db.vendorStaff.findUnique({ where: { agentCode: code }, select: { id: true } }),
    db.salesAgent.findUnique({ where: { code }, select: { id: true } }),
  ]);
  return !!(staff || own);
}

// Un código nuevo que no usa nadie. `db` puede ser una transacción.
export async function newAgentCode(db = prisma) {
  for (let i = 0; i < 20; i += 1) {
    const code = randomCode();
    if (!(await codeInUse(db, code))) return code;
  }
  throw new Error("No se pudo generar un código de agente único.");
}

// Código del agente de ventas con cuenta propia: el mismo formato y único entre los dos tipos de agente.
export const newSalesAgentCode = newAgentCode;

// Lo que escribe el cliente, en la forma guardada: "ag 7k3q9x", "AG-7K3Q9X" y "7K3Q9X" son el mismo. null si no se parece a un código.
export function normalizeAgentCode(input) {
  const raw = String(input ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");
  const body = raw.startsWith("AG") && raw.length === 8 ? raw.slice(2) : raw;
  return /^[2-9A-HJ-NP-Z]{6}$/.test(body) ? `${AGENT_CODE_PREFIX}${body}` : null;
}

// El agente de ventas con cuenta propia (un solo código para todas las tiendas) que esa tienda aprobó, o null. Su cuenta tiene que
// seguir sin suspender y con la verificación enviada, y el acuerdo con la tienda aprobado (en pausa o rechazado no vale).
// Devuelve la regla de comisión del acuerdo tal como se congela en el pedido.
export async function findSalesAgentByCode(vendorId, input) {
  const code = normalizeAgentCode(input);
  if (!code) return null;
  const m = await prisma.agentMembership.findFirst({
    where: { vendorId, status: "APPROVED", agent: { code, kycSubmittedAt: { not: null }, user: { isSuspended: false, deletedAt: null } } },
    select: { id: true, commissionType: true, commissionValue: true, commissionCurrency: true, agent: { select: { id: true, code: true, userId: true, user: { select: { fullName: true } } } } },
  });
  if (!m || !m.commissionType || m.commissionValue == null) return null;
  return {
    membershipId: m.id, agentId: m.agent.id, code: m.agent.code, userId: m.agent.userId, name: m.agent.user.fullName,
    rule: { type: m.commissionType, value: Number(m.commissionValue), currency: m.commissionCurrency ?? null },
  };
}

// El agente de ese código en esa tienda, o null. Tiene que seguir activo, con sus datos confirmados y su cuenta sin suspender.
export async function findAgentByCode(vendorId, input) {
  const code = normalizeAgentCode(input);
  if (!code) return null;
  const staff = await prisma.vendorStaff.findFirst({
    where: { vendorId, agentCode: code, isActive: true, profileConfirmedAt: { not: null }, user: { isSuspended: false } },
    select: { id: true, agentCode: true, userId: true, user: { select: { fullName: true } } },
  });
  return staff ? { id: staff.id, code: staff.agentCode, userId: staff.userId, name: staff.user.fullName } : null;
}
