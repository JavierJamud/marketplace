import { env } from "../config/env.js";
import { emailShell, ctaButton, smallNote, paragraph, esc } from "./_shared.js";
import { getBrandSettings } from "../controllers/settings.controller.js";

// Un solo recordatorio a quien confirmó su correo para vender y no llegó a crear la tienda. Al entrar con esa cuenta, la
// pantalla de ingreso del vendedor lo lleva directo a terminarla (needsStore).
export async function storeSetupReminderEmail({ user }) {
  const { siteName } = await getBrandSettings();
  const first = String(user.fullName ?? "").trim().split(/\s+/)[0];
  const subject = `Tu tienda en ${siteName} está a un paso`;
  const url = `${env.frontendUrl.split(",")[0].trim().replace(/\/+$/, "")}/vendedor/ingresar`;
  const html = await emailShell({
    preview: "Tu cuenta ya está creada: solo falta crear la tienda.",
    title: "Solo falta crear tu tienda",
    badge: { label: "Registro", color: "#1a5f60" },
    storeName: siteName,
    bodyMjml: `
      ${paragraph(`Hola${first ? ` ${esc(first)}` : ""}, confirmaste tu correo para vender en ${esc(siteName)}, pero tu tienda todavía no está creada.`)}
      ${paragraph(`Entra con este correo (<strong>${esc(user.email)}</strong>) y tu contraseña: pasas directo a poner los datos de la tienda.`)}
      ${ctaButton("Terminar mi tienda", url)}
      ${smallNote("Si no recuerdas la contraseña, puedes cambiarla desde la misma pantalla. Si tienes alguna duda, responde desde la página de contacto. No volveremos a enviarte este recordatorio.")}
    `,
  });
  return { subject, html };
}
