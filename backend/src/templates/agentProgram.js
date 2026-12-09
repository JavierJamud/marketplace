import { env } from "../config/env.js";
import { emailShell, ctaButton, paragraph, smallNote, esc } from "./_shared.js";
import { getBrandSettings } from "../controllers/settings.controller.js";

// Correos del programa de agentes de ventas. Al agente nunca se le manda información de pedidos ni de clientes: solo el estado de
// su solicitud con cada tienda.

// A la tienda: un agente pidió trabajar con ella.
export async function agentRequestEmail({ vendorName, agentName, agentCode, message }) {
  const { siteName } = await getBrandSettings();
  const subject = `${agentName} quiere ser agente de ${vendorName}`;
  const html = await emailShell({
    preview: subject,
    title: "Nueva solicitud de agente",
    badge: { label: "Agentes de ventas", color: "#337475" },
    storeName: siteName,
    bodyMjml: `
      ${paragraph(`<strong>${esc(agentName)}</strong> (código <strong>${esc(agentCode)}</strong>) pidió trabajar como agente de ventas de <strong>${esc(vendorName)}</strong>.`)}
      ${message ? paragraph(`Te escribió: “${esc(message)}”`) : ""}
      ${paragraph("Revisa su verificación de identidad y decide: puedes aprobarla fijando su comisión, o rechazarla.")}
      ${ctaButton("Ver la solicitud", `${env.frontendUrl}/vendedor/agentes`)}
    `,
  });
  return { subject, html };
}

const OUTCOME = {
  APPROVED: { subject: (v) => `${v} aprobó tu solicitud`, title: "¡Ya eres agente de la tienda!", badge: "Aprobada" },
  REJECTED: { subject: (v) => `${v} no aprobó tu solicitud`, title: "Tu solicitud no fue aprobada", badge: "Sin aprobar" },
  PAUSED: { subject: (v) => `${v} pausó tu acceso como agente`, title: "Tu acceso quedó en pausa", badge: "En pausa" },
  RESUMED: { subject: (v) => `${v} reactivó tu acceso como agente`, title: "Tu acceso está activo otra vez", badge: "Reactivada" },
  UPDATED: { subject: (v) => `${v} cambió las condiciones de tu comisión`, title: "Cambiaron tus condiciones", badge: "Comisión" },
};

// Al agente: la tienda respondió. `terms` es el texto ya armado de la comisión y el pago (solo si aplica).
export async function agentMembershipEmail(user, { vendorName, outcome, terms, note }) {
  const { siteName } = await getBrandSettings();
  const copy = OUTCOME[outcome] ?? OUTCOME.UPDATED;
  const subject = copy.subject(vendorName);
  const html = await emailShell({
    preview: subject,
    title: copy.title,
    badge: { label: copy.badge, color: "#337475" },
    storeName: siteName,
    bodyMjml: `
      ${paragraph(`Hola <strong>${esc(user.fullName)}</strong>, <strong>${esc(vendorName)}</strong> respondió a tu solicitud como agente de ventas.`)}
      ${terms ? paragraph(`<strong>Tus condiciones:</strong> ${esc(terms)}`) : ""}
      ${note ? paragraph(`Mensaje de la tienda: ${esc(note)}`) : ""}
      ${outcome === "APPROVED" ? paragraph("Ya puedes ver sus productos en tu panel y compartirlos con tu código. Si tienes dudas sobre el pago, escríbele a la tienda desde tu panel.") : ""}
      ${ctaButton("Entrar a mi panel", `${env.frontendUrl}/agente`)}
      ${smallNote("Solo ves lo que ganas tú con cada pedido; nunca el total del pedido ni los datos del cliente.")}
    `,
  });
  return { subject, html };
}

// A la tienda: un agente pidió que le pague lo que ha ganado con ella. Solo se piden los sábados.
export async function agentPayoutRequestEmail({ vendorName, agentName, amountLabel, method, note }) {
  const { siteName } = await getBrandSettings();
  const subject = `${agentName} pide que le pagues ${amountLabel}`;
  const html = await emailShell({
    preview: subject,
    title: "Un agente pide su pago",
    badge: { label: "Agentes de ventas", color: "#337475" },
    storeName: siteName,
    bodyMjml: `
      ${paragraph(`<strong>${esc(agentName)}</strong> pidió que le pagues <strong>${esc(amountLabel)}</strong> de lo que ganó vendiendo para <strong>${esc(vendorName)}</strong>.`)}
      ${method ? paragraph(`Le pagas por: <strong>${esc(method)}</strong>.`) : ""}
      ${note ? paragraph(`Te escribió: “${esc(note)}”`) : ""}
      ${paragraph("Puedes contactarlo desde la solicitud para ponerse de acuerdo. Cuando le pagues, márcala como pagada (o recházala diciendo el motivo).")}
      ${ctaButton("Ver la solicitud", `${env.frontendUrl}/vendedor/agentes?tab=pagos`)}
    `,
  });
  return { subject, html };
}

// Al agente: la tienda pagó o rechazó su pedido de pago.
export async function agentPayoutResolvedEmail(user, { vendorName, paid, amountLabel, note }) {
  const { siteName } = await getBrandSettings();
  const subject = paid ? `${vendorName} te pagó ${amountLabel}` : `${vendorName} no aprobó tu pedido de pago`;
  const html = await emailShell({
    preview: subject,
    title: paid ? "Te pagaron tus comisiones" : "Tu pedido de pago no fue aprobado",
    badge: { label: "Comisiones", color: "#337475" },
    storeName: siteName,
    bodyMjml: `
      ${paragraph(`Hola <strong>${esc(user.fullName)}</strong>, ${paid ? `<strong>${esc(vendorName)}</strong> marcó como pagados <strong>${esc(amountLabel)}</strong>.` : `<strong>${esc(vendorName)}</strong> no aprobó tu pedido de <strong>${esc(amountLabel)}</strong>. Ese dinero sigue disponible con esa tienda.`}`)}
      ${note ? paragraph(`Mensaje de la tienda: ${esc(note)}`) : ""}
      ${ctaButton("Ver mis tiendas", `${env.frontendUrl}/agente/ganancias`)}
    `,
  });
  return { subject, html };
}
