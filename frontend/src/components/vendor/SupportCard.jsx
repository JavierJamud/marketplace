import { MessageCircle } from "lucide-react";

// Tarjeta de soporte directo al final del menú lateral del panel de la tienda. Sin plan gratis ya no hay que invitar a suscribirse
// desde ahí (la suscripción es obligatoria), así que ese lugar queda para ayudar: un toque abre el WhatsApp de soporte con el
// nombre de la tienda ya escrito, o la página de contacto si el admin no puso un número.
export function SupportCard({ supportWhatsapp, siteName, storeName }) {
  const digits = supportWhatsapp ? supportWhatsapp.replace(/\D/g, "") : "";
  const text = encodeURIComponent(`Hola, soy de la tienda ${storeName || ""} en ${siteName || "Baznova"} y necesito ayuda.`);
  const href = digits ? `https://wa.me/${digits}?text=${text}` : "/contacto";
  return (
    <div className="flex flex-shrink-0 flex-col gap-2 rounded-xl border border-white/15 bg-white/10 p-3">
      <div className="flex items-center gap-2">
        <span className="flex h-7 w-7 flex-shrink-0 items-center justify-center rounded-full bg-white text-primary">
          <MessageCircle className="h-3.5 w-3.5" aria-hidden="true" />
        </span>
        <span className="text-[13px] font-bold text-white">¿Tienes dudas?</span>
      </div>
      <p className="text-[11px] leading-[14px] text-white/70">Escríbele al equipo de {siteName || "Baznova"}: te ayudamos con tu tienda.</p>
      <a
        href={href}
        target={digits ? "_blank" : undefined}
        rel={digits ? "noreferrer" : undefined}
        className="flex min-h-11 items-center justify-center rounded-lg bg-secondary-container px-3 text-[12px] font-bold text-primary transition hover:brightness-95 active:scale-[0.98]"
      >
        Contáctanos
      </a>
    </div>
  );
}
