import { z } from "zod";
import { prisma } from "../lib/prisma.js";
import { AppError } from "../utils/AppError.js";
import { logActivity } from "../lib/activityLog.js";
import { sendAgentRequestEmail, sendAgentMembershipEmail } from "../lib/email.js";
import { ledgerBalances } from "../lib/agentLedger.js";

// Solicitudes de los agentes de ventas a las tiendas y su acuerdo de comisión. El agente pide; cada tienda decide (aprueba, rechaza,
// pausa) y fija cuánto le paga, en qué moneda y con qué método. Nada de esto toca pedidos todavía: eso llega en las fases siguientes.

const MAX_OPEN_REQUESTS = 15;

// Tiendas a las que un agente puede pedir trabajar: públicas, activas y con el programa abierto.
const OPEN_STORE_WHERE = { isBlocked: false, status: "ACTIVE", isPrivate: false, deletedAt: null, acceptsAgents: true };

const money = (n) => Number(n);

// Texto corto de las condiciones: "3 % de cada venta · Zelle".
export function termsText(m) {
  if (!m?.commissionType || m.commissionValue == null) return "";
  const value = money(m.commissionValue);
  const commission = m.commissionType === "PERCENT" ? `${value} % de cada venta` : `${value} ${m.commissionCurrency ?? ""} por cada venta`.replace(/\s+/g, " ").trim();
  return [commission, m.payoutMethod ? `pago por ${m.payoutMethod}` : ""].filter(Boolean).join(" · ");
}

function presentTerms(m) {
  return {
    type: m.commissionType,
    value: m.commissionValue != null ? money(m.commissionValue) : null,
    currency: m.commissionCurrency,
    payoutMethod: m.payoutMethod,
    payoutNote: m.payoutNote,
    text: termsText(m),
  };
}

async function myAgent(userId) {
  const agent = await prisma.salesAgent.findUnique({ where: { userId }, include: { user: { select: { fullName: true, email: true, phone: true } } } });
  if (!agent) throw new AppError("No tienes un perfil de agente de ventas.", 404);
  return agent;
}

async function myVendor(userId) {
  const vendor = await prisma.vendor.findUnique({ where: { userId }, select: { id: true, companyName: true, whatsapp: true, acceptsAgents: true } });
  if (!vendor) throw new AppError("No tienes una tienda registrada.", 404);
  return vendor;
}

// --- El agente ---------------------------------------------------------------------------------------------------------

// Tiendas que reciben agentes, con el estado de su solicitud si ya pidió trabajar con ellas.
export async function listStores(req, res) {
  const agent = await myAgent(req.user.id);
  const q = String(req.query.q ?? "").trim().slice(0, 60);
  const categoryId = String(req.query.category ?? "").trim().slice(0, 40);
  const [vendors, mine, categoryRows] = await Promise.all([
    prisma.vendor.findMany({
      where: { ...OPEN_STORE_WHERE, ...(q ? { companyName: { contains: q, mode: "insensitive" } } : {}), ...(categoryId ? { businessCategoryId: categoryId } : {}) },
      select: { id: true, slug: true, companyName: true, logoUrl: true, color: true, isRestaurant: true, menuPublic: true, description: true, businessCategory: { select: { name: true } } },
      orderBy: { companyName: "asc" },
      take: 80,
    }),
    prisma.agentMembership.findMany({ where: { agentId: agent.id }, select: { vendorId: true, status: true } }),
    prisma.vendor.findMany({ where: { ...OPEN_STORE_WHERE, businessCategoryId: { not: null } }, select: { businessCategory: { select: { id: true, name: true } } }, distinct: ["businessCategoryId"] }),
  ]);
  // Productos a la vista de cada tienda (los mismos que ve el público; los solo de mesa cuentan si el menú es público).
  const counts = vendors.length
    ? await prisma.product.groupBy({ by: ["vendorId", "availableForTableMenu"], where: { vendorId: { in: vendors.map((v) => v.id) }, isActive: true, hiddenFromStore: false, overQuota: false }, _count: { _all: true } })
    : [];
  const productCount = new Map();
  for (const c of counts) {
    const v = vendors.find((x) => x.id === c.vendorId);
    if (c.availableForTableMenu && !v?.menuPublic) continue;
    productCount.set(c.vendorId, (productCount.get(c.vendorId) ?? 0) + c._count._all);
  }
  const status = new Map(mine.map((m) => [m.vendorId, m.status]));
  res.json({
    kycSubmitted: !!agent.kycSubmittedAt,
    agentCode: agent.code,
    categories: categoryRows.map((r) => r.businessCategory).filter(Boolean).sort((a, b) => a.name.localeCompare(b.name, "es")),
    stores: vendors.map((v) => ({
      id: v.id, slug: v.slug, name: v.companyName, logoUrl: v.logoUrl, color: v.color, isRestaurant: v.isRestaurant,
      category: v.businessCategory?.name ?? null, description: v.description ? String(v.description).slice(0, 140) : null,
      productCount: productCount.get(v.id) ?? 0,
      status: status.get(v.id) ?? null,
    })),
  });
}

const requestSchema = z.object({
  vendorId: z.string().min(1).max(40),
  message: z.string().trim().max(400).optional(),
  // Aceptar que sus datos y su verificación se compartan con la tienda para revisar su solicitud.
  acceptDataSharing: z.literal(true, { errorMap: () => ({ message: "Para pedir trabajar tienes que aceptar que compartamos tus datos con la tienda." }) }),
});

export async function requestMembership(req, res) {
  const agent = await myAgent(req.user.id);
  if (!agent.kycSubmittedAt) throw new AppError("Primero termina tu verificación de identidad.", 403, { reason: "KYC_PENDING" });
  const data = requestSchema.parse(req.body);
  const vendor = await prisma.vendor.findFirst({ where: { id: data.vendorId, ...OPEN_STORE_WHERE }, select: { id: true, companyName: true } });
  if (!vendor) throw new AppError("Esa tienda no está recibiendo agentes por ahora.", 404);

  const existing = await prisma.agentMembership.findUnique({ where: { agentId_vendorId: { agentId: agent.id, vendorId: vendor.id } } });
  if (existing && existing.status !== "REJECTED") {
    throw new AppError(existing.status === "PENDING" ? "Ya le pediste a esta tienda. Espera su respuesta." : "Ya trabajas con esta tienda.", 409);
  }
  const open = await prisma.agentMembership.count({ where: { agentId: agent.id, status: "PENDING" } });
  if (open >= MAX_OPEN_REQUESTS) throw new AppError("Tienes muchas solicitudes esperando respuesta. Espera a que las tiendas respondan.", 429);

  const membership = existing
    ? await prisma.agentMembership.update({ where: { id: existing.id }, data: { status: "PENDING", message: data.message || null, reviewNote: null, reviewedAt: null, dataConsentAt: new Date() } })
    : await prisma.agentMembership.create({ data: { agentId: agent.id, vendorId: vendor.id, message: data.message || null, dataConsentAt: new Date() } });

  await prisma.vendorNotification
    .create({ data: { vendorId: vendor.id, type: "AGENT_REQUEST", title: "Un agente quiere trabajar contigo", body: `${agent.user.fullName} pidió ser agente de ventas de ${vendor.companyName}. Revisa su verificación y decide.`, refCode: membership.id } })
    .catch(() => {});
  void sendAgentRequestEmail({ vendorId: vendor.id, agentName: agent.user.fullName, agentCode: agent.code, message: data.message }).catch(() => {});
  logActivity({ actorId: req.user.id, actorRole: "SALES_AGENT", vendorId: vendor.id, action: "agent_membership_requested", description: `${agent.user.fullName} pidió ser agente de ${vendor.companyName}`, meta: { membershipId: membership.id } });
  res.status(201).json({ id: membership.id, status: membership.status });
}

// Mis tiendas: solicitudes y acuerdos. Para las aprobadas y en pausa, el WhatsApp de la tienda (para ponerse de acuerdo con el pago).
export async function listMyMemberships(req, res) {
  const agent = await myAgent(req.user.id);
  const rows = await prisma.agentMembership.findMany({
    where: { agentId: agent.id },
    orderBy: { updatedAt: "desc" },
    include: { vendor: { select: { id: true, slug: true, companyName: true, logoUrl: true, color: true, whatsapp: true } } },
  });
  res.json({
    memberships: rows.map((m) => ({
      id: m.id, status: m.status, message: m.message, reviewNote: m.reviewNote, reviewedAt: m.reviewedAt, createdAt: m.createdAt,
      store: { id: m.vendor.id, slug: m.vendor.slug, name: m.vendor.companyName, logoUrl: m.vendor.logoUrl, color: m.vendor.color },
      terms: m.status === "APPROVED" || m.status === "PAUSED" ? presentTerms(m) : null,
      permissions: { canCreateOrders: m.status === "APPROVED" && m.canCreateOrders, canManageOrders: m.status === "APPROVED" && m.canManageOrders },
      contactWhatsapp: m.status === "APPROVED" || m.status === "PAUSED" ? m.vendor.whatsapp : null,
    })),
  });
}

// El agente retira una solicitud mientras siga pendiente.
export async function cancelMembershipRequest(req, res) {
  const agent = await myAgent(req.user.id);
  const m = await prisma.agentMembership.findFirst({ where: { id: req.params.id, agentId: agent.id }, include: { vendor: { select: { id: true } } } });
  if (!m) throw new AppError("Solicitud no encontrada.", 404);
  if (m.status !== "PENDING") throw new AppError("Esa solicitud ya fue respondida.", 409);
  await prisma.agentMembership.delete({ where: { id: m.id } });
  await prisma.vendorNotification.updateMany({ where: { vendorId: m.vendor.id, type: "AGENT_REQUEST", refCode: m.id, resolvedAt: null }, data: { resolvedAt: new Date() } }).catch(() => {});
  res.json({ ok: true });
}

// --- La tienda ---------------------------------------------------------------------------------------------------------

function presentRequest(m, balances) {
  const a = m.agent;
  return {
    balances: balances ?? null,
    permissions: { canCreateOrders: m.canCreateOrders, canManageOrders: m.canManageOrders },
    id: m.id, status: m.status, message: m.message, reviewNote: m.reviewNote, reviewedAt: m.reviewedAt, createdAt: m.createdAt, dataConsentAt: m.dataConsentAt,
    terms: m.commissionType ? presentTerms(m) : null,
    agent: {
      id: a.id, code: a.code, fullName: a.user.fullName, email: a.user.email, phone: a.user.phone,
      idDocumentType: a.idDocumentType, idNumber: a.idNumber, kycSubmittedAt: a.kycSubmittedAt,
      hasFiles: { selfie: !!a.selfieUrl, idFront: !!a.idPhotoFrontUrl, idBack: !!a.idPhotoBackUrl, video: !!a.selfieVideoUrl },
    },
  };
}

export async function getVendorProgram(req, res) {
  const vendor = await myVendor(req.user.id);
  const [rows, counts] = await Promise.all([
    prisma.agentMembership.findMany({
      where: { vendorId: vendor.id },
      orderBy: [{ status: "asc" }, { updatedAt: "desc" }],
      include: { agent: { include: { user: { select: { fullName: true, email: true, phone: true } } } } },
    }),
    prisma.agentMembership.groupBy({ by: ["status"], where: { vendorId: vendor.id }, _count: true }),
  ]);
  res.json({
    acceptsAgents: vendor.acceptsAgents,
    counts: Object.fromEntries(counts.map((c) => [c.status, c._count])),
    requests: await Promise.all(rows.map(async (r) => presentRequest(r, r.status === "APPROVED" || r.status === "PAUSED" ? await ledgerBalances(r.id) : null))),
  });
}

export async function setVendorProgram(req, res) {
  const { acceptsAgents } = z.object({ acceptsAgents: z.boolean() }).parse(req.body);
  const vendor = await myVendor(req.user.id);
  await prisma.vendor.update({ where: { id: vendor.id }, data: { acceptsAgents } });
  logActivity({ actorId: req.user.id, actorRole: "VENDOR", vendorId: vendor.id, action: "agent_program_toggled", description: acceptsAgents ? "Abrió el programa de agentes de ventas" : "Cerró el programa de agentes de ventas" });
  res.json({ acceptsAgents });
}

const termsSchema = z.object({
  commissionType: z.enum(["PERCENT", "FIXED"]),
  commissionValue: z.number().positive("Escribe cuánto va a ganar.").max(1_000_000),
  commissionCurrency: z.string().trim().toUpperCase().regex(/^[A-Z]{3,5}$/, "Elige la moneda.").optional(),
  payoutMethod: z.string().trim().min(2, "Dile con qué método le pagas.").max(60),
  payoutNote: z.string().trim().max(300).optional(),
});

const resolveSchema = z.object({
  action: z.enum(["approve", "update", "reject", "pause", "resume"]),
  note: z.string().trim().max(300).optional(),
  terms: termsSchema.optional(),
  // Lo que se le permite además de compartir: crear pedidos y recibir/aprobar los que llegan con su código.
  permissions: z.object({ canCreateOrders: z.boolean(), canManageOrders: z.boolean() }).optional(),
});

const OUTCOME_BY_ACTION = { approve: "APPROVED", update: "UPDATED", reject: "REJECTED", pause: "PAUSED", resume: "RESUMED" };

export async function resolveMembership(req, res) {
  const vendor = await myVendor(req.user.id);
  const input = resolveSchema.parse(req.body);
  const m = await prisma.agentMembership.findFirst({ where: { id: req.params.id, vendorId: vendor.id }, include: { agent: { include: { user: { select: { id: true, fullName: true, email: true } } } } } });
  if (!m) throw new AppError("Solicitud no encontrada.", 404);

  const allowed = { approve: ["PENDING", "REJECTED"], update: ["APPROVED", "PAUSED"], reject: ["PENDING"], pause: ["APPROVED"], resume: ["PAUSED"] }[input.action];
  if (!allowed.includes(m.status)) throw new AppError("Esa solicitud ya cambió de estado. Recarga la pantalla.", 409);

  let data = { reviewNote: input.note || null, reviewedAt: new Date() };
  if (input.action === "approve" || input.action === "update") {
    if (!input.terms) throw new AppError("Define la comisión y cómo le vas a pagar.", 400);
    if (!m.agent.kycSubmittedAt) throw new AppError("Este agente todavía no envió su verificación de identidad.", 409);
    const t = input.terms;
    // Sin mínimo ni máximo: la tienda decide cuánto gana cada agente (un porcentaje no puede pasar de 100).
    if (t.commissionType === "PERCENT") {
      if (t.commissionValue > 100) throw new AppError("El porcentaje no puede pasar de 100.", 400);
    } else if (!t.commissionCurrency) {
      throw new AppError("Elige la moneda de la comisión fija.", 400);
    }
    data = {
      ...data,
      status: "APPROVED",
      commissionType: t.commissionType,
      commissionValue: t.commissionValue,
      commissionCurrency: t.commissionType === "FIXED" ? t.commissionCurrency : t.commissionCurrency || null,
      payoutMethod: t.payoutMethod,
      payoutNote: t.payoutNote || null,
      ...(input.permissions ? { canCreateOrders: input.permissions.canCreateOrders, canManageOrders: input.permissions.canManageOrders } : {}),
    };
    if (input.action === "update" && m.status === "PAUSED") data.status = "PAUSED";
  } else if (input.action === "reject") {
    data.status = "REJECTED";
  } else if (input.action === "pause") {
    data.status = "PAUSED";
  } else {
    data.status = "APPROVED";
  }

  const claimed = await prisma.agentMembership.updateMany({ where: { id: m.id, status: m.status }, data });
  if (!claimed.count) throw new AppError("Esa solicitud ya cambió de estado. Recarga la pantalla.", 409);
  const fresh = await prisma.agentMembership.findUnique({ where: { id: m.id }, include: { agent: { include: { user: { select: { fullName: true, email: true, phone: true } } } } } });

  await prisma.vendorNotification.updateMany({ where: { vendorId: vendor.id, type: "AGENT_REQUEST", refCode: m.id, resolvedAt: null }, data: { resolvedAt: new Date() } }).catch(() => {});
  const outcome = OUTCOME_BY_ACTION[input.action];
  void sendAgentMembershipEmail(m.agent.user, { vendorName: vendor.companyName, outcome, terms: outcome === "APPROVED" || outcome === "UPDATED" || outcome === "RESUMED" ? termsText(fresh) : "", note: input.note }).catch(() => {});
  logActivity({ actorId: req.user.id, actorRole: "VENDOR", vendorId: vendor.id, action: `agent_membership_${input.action}`, description: `${input.action === "approve" ? "Aprobó" : input.action === "reject" ? "Rechazó" : input.action === "pause" ? "Pausó" : input.action === "resume" ? "Reactivó" : "Cambió las condiciones de"} al agente ${m.agent.user.fullName}`, meta: { membershipId: m.id } });
  res.json({ request: presentRequest(fresh) });
}
