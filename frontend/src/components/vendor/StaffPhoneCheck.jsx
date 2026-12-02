import { useEffect, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { CheckCircle2, MessageCircle } from "lucide-react";
import { api, getErrorMessage } from "../../lib/api.js";
import { Button } from "../ui/Button.jsx";
import { WhatsappSendCode } from "../WhatsappSendCode.jsx";

const digits = (s) => String(s ?? "").replace(/\D/g, "");
export const hasWhatsappNumber = (phone) => digits(phone).length >= 8;

// Comprobación del WhatsApp de una persona ANTES de crearle el usuario. La persona envía el código desde su teléfono (QR o
// enlace) y así sabemos que el número existe, tiene WhatsApp y es suyo. `value` = { id, phone } cuando ya quedó verificado.
// Si la plataforma no puede enviar códigos ahora, se avisa y el usuario se puede crear con el número sin confirmar.
export function StaffPhoneCheck({ phone, value, onChange, onAvailability }) {
  const { data: availability } = useQuery({
    queryKey: ["whatsapp-availability"],
    queryFn: async () => (await api.get("/whatsapp/availability")).data,
    staleTime: 60 * 1000,
  });
  const available = availability?.available;
  useEffect(() => {
    if (availability) onAvailability?.(Boolean(availability.available));
  }, [availability, onAvailability]);

  const [step, setStep] = useState(null);
  const [error, setError] = useState("");
  const clean = phone.trim();

  // Si cambian el número después de verificarlo (o de pedir el código), lo anterior ya no vale.
  useEffect(() => {
    if (value && digits(value.phone) !== digits(clean)) onChange(null);
    if (step && digits(step.phone) !== digits(clean)) setStep(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clean]);

  const start = useMutation({
    mutationFn: () => api.post("/whatsapp/verify/start", { target: "staff-invite", phone: clean }).then((r) => r.data),
    onMutate: () => setError(""),
    onSuccess: (data) => setStep({ ...data, expiresAt: Date.now() + data.expiresInSec * 1000 }),
    onError: async (err) => setError(await getErrorMessage(err, "No pudimos preparar la verificación. Prueba de nuevo.")),
  });

  if (!hasWhatsappNumber(clean)) return null;

  if (value) {
    return (
      <p className="flex items-start gap-2 rounded-xl bg-verified/10 px-3 py-2.5 text-[13px] text-on-surface">
        <CheckCircle2 className="mt-0.5 h-4 w-4 flex-shrink-0 text-verified-dark" aria-hidden="true" />
        <span>WhatsApp verificado: la persona confirmó que el <span className="whitespace-nowrap font-semibold">{value.phone}</span> es suyo.</span>
      </p>
    );
  }

  if (availability && !available) {
    return (
      <p className="rounded-xl bg-[#fff1d6] px-3 py-2.5 text-[12.5px] text-[#4a3000]">
        Ahora mismo no se pueden verificar números de WhatsApp. Puedes crear el usuario igual: el número quedará sin confirmar y no recibirá avisos por WhatsApp hasta que lo verifique.
      </p>
    );
  }

  if (step && digits(step.phone) === digits(clean)) {
    return (
      <div className="rounded-xl border border-surface-container-high p-3.5">
        <WhatsappSendCode
          who={{ target: "staff-invite", phone: clean }}
          step={step}
          otherPerson="esa persona"
          onVerified={() => {
            onChange({ id: step.id, phone: step.phone });
            setStep(null);
          }}
          onRetry={() => start.mutate()}
          retrying={start.isPending}
          onDiscard={() => setStep(null)}
          onCancel={() => setStep(null)}
          cancelLabel="Cancelar"
        />
      </div>
    );
  }

  return (
    <div className="rounded-xl border border-surface-container-high bg-surface-container/40 p-3.5">
      <p className="mb-2 flex items-center gap-1.5 text-[13px] font-bold text-on-surface">
        <MessageCircle className="h-4 w-4 text-tertiary-accent" aria-hidden="true" /> Verifica su WhatsApp
      </p>
      <p className="mb-3 text-[12.5px] leading-5 text-on-surface-variant">
        Para crear el usuario hay que comprobar que el <span className="whitespace-nowrap font-semibold">{clean}</span> tiene WhatsApp: la persona envía un código desde su teléfono.
      </p>
      {error && <p role="alert" className="mb-2 text-[13px] font-semibold text-error">{error}</p>}
      <Button size="sm" onClick={() => start.mutate()} disabled={start.isPending || !availability}>
        {start.isPending ? "Preparando..." : "Pedir código"}
      </Button>
    </div>
  );
}
