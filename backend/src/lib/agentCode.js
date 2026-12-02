import crypto from "node:crypto";
import { prisma } from "./prisma.js";

// Código de agente (AG-XXXXXX): lo da la tienda a cada usuario de su equipo y el cliente lo escribe al comprar para decir quién
// lo atendió. No da descuento. Mismo alfabeto que los códigos de WhatsApp: sin 0, O, 1 ni I, que se confunden al copiarlos.
const ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";
export const AGENT_CODE_PREFIX = "AG-";

const randomCode = () => AGENT_CODE_PREFIX + Array.from({ length: 6 }, () => ALPHABET[crypto.randomInt(ALPHABET.length)]).join("");

// Un código nuevo que no usa nadie. `db` puede ser una transacción.
export async function newAgentCode(db = prisma) {
  for (let i = 0; i < 20; i += 1) {
    const code = randomCode();
    if (!(await db.vendorStaff.findUnique({ where: { agentCode: code }, select: { id: true } }))) return code;
  }
  throw new Error("No se pudo generar un código de agente único.");
}

// Lo que escribe el cliente, en la forma guardada: "ag 7k3q9x", "AG-7K3Q9X" y "7K3Q9X" son el mismo. null si no se parece a un código.
export function normalizeAgentCode(input) {
  const raw = String(input ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");
  const body = raw.startsWith("AG") && raw.length === 8 ? raw.slice(2) : raw;
  return /^[2-9A-HJ-NP-Z]{6}$/.test(body) ? `${AGENT_CODE_PREFIX}${body}` : null;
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
