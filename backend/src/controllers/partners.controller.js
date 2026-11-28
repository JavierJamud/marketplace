import { emailTakenInRealm } from "../lib/accountRealm.js";
import { z } from "zod";
import { prisma } from "../lib/prisma.js";
import { AppError } from "../utils/AppError.js";
import { logActivity } from "../lib/activityLog.js";
import { generateApiKey, normalizeDomain, normalizeIp } from "../lib/partnerKeys.js";
import {
  PARTNER_SCOPES,
  PARTNER_SCOPE_IDS,
  DEFAULT_PARTNER_SCOPES,
  DEFAULT_RATE_PER_MINUTE,
  DEFAULT_DAILY_LIMIT,
  MAX_RATE_PER_MINUTE,
  MAX_DAILY_LIMIT,
} from "../lib/partnerScopes.js";
import bcrypt from "bcryptjs";
import { randomBytes } from "node:crypto";
import { invalidatePartnerKeyCache } from "../middleware/partnerAuth.js";
import { usageSummary, recentMovements, keysWithLive } from "../lib/partnerStats.js";
import { siteUrl } from "../lib/partnerDto.js";
import { paginationQuerySchema, pageArgs, pageMeta } from "../lib/pagination.js";
import { encryptSecret, decryptSecret } from "../lib/crypto.js";
import { sendPartnerNoticeEmail } from "../lib/email.js";

// Sección "Socios de la API" del panel de administrador.

const CODE_RE = /^[A-Z0-9][A-Z0-9-]{2,23}$/;

export function codeFromName(name) {
  return String(name)
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 24);
}

const partnerBody = z.object({
  name: z.string().trim().min(2).max(80),
  code: z.string().trim().toUpperCase().regex(CODE_RE, "El código admite letras, números y guion, de 3 a 24 caracteres.").optional(),
  contactEmail: z.string().trim().toLowerCase().email().max(120),
  contactName: z.string().trim().max(80).optional().nullable(),
  website: z.string().trim().max(200).optional().nullable(),
  listInMarketplace: z.boolean().optional(),
  notes: z.string().trim().max(1000).optional().nullable(),
});

const listDomains = (arr) => {
  const out = [];
  for (const d of arr) {
    const n = normalizeDomain(d);
    if (!n) throw new AppError(`El dominio "${d}" no es válido. Escríbelo sin ruta, por ejemplo mitienda.com o *.mitienda.com.`, 400);
    if (!out.includes(n)) out.push(n);
  }
  return out;
};
const listIps = (arr) => {
  const out = [];
  for (const i of arr) {
    const n = normalizeIp(i);
    if (!n) throw new AppError(`La dirección IP "${i}" no es válida.`, 400);
    if (!out.includes(n)) out.push(n);
  }
  return out;
};

const keyFields = {
  name: z.string().trim().min(2).max(60),
  scopes: z.array(z.enum(PARTNER_SCOPE_IDS)).min(1, "Elige al menos un permiso."),
  rateLimitPerMinute: z.coerce.number().int().min(1).max(MAX_RATE_PER_MINUTE),
  dailyLimit: z.coerce.number().int().min(1).max(MAX_DAILY_LIMIT),
  allowedDomains: z.array(z.string().max(253)).max(20),
  allowedIps: z.array(z.string().max(45)).max(20),
  expiresAt: z.coerce.date().nullable(),
};
const createKeyBody = z.object({
  name: keyFields.name,
  scopes: keyFields.scopes.default(DEFAULT_PARTNER_SCOPES),
  rateLimitPerMinute: keyFields.rateLimitPerMinute.default(DEFAULT_RATE_PER_MINUTE),
  dailyLimit: keyFields.dailyLimit.default(DEFAULT_DAILY_LIMIT),
  allowedDomains: keyFields.allowedDomains.default([]),
  allowedIps: keyFields.allowedIps.default([]),
  expiresAt: keyFields.expiresAt.optional(),
});
const updateKeyBody = z.object({
  name: keyFields.name.optional(),
  scopes: keyFields.scopes.optional(),
  rateLimitPerMinute: keyFields.rateLimitPerMinute.optional(),
  dailyLimit: keyFields.dailyLimit.optional(),
  allowedDomains: keyFields.allowedDomains.optional(),
  allowedIps: keyFields.allowedIps.optional(),
  expiresAt: keyFields.expiresAt.optional(),
});

function assertKeyRestrictions(domains, ips) {
  if (domains.length === 0 && ips.length === 0) throw new AppError("La credencial necesita al menos un dominio o una dirección IP autorizada.", 400);
}

// Crea la credencial de un socio. Se guarda su huella (para autenticar) y la credencial cifrada (para que el socio y el
// admin puedan volver a verla). La credencial completa solo existe en claro en la respuesta y en el correo al socio.
export async function issueKey(partnerId, { name, scopes, rateLimitPerMinute, dailyLimit, allowedDomains, allowedIps, expiresAt }, db = prisma) {
  assertKeyRestrictions(allowedDomains, allowedIps);
  const gen = generateApiKey();
  const key = await db.partnerApiKey.create({
    data: {
      partnerId,
      name,
      prefix: gen.prefix,
      keyHash: gen.hash,
      keyEnc: JSON.stringify(encryptSecret(gen.raw)),
      scopes,
      rateLimitPerMinute,
      dailyLimit,
      allowedDomains,
      allowedIps,
      expiresAt: expiresAt ?? null,
    },
  });
  return { key, raw: gen.raw };
}

// La credencial completa de una llave, o null si es una de las creadas antes de poder verse.
export function revealKeyValue(key) {
  if (!key?.keyEnc) return null;
  try {
    return decryptSecret(JSON.parse(key.keyEnc));
  } catch {
    return null;
  }
}

// Correo al socio con su credencial (aprobación, creación o regeneración). Best-effort: nunca revierte el cambio.
export async function emailPartnerKey(partner, raw, key, reason) {
  const firstName = (partner.contactName || partner.name || "").split(" ")[0] || "socio";
  const kind = reason === "approved" ? "approved" : "key";
  return sendPartnerNoticeEmail(kind, partner.contactEmail, {
    firstName,
    companyName: partner.name,
    apiKey: raw,
    partnerCode: partner.code,
    domains: key.allowedDomains,
    ips: key.allowedIps,
    reason,
  }).catch(() => ({ ok: false }));
}

async function getPartnerOr404(id) {
  const partner = await prisma.partner.findUnique({ where: { id } });
  if (!partner) throw new AppError("Socio no encontrado.", 404);
  return partner;
}

export function listScopes(_req, res) {
  res.json({ scopes: PARTNER_SCOPES, defaults: { rateLimitPerMinute: DEFAULT_RATE_PER_MINUTE, dailyLimit: DEFAULT_DAILY_LIMIT } });
}

export async function listPartners(req, res) {
  const p = paginationQuerySchema.parse(req.query);
  const q = typeof req.query.q === "string" ? req.query.q.trim() : "";
  const where = q
    ? { OR: [{ name: { contains: q, mode: "insensitive" } }, { code: { contains: q, mode: "insensitive" } }, { contactEmail: { contains: q, mode: "insensitive" } }] }
    : {};
  const startToday = new Date();
  startToday.setUTCHours(0, 0, 0, 0);
  const [total, rows] = await Promise.all([
    prisma.partner.count({ where }),
    prisma.partner.findMany({
      where,
      orderBy: { createdAt: "desc" },
      ...pageArgs(p),
      include: { _count: { select: { vendors: true, keys: { where: { status: "ACTIVE" } } } } },
    }),
  ]);
  const ids = rows.map((r) => r.id);
  const today = ids.length
    ? await prisma.partnerApiUsageHour.groupBy({ by: ["partnerId"], where: { partnerId: { in: ids }, hour: { gte: startToday } }, _sum: { requests: true } })
    : [];
  const todayBy = new Map(today.map((t) => [t.partnerId, t._sum.requests ?? 0]));
  res.json({
    partners: rows.map(({ _count, ...r }) => ({ ...r, stores: _count.vendors, activeKeys: _count.keys, requestsToday: todayBy.get(r.id) ?? 0, signupUrl: `${siteUrl()}/vender?socio=${r.code}` })),
    ...pageMeta(p, total),
  });
}

export async function createPartner(req, res) {
  const data = partnerBody.parse(req.body);
  const code = data.code ?? codeFromName(data.name);
  if (!CODE_RE.test(code)) throw new AppError("No se pudo generar un código válido; escríbelo a mano (3 a 24 letras, números o guion).", 400);
  if (await prisma.partner.findUnique({ where: { code } })) throw new AppError(`El código ${code} ya está en uso.`, 409);
  const partner = await prisma.partner.create({
    data: { name: data.name, code, contactEmail: data.contactEmail, contactName: data.contactName || null, website: data.website || null, listInMarketplace: data.listInMarketplace ?? true, notes: data.notes || null },
  });
  logActivity({ actorId: req.user.id, actorRole: "ADMIN", action: "partner_created", description: `Creó el socio de la API "${partner.name}" (${partner.code})`, meta: { partnerId: partner.id } });
  res.status(201).json({ partner: { ...partner, signupUrl: `${siteUrl()}/vender?socio=${partner.code}` } });
}

// Bloque 299: el admin le da (o reinicia) al socio el acceso a su panel /socio. Se crea un usuario con rol
// PARTNER con el correo de contacto del socio; la clave temporal se muestra UNA sola vez.
const portalBody = z.object({ email: z.string().trim().toLowerCase().email().max(120).optional() });
export async function grantPortalAccess(req, res) {
  const partner = await getPartnerOr404(req.params.id);
  const { email } = portalBody.parse(req.body ?? {});
  const password = `Socio-${randomBytes(5).toString("hex")}`;
  const passwordHash = await bcrypt.hash(password, 10);
  let user;
  if (partner.userId) {
    // El socio es una cuenta de negocio: el correo solo choca con otras cuentas de negocio (lib/accountRealm.js).
    if (email && (await emailTakenInRealm(email, "business", partner.userId))) throw new AppError(`Ya existe una cuenta con el correo ${email}.`, 409);
    user = await prisma.user.update({ where: { id: partner.userId }, data: { passwordHash, mustSetPassword: false, ...(email ? { email } : {}) } });
    await prisma.session.deleteMany({ where: { userId: user.id } });
  } else {
    const loginEmail = email ?? partner.contactEmail;
    if (await emailTakenInRealm(loginEmail, "business")) throw new AppError(`Ya existe una cuenta con el correo ${loginEmail}. Usa otro correo para el panel del socio.`, 409);
    user = await prisma.user.create({ data: { email: loginEmail, passwordHash, role: "PARTNER", fullName: partner.contactName || partner.name, mustSetPassword: false } });
    await prisma.partner.update({ where: { id: partner.id }, data: { userId: user.id } });
  }
  logActivity({ actorId: req.user.id, actorRole: "ADMIN", action: "partner_portal_access", description: `Dio acceso al panel al socio "${partner.name}"`, meta: { partnerId: partner.id } });
  // Única vez que se muestra la clave temporal.
  res.status(201).json({ access: { email: user.email, temporaryPassword: password, loginUrl: `${siteUrl()}/socio/ingresar` } });
}

export async function getPartner(req, res) {
  const partner = await getPartnerOr404(req.params.id);
  const [keys, usage, stores] = await Promise.all([
    keysWithLive(partner.id),
    usageSummary(partner.id, 30),
    prisma.vendor.count({ where: { partnerId: partner.id } }),
  ]);
  const portalUser = partner.userId ? await prisma.user.findUnique({ where: { id: partner.userId }, select: { email: true, lastLoginAt: true } }) : null;
  res.json({ partner: { ...partner, signupUrl: `${siteUrl()}/vender?socio=${partner.code}`, stores, portal: portalUser ? { email: portalUser.email, lastLoginAt: portalUser.lastLoginAt } : null }, keys, usage });
}

export async function updatePartner(req, res) {
  const partner = await getPartnerOr404(req.params.id);
  const data = partnerBody.partial().extend({ status: z.enum(["ACTIVE", "SUSPENDED"]).optional() }).parse(req.body);
  if (data.code && data.code !== partner.code) {
    // Cambiar el código rompería los enlaces de socio ya repartidos.
    throw new AppError("El código del socio no se puede cambiar: ya está en sus enlaces.", 400);
  }
  const { code: _ignore, ...rest } = data;
  const updated = await prisma.partner.update({ where: { id: partner.id }, data: rest });
  invalidatePartnerKeyCache();
  logActivity({
    actorId: req.user.id,
    actorRole: "ADMIN",
    action: data.status && data.status !== partner.status ? (data.status === "SUSPENDED" ? "partner_suspended" : "partner_reactivated") : "partner_updated",
    description: `Actualizó el socio "${updated.name}" (${updated.code})`,
    meta: { partnerId: partner.id },
  });
  res.json({ partner: updated });
}

export async function createKey(req, res) {
  const partner = await getPartnerOr404(req.params.id);
  const data = createKeyBody.parse(req.body);
  const allowedDomains = listDomains(data.allowedDomains);
  const allowedIps = listIps(data.allowedIps);
  // Un socio tiene una sola credencial: para cambiarla se regenera.
  const active = await prisma.partnerApiKey.count({ where: { partnerId: partner.id, status: "ACTIVE" } });
  if (active > 0) throw new AppError("Este socio ya tiene su credencial activa. Para cambiarla, regénerala.", 409);
  const { key, raw } = await issueKey(partner.id, { ...data, allowedDomains, allowedIps });
  logActivity({ actorId: req.user.id, actorRole: "ADMIN", action: "partner_key_created", description: `Creó la credencial "${key.name}" para el socio "${partner.name}"`, meta: { partnerId: partner.id, keyId: key.id } });
  const emailed = await emailPartnerKey(partner, raw, key, "created");
  const { keyHash, keyEnc, ...safe } = key;
  res.status(201).json({ key: safe, secret: raw, emailed: !!emailed?.ok });
}

// Regenerar: la credencial vieja se revoca y se crea otra con la misma configuración (permisos, límites, dominios, IP).
// Solo el administrador puede hacerlo. El socio recibe la nueva por correo.
export async function regenerateKey(req, res) {
  const partner = await getPartnerOr404(req.params.id);
  const old = await prisma.partnerApiKey.findFirst({ where: { id: req.params.keyId, partnerId: partner.id } });
  if (!old) throw new AppError("Credencial no encontrada.", 404);
  if (old.status !== "ACTIVE") throw new AppError("Esa credencial ya fue reemplazada o revocada.", 409);
  const { key, raw } = await prisma.$transaction(async (tx) => {
    await tx.partnerApiKey.updateMany({ where: { partnerId: partner.id, status: "ACTIVE" }, data: { status: "REVOKED", revokedAt: new Date() } });
    const issued = await issueKey(partner.id, { name: old.name, scopes: old.scopes, rateLimitPerMinute: old.rateLimitPerMinute, dailyLimit: old.dailyLimit, allowedDomains: old.allowedDomains, allowedIps: old.allowedIps, expiresAt: old.expiresAt }, tx);
    return { key: issued.key, raw: issued.raw };
  });
  invalidatePartnerKeyCache();
  logActivity({ actorId: req.user.id, actorRole: "ADMIN", action: "partner_key_regenerated", description: `Regeneró la credencial del socio "${partner.name}"`, meta: { partnerId: partner.id, oldKeyId: old.id, keyId: key.id } });
  const emailed = await emailPartnerKey(partner, raw, key, "regenerated");
  const { keyHash, keyEnc, ...safe } = key;
  res.status(201).json({ key: safe, secret: raw, emailed: !!emailed?.ok });
}

// Ver la credencial vigente de un socio (solo administrador).
export async function revealPartnerKey(req, res) {
  const partner = await getPartnerOr404(req.params.id);
  const key = await prisma.partnerApiKey.findFirst({ where: { partnerId: partner.id, status: "ACTIVE" }, orderBy: { createdAt: "desc" } });
  if (!key) return res.json({ apiKey: null, reason: "none" });
  const apiKey = revealKeyValue(key);
  res.json({ keyId: key.id, apiKey, reason: apiKey ? null : "legacy" });
}

export async function updateKey(req, res) {
  const key = await prisma.partnerApiKey.findFirst({ where: { id: req.params.keyId, partnerId: req.params.id } });
  if (!key) throw new AppError("Llave no encontrada.", 404);
  if (key.status === "REVOKED") throw new AppError("Una llave revocada no se puede modificar.", 400);
  const data = updateKeyBody.parse(req.body);
  const allowedDomains = data.allowedDomains ? listDomains(data.allowedDomains) : key.allowedDomains;
  const allowedIps = data.allowedIps ? listIps(data.allowedIps) : key.allowedIps;
  assertKeyRestrictions(allowedDomains, allowedIps);
  const updated = await prisma.partnerApiKey.update({
    where: { id: key.id },
    data: {
      name: data.name,
      scopes: data.scopes,
      rateLimitPerMinute: data.rateLimitPerMinute,
      dailyLimit: data.dailyLimit,
      allowedDomains,
      allowedIps,
      expiresAt: data.expiresAt === undefined ? undefined : data.expiresAt,
    },
  });
  invalidatePartnerKeyCache();
  logActivity({ actorId: req.user.id, actorRole: "ADMIN", action: "partner_key_updated", description: `Cambió la llave "${updated.name}"`, meta: { partnerId: key.partnerId, keyId: key.id } });
  const { keyHash, keyEnc, ...safe } = updated;
  res.json({ key: safe });
}

export async function revokeKey(req, res) {
  const key = await prisma.partnerApiKey.findFirst({ where: { id: req.params.keyId, partnerId: req.params.id } });
  if (!key) throw new AppError("Llave no encontrada.", 404);
  if (key.status === "REVOKED") return res.json({ ok: true });
  await prisma.partnerApiKey.update({ where: { id: key.id }, data: { status: "REVOKED", revokedAt: new Date() } });
  invalidatePartnerKeyCache();
  logActivity({ actorId: req.user.id, actorRole: "ADMIN", action: "partner_key_revoked", description: `Revocó la llave "${key.name}"`, meta: { partnerId: key.partnerId, keyId: key.id } });
  res.json({ ok: true });
}

export async function getPartnerUsage(req, res) {
  const partner = await getPartnerOr404(req.params.id);
  const days = z.coerce.number().int().min(1).max(90).default(30).parse(req.query.days);
  res.json({ usage: await usageSummary(partner.id, days) });
}

export async function getPartnerMovements(req, res) {
  const partner = await getPartnerOr404(req.params.id);
  const p = paginationQuerySchema.parse(req.query);
  const keyId = typeof req.query.keyId === "string" ? req.query.keyId : undefined;
  const status = req.query.status ? z.coerce.number().int().parse(req.query.status) : undefined;
  const { total, rows } = await recentMovements(partner.id, { ...p, keyId, status });
  res.json({ movements: rows, ...pageMeta(p, total) });
}
