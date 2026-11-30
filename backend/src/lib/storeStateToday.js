// Cómo está HOY una tienda (plan y requisitos de la verificación), para el análisis con IA del admin. Antes la IA solo veía el
// historial y presentaba un registro viejo ("le faltan 8 requisitos") como situación actual, aunque ya los hubiera completado.
import { prisma } from "./prisma.js";
import { getDefaultPlanKey, isPremiumActive, planDisplayName } from "./planConfig.js";

// Pasos del historial que describen una situación que pudo cambiar: no se le pasan a la IA (el estado de hoy ya lo dice).
export const OUTDATED_ACTIONS = new Set(["plan_pending_completion", "plan_paused_incomplete"]);

const day = (d) => new Date(d).toISOString().slice(0, 10);

export async function storeStateToday(vendorId, planName) {
  const { getTrialChecklist } = await import("../services/trialEligibility.service.js");
  const [vendor, checklist] = await Promise.all([
    prisma.vendor.findUnique({ where: { id: vendorId }, select: { planType: true, verificationStatus: true, pendingActivation: true, trialEndsAt: true, nextPaymentDueDate: true, createdAt: true } }),
    getTrialChecklist(vendorId),
  ]);
  const verified = vendor.verificationStatus === "VERIFIED";
  const pending = vendor.pendingActivation?.planType;
  let plan = `Plan ${planName}.`;
  if (pending) plan = `El plan ${await planDisplayName(pending)} está asignado y se activa cuando complete la verificación.`;
  else if (vendor.trialEndsAt && vendor.trialEndsAt > new Date()) plan = `En prueba gratis del plan ${planName} hasta el ${day(vendor.trialEndsAt)}.`;
  else if (vendor.planType !== (await getDefaultPlanKey()) && isPremiumActive(vendor)) {
    plan = `Plan ${planName} activo${vendor.nextPaymentDueDate ? `, próximo pago el ${day(vendor.nextPaymentDueDate)}` : ""}.`;
  }
  return {
    plan,
    verified,
    total: checklist.length,
    // Una tienda ya verificada no tiene nada pendiente para su insignia.
    missing: verified ? [] : checklist.filter((c) => !c.done).map((c) => c.label),
    daysSinceSignup: Math.floor((Date.now() - vendor.createdAt.getTime()) / 86400000),
  };
}

// Frases que hablan de requisitos o de una activación pendiente.
const PENDING_TALK = /requisitos?[^.]*?(pendient|incomplet|falt|sin completar)|(pendient|incomplet|falt)[^.]{0,60}?(requisito|verificaci)|verificaci[^.]{0,40}?(pendient|incomplet)|pendiente de (su )?activaci|finalizaci[^ ]* del alta|completar (el|su) alta/i;

// Red de seguridad sobre lo que escribe la IA (y sobre análisis guardados antes): quita lo que contradice el estado de hoy.
export function dropOutdatedClaims(insight, state, fallback) {
  if (!insight) return insight;
  const left = state.missing.length;
  const contradicts = (sentence) => {
    const counts = [...sentence.matchAll(/(\d+)\s+requisitos/gi)].map((m) => Number(m[1]));
    if (left === 0) return PENDING_TALK.test(sentence) || counts.some((n) => n !== state.total);
    return counts.some((n) => n !== left && n !== state.total);
  };
  const clean = (text) => String(text ?? "").split(/(?<=[.!?])\s+/).filter((s) => !contradicts(s)).join(" ").trim();
  const items = (list, keep = () => true) => (list ?? []).filter(keep).map((x) => ({ ...x, motivo: clean(x.motivo) })).filter((x) => x.motivo);
  return {
    ...insight,
    resumen: clean(insight.resumen) || fallback,
    capacitar: items(insight.capacitar, (c) => left > 0 || c.section !== "completar"),
    ofrecer: items(insight.ofrecer),
  };
}
