import { prisma } from "./prisma.js";
import { env } from "../config/env.js";
import { enqueueAgentFundNotice, isOptedOut } from "../whatsapp/outbox.js";
import { samePhone } from "../whatsapp/phone.js";
import { agentFundText } from "../whatsapp/templates.js";
import { isPayoutDay, moneyText, payoutWindow, round2, walletBalances } from "./agentWallet.js";

// Avisos por WhatsApp del fondo de comisiones de los usuarios del equipo, una vez al día (9:00 de Cuba):
//  - sábado, el día de pedir el pago: a quien tiene saldo disponible, "hoy puedes pedir tu fondo";
//  - otro día: a quien tuvo comisiones que se liberaron desde el aviso anterior, "se liberó, lo pides el sábado".
// Solo al número que la persona confirmó y mientras sea el suyo. Sin WhatsApp no se manda nada más: el saldo se ve en su panel.
const RELEASE_WINDOW_MS = 30 * 60 * 60 * 1000;
const panelUrl = () => `${env.frontendUrl.split(",")[0].trim().replace(/\/+$/, "")}/vendedor/mis-ventas`;
const label = (items) => items.map((i) => moneyText(i.amount, i.currency)).join(" + ");

// Comisiones cuyo plazo terminó desde el aviso anterior, por moneda y sin contar las del pedido anulado después.
async function releasedSince(vendorStaffId, since, now) {
  const released = await prisma.staffWalletEntry.findMany({ where: { vendorStaffId, kind: "COMMISSION", availableAt: { gt: since, lte: now } }, select: { currency: true, amount: true, orderItemId: true } });
  if (!released.length) return [];
  const itemIds = released.map((r) => r.orderItemId).filter(Boolean);
  const reversals = itemIds.length ? await prisma.staffWalletEntry.findMany({ where: { vendorStaffId, kind: "REVERSAL", orderItemId: { in: itemIds } }, select: { currency: true, amount: true } }) : [];
  const totals = new Map();
  for (const r of released) totals.set(r.currency, (totals.get(r.currency) ?? 0) + Number(r.amount));
  for (const r of reversals) if (totals.has(r.currency)) totals.set(r.currency, totals.get(r.currency) + Number(r.amount));
  return [...totals].map(([currency, amount]) => ({ currency, amount: round2(amount) })).filter((t) => t.amount > 0);
}

export async function sendFundNotices(now = new Date()) {
  const saturday = isPayoutDay(now);
  const ids = await prisma.staffWalletEntry.findMany({ where: { kind: "COMMISSION" }, distinct: ["vendorStaffId"], select: { vendorStaffId: true } });
  let sent = 0;
  for (const { vendorStaffId } of ids) {
    try {
      const staff = await prisma.vendorStaff.findUnique({ where: { id: vendorStaffId }, include: { user: { select: { isSuspended: true } }, vendor: { select: { companyName: true } } } });
      if (!staff || !staff.isActive || !staff.profileConfirmedAt || staff.user.isSuspended) continue;
      if (!(staff.phone && staff.whatsappVerifiedPhone && samePhone(staff.whatsappVerifiedPhone, staff.phone)) || (await isOptedOut(staff.phone))) continue;
      const available = (await walletBalances(vendorStaffId)).filter((b) => b.available > 0).map((b) => ({ currency: b.currency, amount: b.available }));
      if (!available.length) continue;
      let data = null;
      if (saturday) data = { kind: "SATURDAY", availableLabel: label(available), store: staff.vendor.companyName };
      else {
        const released = await releasedSince(vendorStaffId, new Date(now.getTime() - RELEASE_WINDOW_MS), now);
        if (released.length) data = { kind: "RELEASED", amounts: label(released), availableLabel: label(available), nextLabel: payoutWindow(now).nextLabel };
      }
      if (!data) continue;
      const day = now.toISOString().slice(0, 10);
      const key = await enqueueAgentFundNotice({
        phone: staff.phone, userId: staff.userId, vendorId: staff.vendorId, refCode: `FONDO-${day}`,
        render: (ref) => agentFundText({ ...data, url: panelUrl() }, ref),
      });
      if (key) sent += 1;
    } catch (err) {
      console.error("[fondo] aviso:", err?.message ?? err);
    }
  }
  return sent;
}
