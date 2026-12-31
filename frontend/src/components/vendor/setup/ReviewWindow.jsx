import { useId, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Clock, Mail, MessageCircle } from "lucide-react";
import { api } from "../../../lib/api.js";
import { useDialogLayer } from "../../admin/plans/useDialogLayer.js";
import { WhatsappVerifyCard, whatsappStatusKey } from "../../WhatsappVerifyCard.jsx";

// Felicitación al terminar la configuración y el pago: qué sigue (la revisión del equipo), cuánto tarda y dónde llega el aviso. Sale
// una vez por envío; después lo recuerda el aviso de arriba del panel (ActivationBanner).
export function ReviewWindow({ vendor, email, reviewHours = 24, open, onClose }) {
  const titleId = useId();
  const ref = useRef(null);
  const [askWhatsapp, setAskWhatsapp] = useState(false);
  useDialogLayer(ref, { open, onEscape: onClose });
  const { data: whatsapp } = useQuery({
    queryKey: whatsappStatusKey("vendor"),
    queryFn: () => api.get("/whatsapp/status", { params: { target: "vendor" } }).then((r) => r.data),
    enabled: open,
  });
  const { data: availability } = useQuery({
    queryKey: ["whatsapp-availability"],
    queryFn: async () => (await api.get("/whatsapp/availability")).data,
    enabled: open,
    staleTime: 60_000,
  });
  if (!open) return null;

  return (
    <div className="fixed inset-0 z-[150] flex items-center justify-center bg-black/55 p-4">
      <div
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        className="max-h-[calc(100dvh-32px)] w-full max-w-[480px] overflow-y-auto rounded-3xl bg-surface-container-lowest p-6 shadow-2xl outline-none motion-safe:animate-modal-pop sm:p-8"
      >
        <svg viewBox="0 0 48 48" className="h-14 w-14" fill="none" aria-hidden="true">
          <circle cx="24" cy="24" r="22" className="fill-verified" />
          <path d="M14 25l7 7 14-15" stroke="white" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round" pathLength="1" strokeDasharray="1" className="motion-safe:animate-check-draw" />
        </svg>
        <h2 id={titleId} className="mt-4 font-display text-[24px] font-extrabold leading-tight tracking-tight text-on-surface">
          ¡Felicidades! Completaste toda la configuración
        </h2>
        <p className="mt-2 text-[14.5px] text-on-surface-variant">
          El equipo de soporte y cuentas ya está revisando el pago y los datos de <strong className="text-on-surface">{vendor?.companyName}</strong>.
        </p>
        <ul className="mt-5 flex flex-col gap-4 text-[14px] text-on-surface">
          <li className="flex items-start gap-3">
            <Clock className="mt-0.5 h-5 w-5 flex-shrink-0 text-tertiary-accent" aria-hidden="true" />
            <span>Suele tardar unos minutos. Como máximo, {reviewHours} horas.</span>
          </li>
          <li className="flex items-start gap-3">
            <Mail className="mt-0.5 h-5 w-5 flex-shrink-0 text-tertiary-accent" aria-hidden="true" />
            <span className="min-w-0">
              Revisa tu correo cada cierto tiempo: el aviso llega a <strong className="[overflow-wrap:anywhere]">{email}</strong>. Así empiezas a vender en cuanto tu cuenta esté activa. Mira también en Spam.
            </span>
          </li>
          {whatsapp?.noticesOn && (
            <li className="flex items-start gap-3">
              <MessageCircle className="mt-0.5 h-5 w-5 flex-shrink-0 text-tertiary-accent" aria-hidden="true" />
              <span>También te avisamos por WhatsApp al {vendor?.whatsapp}.</span>
            </li>
          )}
        </ul>
        {whatsapp && !whatsapp.noticesOn && availability?.available && (
          <div className="mt-4">
            {askWhatsapp ? (
              <WhatsappVerifyCard target="vendor" variant="step" onVerified={() => setAskWhatsapp(false)} onSkip={() => setAskWhatsapp(false)} />
            ) : (
              <button type="button" onClick={() => setAskWhatsapp(true)} className="flex min-h-11 items-center gap-3 text-left text-[14px] font-bold text-tertiary-accent">
                <MessageCircle className="h-5 w-5 flex-shrink-0" aria-hidden="true" /> Avisarme también por WhatsApp
              </button>
            )}
          </div>
        )}
        <p className="mt-5 text-[13.5px] text-on-surface-variant">Mientras tanto puedes recorrer tu panel con datos de ejemplo. Podrás publicar cuando tu cuenta esté activa.</p>
        <button type="button" data-autofocus onClick={onClose} className="mt-4 min-h-12 w-full rounded-xl bg-primary px-4 text-[14.5px] font-bold text-white hover:bg-primary/90">
          Recorrer mi panel
        </button>
      </div>
    </div>
  );
}
