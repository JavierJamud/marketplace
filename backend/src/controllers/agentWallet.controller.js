import crypto from "node:crypto";
import { z } from "zod";
import { prisma } from "../lib/prisma.js";
import { AppError } from "../utils/AppError.js";
import { resolveMyVendor } from "../utils/resolveVendor.js";
import { logActivity } from "../lib/activityLog.js";
import { addEntries, assertWalletIntact, holdDaysFor, lockStaff, MAX_HOLD_DAYS, moneyText, payoutWindow, round2, tamperedEntries, walletBalances } from "../lib/agentWallet.js";
import { sendStaffPayoutRequestEmail, sendStaffPayoutResolvedEmail } from "../lib/email.js";

// Billetera del agente: lo que gana por sus ventas, en cada moneda, con su historial; y la solicitud de pago.
// Todo lo que mueve dinero pasa por aquí con la tienda de por medio: el agente solo puede PEDIR; la tienda paga o rechaza. Cada paso
// queda en el registro de actividad, cada movimiento va firmado y nada se paga si la billetera no está íntegra.

const MAX_PENDING_BATCHES = 3;

async function myStaff(req) {
  const staff = await prisma.vendorStaff.findUnique({
    where: { userId: req.user.id },
    include: { user: { select: { fullName: true, email: true } }, vendor: { select: { id: true, companyName: true } } },
  });
  if (!staff || !staff.isActive) throw new AppError("No se encontró tu perfil de usuario.", 404);
  if (!staff.profileConfirmedAt) throw new AppError("Antes de empezar, tómate una foto y confirma tus datos.", 403, { staffState: "PROFILE_PENDING" });
  return staff;
}

const presentRequest = (r) => ({ id: r.id, batchId: r.batchId, currency: r.currency, amount: Number(r.amount), status: r.status, note: r.note, createdAt: r.createdAt, resolvedAt: r.resolvedAt });
const labelOf = (items) => items.map((i) => moneyText(i.amount, i.currency)).join(" + ");

async function presentEntries(entries) {
  const ids = [...new Set(entries.map((e) => e.createdById).filter(Boolean))];
  const people = ids.length ? await prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, fullName: true } }) : [];
  const names = new Map(people.map((p) => [p.id, p.fullName]));
  return entries.map((e) => ({
    id: e.id, kind: e.kind, currency: e.currency, amount: Number(e.amount), createdAt: e.createdAt,
    orderCode: e.orderCode, productName: e.productName, quantity: e.quantity, customerName: e.customerName, note: e.note,
    registeredBy: e.createdById ? names.get(e.createdById) || "la tienda" : null,
    // Comisión dentro de su plazo de reclamo: se ve, pero todavía no se puede pedir.
    availableAt: e.kind === "COMMISSION" ? e.availableAt : null,
    processing: e.kind === "COMMISSION" && !!e.availableAt && e.availableAt > new Date(),
  }));
}

async function walletOf(vendorStaffId, { entriesTake = 100, withIntegrity = false } = {}) {
  const [balances, entries, requests] = await Promise.all([
    walletBalances(vendorStaffId),
    prisma.staffWalletEntry.findMany({ where: { vendorStaffId }, orderBy: { createdAt: "desc" }, take: entriesTake }),
    prisma.staffPayoutRequest.findMany({ where: { vendorStaffId }, orderBy: { createdAt: "desc" }, take: 40 }),
  ]);
  const own = await prisma.vendorStaff.findUnique({ where: { id: vendorStaffId }, select: { commissionPercent: true } });
  return {
    commissionPercent: own?.commissionPercent != null ? Number(own.commissionPercent) : null,
    balances,
    payoutDay: payoutWindow(),
    entries: await presentEntries(entries),
    requests: requests.map(presentRequest),
    ...(withIntegrity ? { integrity: { ok: (await tamperedEntries(vendorStaffId)).length === 0 } } : {}),
  };
}

// --- El agente ---------------------------------------------------------------------------------------------------------

export async function getMyWallet(req, res) {
  const staff = await myStaff(req);
  res.json(await walletOf(staff.id));
}

// Solo los saldos: lo que se muestra siempre en el menú del agente.
export async function getMyWalletSummary(req, res) {
  const staff = await myStaff(req);
  const [balances, pendingBatches] = await Promise.all([
    walletBalances(staff.id),
    prisma.staffPayoutRequest.count({ where: { vendorStaffId: staff.id, status: "PENDING" } }),
  ]);
  res.json({ balances, payoutDay: payoutWindow(), hasPendingRequest: pendingBatches > 0 });
}

// Pide TODO el fondo de una vez: una solicitud por cada moneda con saldo disponible, agrupadas bajo un mismo envío. La tienda las
// atiende juntas. El monto lo calcula el servidor con el saldo del libro: el agente no escribe ninguna cifra.
export async function requestPayoutAll(req, res) {
  const staff = await myStaff(req);
  // El fondo se pide solo los sábados: el resto de la semana se ve, pero no se pide.
  const window = payoutWindow();
  if (!window.open) throw new AppError(`Los pagos se piden los sábados. Podrás pedir el tuyo el ${window.nextLabel}.`, 409, { reason: "PAYOUT_CLOSED", nextLabel: window.nextLabel });
  const created = await prisma.$transaction(async (tx) => {
    await lockStaff(tx, staff.id);
    await assertWalletIntact(staff.id, { db: tx, AppErrorClass: AppError });
    const balances = (await walletBalances(staff.id, tx)).filter((b) => b.available > 0);
    if (!balances.length) throw new AppError("No tienes saldo disponible para pedir.", 409);
    const open = await tx.staffPayoutRequest.findMany({ where: { vendorStaffId: staff.id, status: "PENDING" }, distinct: ["batchId"], select: { batchId: true } });
    if (open.length >= MAX_PENDING_BATCHES) throw new AppError("Ya tienes solicitudes esperando respuesta. Espera a que la tienda las atienda.", 429);
    const batchId = crypto.randomUUID();
    const rows = [];
    for (const b of balances) rows.push(await tx.staffPayoutRequest.create({ data: { vendorStaffId: staff.id, vendorId: staff.vendorId, currency: b.currency, amount: b.available, batchId } }));
    return rows;
  });
  const label = labelOf(created.map((r) => ({ amount: Number(r.amount), currency: r.currency })));
  await prisma.vendorNotification
    .create({ data: { vendorId: staff.vendorId, type: "STAFF_PAYOUT_REQUEST", title: "Un usuario pide su pago", body: `${staff.user.fullName} pide que le pagues ${label} de sus comisiones.`, refCode: created[0].batchId } })
    .catch(() => {});
  void sendStaffPayoutRequestEmail({ vendorId: staff.vendorId, staffName: staff.user.fullName, amountLabel: label }).catch(() => {});
  logActivity({ actorId: req.user.id, actorRole: "VENDOR_STAFF", vendorId: staff.vendorId, action: "staff_payout_requested", description: `${staff.user.fullName} pidió el pago de todo su fondo: ${label}`, meta: { batchId: created[0].batchId, requests: created.map((r) => r.id) } });
  res.status(201).json({ requests: created.map(presentRequest) });
}

// Retira una solicitud mientras siga pendiente; si pertenece a un envío, se retira completo.
export async function cancelPayout(req, res) {
  const staff = await myStaff(req);
  const one = await prisma.staffPayoutRequest.findFirst({ where: { id: req.params.requestId, vendorStaffId: staff.id } });
  if (!one) throw new AppError("Solicitud no encontrada.", 404);
  const where = one.batchId ? { vendorStaffId: staff.id, batchId: one.batchId, status: "PENDING" } : { id: one.id, status: "PENDING" };
  const claimed = await prisma.staffPayoutRequest.updateMany({ where, data: { status: "CANCELLED", resolvedAt: new Date() } });
  if (!claimed.count) throw new AppError("Esa solicitud ya fue respondida.", 409);
  await prisma.vendorNotification.updateMany({ where: { vendorId: staff.vendorId, type: "STAFF_PAYOUT_REQUEST", refCode: one.batchId ?? one.id, resolvedAt: null }, data: { resolvedAt: new Date() } }).catch(() => {});
  logActivity({ actorId: req.user.id, actorRole: "VENDOR_STAFF", vendorId: staff.vendorId, action: "staff_payout_cancelled", description: `${staff.user.fullName} retiró su solicitud de pago`, meta: { batchId: one.batchId, requestId: one.id } });
  res.json({ ok: true });
}

// --- La tienda ---------------------------------------------------------------------------------------------------------

// Las solicitudes llegan agrupadas: un envío = una persona, una fecha y un monto por moneda.
export async function listPayouts(req, res) {
  const vendor = await resolveMyVendor(req.user.id);
  const rows = await prisma.staffPayoutRequest.findMany({
    where: { vendorId: vendor.id },
    orderBy: { createdAt: "desc" },
    take: 120,
    include: { vendorStaff: { select: { id: true, phone: true, user: { select: { fullName: true } } } } },
  });
  const groups = new Map();
  for (const r of rows) {
    const key = r.batchId ?? r.id;
    const g = groups.get(key) ?? { id: key, staffId: r.vendorStaff.id, staffName: r.vendorStaff.user.fullName, staffPhone: r.vendorStaff.phone, createdAt: r.createdAt, resolvedAt: r.resolvedAt, status: r.status, note: r.note, items: [] };
    g.items.push({ id: r.id, currency: r.currency, amount: Number(r.amount) });
    groups.set(key, g);
  }
  const list = [...groups.values()].slice(0, 40);
  res.json({ pending: list.filter((g) => g.status === "PENDING").length, requests: list });
}

const resolveSchema = z.object({ action: z.enum(["pay", "reject"]), note: z.string().trim().max(300).optional() });

// Paga o rechaza un envío completo (o una solicitud suelta). Pagar: un movimiento PAYOUT por moneda, firmado y a nombre de quien
// lo registró. Antes se comprueba otra vez que la billetera esté íntegra y que el saldo alcance.
export async function resolvePayout(req, res) {
  const vendor = await resolveMyVendor(req.user.id);
  const { action, note } = resolveSchema.parse(req.body);
  const one = await prisma.staffPayoutRequest.findFirst({ where: { id: req.params.requestId, vendorId: vendor.id } });
  if (!one) throw new AppError("Solicitud no encontrada.", 404);
  if (action === "reject" && !note) throw new AppError("Escribe el motivo para que la persona lo sepa.", 400);
  const staff = await prisma.vendorStaff.findUnique({ where: { id: one.vendorStaffId }, include: { user: { select: { fullName: true, email: true } } } });

  const pending = await prisma.$transaction(async (tx) => {
    await lockStaff(tx, one.vendorStaffId);
    if (action === "pay") await assertWalletIntact(one.vendorStaffId, { db: tx, AppErrorClass: AppError });
    const group = await tx.staffPayoutRequest.findMany({ where: one.batchId ? { vendorStaffId: one.vendorStaffId, batchId: one.batchId, status: "PENDING" } : { id: one.id, status: "PENDING" } });
    if (!group.length) throw new AppError("Esa solicitud ya fue respondida.", 409);
    if (action === "pay") {
      const totals = new Map((await walletBalances(one.vendorStaffId, tx)).map((b) => [b.currency, b.total]));
      for (const r of group) {
        if (Number(r.amount) > (totals.get(r.currency) ?? 0) + 0.001) throw new AppError(`El saldo en ${r.currency} ya no alcanza para este pago. Rechaza la solicitud y pídele que pida otra vez.`, 409);
      }
    }
    await tx.staffPayoutRequest.updateMany({
      where: { id: { in: group.map((r) => r.id) }, status: "PENDING" },
      data: { status: action === "pay" ? "PAID" : "REJECTED", note: note || null, resolvedById: req.user.id, resolvedAt: new Date() },
    });
    if (action === "pay") {
      await addEntries(
        group.map((r) => ({ vendorStaffId: r.vendorStaffId, vendorId: vendor.id, kind: "PAYOUT", currency: r.currency, amount: -Number(r.amount), payoutRequestId: r.id, note: note || "Pago de comisiones", createdById: req.user.id })),
        tx
      );
    }
    return group;
  });

  const label = labelOf(pending.map((r) => ({ amount: Number(r.amount), currency: r.currency })));
  await prisma.vendorNotification.updateMany({ where: { vendorId: vendor.id, type: "STAFF_PAYOUT_REQUEST", refCode: one.batchId ?? one.id, resolvedAt: null }, data: { resolvedAt: new Date() } }).catch(() => {});
  logActivity({
    actorId: req.user.id, actorRole: "VENDOR", vendorId: vendor.id, action: action === "pay" ? "staff_payout_paid" : "staff_payout_rejected",
    description: `${action === "pay" ? "Marcó como pagado" : "Rechazó"} el pago de ${label} a ${staff.user.fullName}${note ? `: ${note}` : ""}`, meta: { batchId: one.batchId, requests: pending.map((r) => r.id) },
  });
  void sendStaffPayoutResolvedEmail(staff.user, vendor.companyName, { paid: action === "pay", amountLabel: label, note }).catch(() => {});
  res.json({ ok: true });
}

export async function getStaffWallet(req, res) {
  const vendor = await resolveMyVendor(req.user.id);
  const staff = await prisma.vendorStaff.findFirst({ where: { id: req.params.id, vendorId: vendor.id }, select: { id: true, agentCode: true } });
  if (!staff) throw new AppError("Usuario no encontrado.", 404);
  res.json({ ...(await walletOf(staff.id, { entriesTake: 200, withIntegrity: true })), agentCode: staff.agentCode });
}

// Plazo para liberar comisiones: propio de la tienda o, si no lo definió, sus días de garantía (o 7).
export async function getHoldSettings(req, res) {
  const vendor = await resolveMyVendor(req.user.id);
  res.json({ custom: vendor.commissionHoldDays ?? null, warrantyDays: vendor.warrantyDefaultDays ?? null, effective: holdDaysFor(vendor), max: MAX_HOLD_DAYS });
}

const holdSchema = z.object({ days: z.number().int().min(1, "El plazo mínimo es 1 día.").max(MAX_HOLD_DAYS, `El plazo máximo es ${MAX_HOLD_DAYS} días.`).nullable() });

export async function setHoldSettings(req, res) {
  const vendor = await resolveMyVendor(req.user.id);
  const { days } = holdSchema.parse(req.body);
  const updated = await prisma.vendor.update({ where: { id: vendor.id }, data: { commissionHoldDays: days }, select: { commissionHoldDays: true, warrantyDefaultDays: true } });
  logActivity({
    actorId: req.user.id, actorRole: "VENDOR", vendorId: vendor.id, action: "commission_hold_changed",
    description: days ? `Cambió el plazo para liberar comisiones a ${days} días` : "Dejó el plazo de comisiones según los días de garantía",
    meta: { days },
  });
  res.json({ custom: updated.commissionHoldDays, warrantyDays: updated.warrantyDefaultDays, effective: holdDaysFor(updated), max: MAX_HOLD_DAYS });
}

// Fondos manuales: la tienda le suma dinero a un usuario (un bono, un pago por adelantado, una venta fuera del sistema). Quedan
// disponibles al instante, sin el plazo de reclamo de las comisiones, con su nota y a nombre de quien los registró.
const fundsSchema = z.object({
  currency: z.string().trim().min(1).max(12),
  amount: z.number().positive("El monto tiene que ser mayor que cero.").max(100_000_000, "El monto es demasiado grande."),
  note: z.string().trim().min(3, "Escribe para qué son estos fondos.").max(300),
});

export async function addFunds(req, res) {
  const vendor = await resolveMyVendor(req.user.id);
  const data = fundsSchema.parse(req.body);
  const staff = await prisma.vendorStaff.findFirst({ where: { id: req.params.id, vendorId: vendor.id }, include: { user: { select: { fullName: true } } } });
  if (!staff) throw new AppError("Usuario no encontrado.", 404);
  const amount = round2(data.amount);
  const currency = data.currency.toUpperCase();
  await prisma.$transaction(async (tx) => {
    await lockStaff(tx, staff.id);
    await assertWalletIntact(staff.id, { db: tx, AppErrorClass: AppError });
    await addEntries([{ vendorStaffId: staff.id, vendorId: vendor.id, kind: "FUNDS", currency, amount, note: data.note, createdById: req.user.id }], tx);
  });
  logActivity({ actorId: req.user.id, actorRole: "VENDOR", vendorId: vendor.id, action: "staff_wallet_funds_added", description: `Agregó ${moneyText(amount, currency)} a la billetera de ${staff.user.fullName}: ${data.note}`, meta: { staffId: staff.id } });
  res.status(201).json(await walletOf(staff.id, { entriesTake: 200, withIntegrity: true }));
}

// Cuánto tiene acumulado cada usuario del equipo (para la tienda y para la administración): comisión, en proceso, disponible y pedido.
export async function teamWallets(vendorId) {
  const staff = await prisma.vendorStaff.findMany({
    where: { vendorId, OR: [{ staffType: "SALES_AGENT" }, { walletEntries: { some: {} } }] },
    select: { id: true, agentCode: true, isActive: true, commissionPercent: true, user: { select: { fullName: true } } },
    orderBy: { createdAt: "asc" },
  });
  const rows = [];
  for (const s of staff) {
    rows.push({
      staffId: s.id, name: s.user.fullName, agentCode: s.agentCode, isActive: s.isActive,
      commissionPercent: s.commissionPercent != null ? Number(s.commissionPercent) : null,
      balances: await walletBalances(s.id),
    });
  }
  return rows;
}

export async function listTeamWallets(req, res) {
  const vendor = await resolveMyVendor(req.user.id);
  res.json({ team: await teamWallets(vendor.id) });
}

// La administración consulta lo mismo de cualquier tienda.
export async function adminListTeamWallets(req, res) {
  const vendor = await prisma.vendor.findUnique({ where: { id: req.params.id }, select: { id: true } });
  if (!vendor) throw new AppError("Tienda no encontrada.", 404);
  res.json({ team: await teamWallets(vendor.id) });
}

const adjustSchema = z.object({
  currency: z.string().trim().min(1).max(12),
  amount: z.number().refine((n) => n !== 0, "El monto no puede ser cero.").refine((n) => Math.abs(n) <= 100_000_000, "El monto es demasiado grande."),
  note: z.string().trim().min(3, "Escribe el motivo del ajuste.").max(300),
});

// Corrección de la tienda (una comisión mal calculada, un pago hecho fuera del sistema). Queda como un movimiento más, firmado,
// con su nota y a nombre de quien lo registró.
export async function adjustWallet(req, res) {
  const vendor = await resolveMyVendor(req.user.id);
  const data = adjustSchema.parse(req.body);
  const staff = await prisma.vendorStaff.findFirst({ where: { id: req.params.id, vendorId: vendor.id }, include: { user: { select: { fullName: true } } } });
  if (!staff) throw new AppError("Usuario no encontrado.", 404);
  const amount = round2(data.amount);
  await prisma.$transaction(async (tx) => {
    await lockStaff(tx, staff.id);
    await assertWalletIntact(staff.id, { db: tx, AppErrorClass: AppError });
    if (amount < 0) {
      // Se puede corregir también lo que todavía está en proceso (una comisión mal calculada); solo no se toca lo ya pedido.
      const own = (await walletBalances(staff.id, tx)).find((b) => b.currency === data.currency);
      const available = round2(Math.max(0, (own?.total ?? 0) - (own?.reserved ?? 0)));
      if (-amount > available) throw new AppError(`Solo puedes descontar hasta ${moneyText(available, data.currency)} (lo demás está reservado en solicitudes pendientes o no existe).`, 409);
    }
    await addEntries([{ vendorStaffId: staff.id, vendorId: vendor.id, kind: "ADJUSTMENT", currency: data.currency, amount, note: data.note, createdById: req.user.id }], tx);
  });
  logActivity({ actorId: req.user.id, actorRole: "VENDOR", vendorId: vendor.id, action: "staff_wallet_adjusted", description: `Ajustó la billetera de ${staff.user.fullName} en ${moneyText(amount, data.currency)}: ${data.note}`, meta: { staffId: staff.id } });
  res.status(201).json(await walletOf(staff.id, { entriesTake: 200, withIntegrity: true }));
}
