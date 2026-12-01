import { env } from "../config/env.js";
import { emailShell, ctaButton, smallNote, paragraph, esc } from "./_shared.js";
import { getBrandSettings } from "../controllers/settings.controller.js";

// Cómo vuelve una tienda a su panel: la dirección de ingreso del vendedor, con qué correo y qué hacer si olvidó la
// contraseña. Lo usan el correo de bienvenida, los recordatorios de la primera semana y los avisos de inactividad.
export const storeAccessUrl = () => `${env.frontendUrl.split(",")[0].trim().replace(/\/+$/, "")}/vendedor/ingresar`;

export function accessStepsBlock({ email, siteName }) {
  const url = storeAccessUrl();
  const steps = [
    `Abre <a href="${url}" style="color:#1a5f60;font-weight:700;text-decoration:underline;word-break:break-all;">${esc(url)}</a>. También puedes entrar desde ${esc(siteName)} tocando «Iniciar sesión» y luego «Entrar a mi tienda».`,
    `Escribe tu correo <strong>${esc(email)}</strong> y la contraseña que pusiste al crear la tienda.`,
    "¿No recuerdas la contraseña? Toca «¿Olvidaste tu contraseña?» en esa misma pantalla y te llega un código a tu correo.",
  ];
  return paragraph(`<strong style="color:#1b1c1d;">Así entras a tu tienda</strong><ol style="margin:8px 0 0;padding-left:20px;">${steps.map((s) => `<li style="margin:0 0 9px;">${s}</li>`).join("")}</ol>`);
}

// `welcome`: recién creada. Sin él es el recordatorio a quien no ha vuelto. `hasProducts` false: se le recuerda que sin
// productos sus clientes todavía no la ven.
export async function vendorAccessGuideEmail({ vendor, email, welcome = false, hasProducts = true }) {
  const { siteName } = await getBrandSettings();
  const subject = welcome ? `Tu tienda ${vendor.companyName} está creada: guarda cómo entrar` : `Así entras a tu tienda ${vendor.companyName}`;
  const intro = welcome
    ? `Tu tienda <strong>${esc(vendor.companyName)}</strong> ya está creada. Guarda este correo: aquí tienes cómo volver a ella cuando quieras.`
    : `Tu tienda <strong>${esc(vendor.companyName)}</strong> te espera. Si no encontrabas por dónde entrar, es así de fácil.`;
  const html = await emailShell({
    preview: "La dirección para entrar, tu correo y qué hacer si olvidaste la contraseña.",
    title: welcome ? "Guarda cómo entrar a tu tienda" : "Vuelve a tu tienda",
    badge: { label: welcome ? "Tienda creada" : "Recordatorio", color: "#1a5f60" },
    storeName: siteName,
    bodyMjml: `
      ${paragraph(intro)}
      ${accessStepsBlock({ email, siteName })}
      ${hasProducts ? "" : paragraph("Cuando entres, sube tu primer producto con una foto: sin productos, tus clientes todavía no ven tu tienda.")}
      ${ctaButton("Entrar a mi tienda", storeAccessUrl())}
      ${smallNote(`Esta es tu cuenta de vendedor. Si además compras en ${esc(siteName)}, la cuenta de cliente es otra distinta, aunque uses el mismo correo.`)}
    `,
  });
  return { subject, html };
}
