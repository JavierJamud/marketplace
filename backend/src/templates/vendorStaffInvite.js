import { env } from "../config/env.js";
import { emailShell, ctaButton, paragraph, smallNote, esc } from "./_shared.js";
import { getBrandSettings } from "../controllers/settings.controller.js";

// Bloque 183 (pedido explícito — el vendedor da de alta a un usuario de
// sistema para su negocio): aviso best-effort de que la cuenta ya existe —
// la contraseña real recién se define cuando la persona entra por primera
// vez (login con su correo detecta que hace falta crearla, ver login() en
// auth.controller.js), nunca acá.
export async function vendorStaffInviteEmail(user, vendorName, { agentCode } = {}) {
  const { siteName } = await getBrandSettings();
  const subject = `Te dieron acceso al panel de ${vendorName}`;
  const html = await emailShell({
    preview: `${vendorName} te agregó como usuario de su panel en ${siteName}`,
    title: "Te agregaron como usuario",
    badge: { label: "Acceso nuevo", color: "#337475" },
    storeName: siteName,
    bodyMjml: `
      ${paragraph(`Hola <strong>${esc(user.fullName)}</strong>, <strong>${esc(vendorName)}</strong> te agregó como usuario de su panel en ${siteName}.`)}
      ${paragraph(`Para entrar, abre la página de inicio de sesión e ingresa tu correo (<strong>${esc(user.email)}</strong>): como es tu primera vez, el sistema te va a pedir crear tu propia contraseña con un código que te mandamos a este mismo correo.`)}
      ${paragraph("Después te va a pedir tomarte una foto y revisar tus datos (nombre, correo y teléfono). Si algo está mal, puedes pedir una revisión y decir cuál es el dato correcto. Hasta que confirmes tus datos no podrás usar el panel.")}
      ${agentCode ? paragraph(`Tu código de agente es <strong>${esc(agentCode)}</strong>. Si un cliente te lo pide o lo escribe al comprar, el pedido queda a tu nombre. Lo verás siempre en tu panel.`) : ""}
      ${ctaButton("Ir a iniciar sesión", `${env.frontendUrl}/vendedor/ingresar`)}
      ${smallNote("Vas a ver solo las secciones del panel a las que te dieron acceso.")}
    `,
  });
  return { subject, html };
}

// Respuesta de la tienda a una solicitud de revisión de datos: el usuario no puede entrar al panel hasta confirmar, así que se
// le avisa por correo.
export async function vendorStaffReviewResolvedEmail(user, vendorName, { applied, note }) {
  const { siteName } = await getBrandSettings();
  const subject = applied ? `${vendorName} corrigió tus datos` : `${vendorName} revisó tus datos`;
  const html = await emailShell({
    preview: subject,
    title: applied ? "Tus datos fueron corregidos" : "Tus datos se quedaron como estaban",
    badge: { label: "Revisión de datos", color: "#337475" },
    storeName: siteName,
    bodyMjml: `
      ${paragraph(`Hola <strong>${esc(user.fullName)}</strong>, <strong>${esc(vendorName)}</strong> respondió a tu solicitud de revisión.`)}
      ${note ? paragraph(`Mensaje de la tienda: ${esc(note)}`) : ""}
      ${paragraph(applied ? "Entra de nuevo, revisa que todo esté bien y confirma tus datos para empezar a trabajar." : "Si estás de acuerdo, entra y confirma tus datos. Si no, puedes pedir otra revisión.")}
      ${ctaButton("Entrar al panel", `${env.frontendUrl}/vendedor/ingresar`)}
    `,
  });
  return { subject, html };
}

// Un usuario del equipo pidió que le paguen sus comisiones: aviso al correo de la tienda.
export async function staffPayoutRequestEmail({ vendorName, staffName, amountLabel }) {
  const { siteName } = await getBrandSettings();
  const subject = `${staffName} pide que le pagues ${amountLabel}`;
  const html = await emailShell({
    preview: subject,
    title: "Un usuario pide su pago",
    badge: { label: "Comisiones", color: "#337475" },
    storeName: siteName,
    bodyMjml: `
      ${paragraph(`<strong>${esc(staffName)}</strong> pidió que le pagues <strong>${esc(amountLabel)}</strong> de lo que ganó vendiendo para <strong>${esc(vendorName)}</strong>.`)}
      ${paragraph("Entra a Usuarios, revisa su billetera y marca la solicitud como pagada cuando le hayas entregado el dinero (o recházala diciendo el motivo).")}
      ${ctaButton("Ver la solicitud", `${env.frontendUrl}/vendedor/usuarios`)}
    `,
  });
  return { subject, html };
}

// La tienda respondió a la solicitud de pago del usuario.
export async function staffPayoutResolvedEmail(user, vendorName, { paid, amountLabel, note }) {
  const { siteName } = await getBrandSettings();
  const subject = paid ? `${vendorName} te pagó ${amountLabel}` : `${vendorName} no aprobó tu solicitud de pago`;
  const html = await emailShell({
    preview: subject,
    title: paid ? "Te pagaron tus comisiones" : "Tu solicitud de pago fue rechazada",
    badge: { label: "Comisiones", color: "#337475" },
    storeName: siteName,
    bodyMjml: `
      ${paragraph(`Hola <strong>${esc(user.fullName)}</strong>, ${paid ? `<strong>${esc(vendorName)}</strong> marcó como pagados <strong>${esc(amountLabel)}</strong>.` : `<strong>${esc(vendorName)}</strong> no aprobó tu solicitud de <strong>${esc(amountLabel)}</strong>. Ese dinero sigue disponible en tu billetera.`}`)}
      ${note ? paragraph(`Mensaje de la tienda: ${esc(note)}`) : ""}
      ${ctaButton("Ver mi billetera", `${env.frontendUrl}/vendedor/mis-ventas`)}
    `,
  });
  return { subject, html };
}

// Pedido hecho con el código de un agente. Solo se manda cuando el WhatsApp no salió o no llegó en unas horas. Sin teléfono ni
// dirección del cliente.
export async function agentOrderEmail(user, vendorName, { code, customer, items, more, total, url }) {
  const { siteName } = await getBrandSettings();
  const subject = `Pedido ${code} con tu código · ${vendorName}`;
  const list = items.map((i) => `<li>${esc(i)}</li>`).join("") + (more ? `<li>y ${more} más</li>` : "");
  const html = await emailShell({
    preview: `Un cliente compró en ${vendorName} con tu código de agente`,
    title: "Un cliente compró con tu código",
    badge: { label: "Pedido nuevo", color: "#337475" },
    storeName: siteName,
    bodyMjml: `
      ${paragraph(`Hola <strong>${esc(user.fullName)}</strong>, <strong>${esc(customer)}</strong> hizo el pedido <strong>${esc(code)}</strong> en <strong>${esc(vendorName)}</strong> con tu código de agente.`)}
      <mj-text font-size="14px" line-height="22px"><ul>${list}</ul></mj-text>
      ${paragraph(`Total: <strong>${esc(total)}</strong>`)}
      ${ctaButton("Ver mis ventas", url)}
      ${smallNote("Te escribimos por correo porque el aviso por WhatsApp no pudo llegar. Solo ves los pedidos que llevan tu código.")}
    `,
  });
  return { subject, html };
}
