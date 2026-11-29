import { prisma } from "../lib/prisma.js";
import { getPlanConfig, planAllows } from "../lib/planConfig.js";
import { totalsLine, withItemCurrencies } from "../lib/tableAccount.js";
import { VENDOR_NOTICE_SELECT, enqueueTableNotice, vendorNoticePhone } from "../whatsapp/outbox.js";
import { digitsOf, normalizePhone, samePhone } from "../whatsapp/phone.js";

// Bloque 171 (pedido explícito — "cuando se abre un pedido en una mesa con un QR... el mesero va a recibir en su WhatsApp cuál
// fue el pedido... cada vez que se agregue un nuevo pedido a esa mesa... le debe llegar un mensaje nuevo"): avisos de las
// cuentas de mesa por WhatsApp. El panel sigue avisando igual; esto es para el negocio que no tiene una pantalla dedicada.

// Usuarios del equipo que el plan deja trabajar: los activos más antiguos hasta el tope (misma regla que assertStaffPlan en
// middleware/requireVendorAccess.js). null = todos.
export async function staffIdsAllowedByPlan(vendorId, planType) {
  if (!(await planAllows(planType, "allowStaffUsers"))) return new Set();
  const max = (await getPlanConfig(planType))?.maxStaffUsers ?? null;
  if (max === null) return null;
  const rows = await prisma.vendorStaff.findMany({ where: { vendorId, isActive: true }, orderBy: [{ createdAt: "asc" }, { id: "asc" }], take: max, select: { id: true } });
  return new Set(rows.map((r) => r.id));
}

// Reciben: cada usuario activo con el interruptor encendido y su número confirmado (si trabaja en un punto de venta que no es
// el principal, no: las mesas son del principal) y, si la tienda lo eligió, su propio WhatsApp. `exceptUserId` = quien hizo
// el cambio, que no necesita que se lo cuenten.
export async function tableRecipients(vendor, exceptUserId = null) {
  const allowed = await staffIdsAllowedByPlan(vendor.id, vendor.planType);
  const staff = await prisma.vendorStaff.findMany({
    where: { vendorId: vendor.id, isActive: true, whatsappTables: true, whatsappVerifiedPhone: { not: null }, user: { deletedAt: null, isSuspended: false } },
    select: { id: true, userId: true, phone: true, whatsappVerifiedPhone: true, point: { select: { isMain: true } } },
  });
  const list = staff
    .filter((s) => s.userId !== exceptUserId && (!allowed || allowed.has(s.id)) && (!s.point || s.point.isMain))
    .filter((s) => samePhone(s.whatsappVerifiedPhone, s.phone))
    .map((s) => ({ userId: s.userId, phone: normalizePhone(s.phone) }));
  const storePhone = vendor.whatsappTablesToStore && vendor.userId !== exceptUserId ? vendorNoticePhone(vendor) : null;
  if (storePhone) list.push({ userId: null, phone: storePhone });
  // Un mismo número, un solo mensaje.
  return [...new Map(list.map((r) => [digitsOf(r.phone), r])).values()];
}

const VENDOR_SELECT = { ...VENDOR_NOTICE_SELECT, userId: true, planType: true, currency: true, whatsappTablesToStore: true, tableReminderMinutes: true, isBlocked: true, status: true, deletedAt: true, isRestaurant: true };

async function loadAccount(tableOrderId) {
  return prisma.tableOrder.findUnique({ where: { id: tableOrderId }, include: { table: { include: { vendor: { select: VENDOR_SELECT } } } } });
}

const usable = (vendor) => vendor.isRestaurant && !vendor.isBlocked && !vendor.deletedAt && vendor.status === "ACTIVE";

async function accountData(order) {
  const { table } = order;
  const [full] = await withItemCurrencies([order], table.vendor.currency);
  return {
    storeName: table.vendor.companyName,
    tableName: table.label || `Mesa ${table.tableNumber}`,
    orderNumber: order.orderNumber,
    customerName: order.customerName,
    items: full.items,
    total: totalsLine(full.items),
    pending: order.kitchenStatus === "RECEIVED",
    url: "/vendedor/mesas",
  };
}

// Cuenta abierta (`opened`) o consumo sumado. `addedIds` son las líneas nuevas de esta vez; `actorUserId` es el usuario del
// panel que lo hizo (null = el cliente desde su mesa).
export async function notifyTableAccount({ tableOrderId, addedIds, opened, actorUserId = null }) {
  const order = await loadAccount(tableOrderId);
  if (!order || order.cancelledAt || order.clearedAt || !usable(order.table.vendor)) return 0;
  const recipients = await tableRecipients(order.table.vendor, actorUserId);
  if (!recipients.length) return 0;
  const data = await accountData(order);
  const ids = new Set(addedIds);
  const newItems = data.items.filter((i) => ids.has(i.id));
  const actor = actorUserId ? await prisma.user.findUnique({ where: { id: actorUserId }, select: { fullName: true } }) : null;
  return enqueueTableNotice({
    vendorId: order.table.vendorId,
    recipients,
    data: { ...data, opened, newItems: newItems.length ? newItems : data.items, byName: actor?.fullName?.trim().split(/\s+/)[0] ?? null },
  });
}

// Sin esperar y sin tumbar nunca el pedido: si WhatsApp falla, el panel ya tiene el aviso.
export function announceTableAccount(args) {
  void notifyTableAccount(args).catch((err) => console.error("[whatsapp] aviso de mesa:", err?.message ?? err));
}

export async function sendTableReminder(order, minutes) {
  if (!usable(order.table.vendor)) return 0;
  const recipients = await tableRecipients(order.table.vendor);
  if (!recipients.length) return 0;
  return enqueueTableNotice({ vendorId: order.table.vendorId, recipients, data: { ...(await accountData(order)), minutes }, reminder: true });
}

export { VENDOR_SELECT as TABLE_VENDOR_SELECT };
