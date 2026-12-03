import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { CheckCircle2, Loader2, MessageCircle } from "lucide-react";
import { api, getErrorMessage } from "../../lib/api.js";
import { Button } from "../ui/Button.jsx";
import { WhatsappSendCode } from "../WhatsappSendCode.jsx";

const digits = (s) => String(s ?? "").replace(/\D/g, "");
export const hasWhatsappNumber = (phone) => digits(phone).length >= 8;
const ASK_EVERY_MS = 3000;

// Espera la respuesta de la persona a quien le escribimos. Se pone verde sola cuando contesta ACEPTAR.
function WaitingForAnswer({ phone, step, onVerified, onRetry, retrying, onSwitch, onCancel }) {
  const done = useRef(false);
  const { data } = useQuery({
    queryKey: ["staff-invite-ask", step.id],
    queryFn: () => api.get("/whatsapp/verify/state", { params: { target: "staff-invite", phone, id: step.id } }).then((r) => r.data),
    refetchInterval: (q) => (["VERIFIED", "DECLINED", "EXPIRED", "PHONE_CHANGED"].includes(q.state.data?.state) ? false : ASK_EVERY_MS),
    refetchOnWindowFocus: "always",
  });
  const state = data?.state ?? "WAITING";

  useEffect(() => {
    if (state === "VERIFIED" && !done.current) {
      done.current = true;
      onVerified();
    }
  }, [state, onVerified]);

  if (state === "DECLINED" || state === "EXPIRED") {
    return (
      <div className="space-y-3 rounded-xl border border-surface-container-high bg-surface-container/40 p-3.5">
        <p role="alert" className="text-[13.5px] font-semibold text-on-surface">
          {state === "DECLINED" ? "Esa persona respondió que no. No se puede agregar este número." : "Pasaron 15 minutos sin respuesta."}
        </p>
        <div className="flex flex-wrap gap-2">
          <Button size="sm" onClick={onRetry} disabled={retrying}>{retrying ? "Enviando..." : "Enviar el mensaje otra vez"}</Button>
          <Button size="sm" variant="ghost" onClick={onSwitch}>Que ella nos escriba el código</Button>
        </div>
      </div>
    );
  }
  return (
    <div className="space-y-3 rounded-xl border border-surface-container-high bg-surface-container/40 p-3.5" role="status">
      <p className="flex items-start gap-2 text-[13.5px] text-on-surface">
        <Loader2 className="mt-0.5 h-4 w-4 flex-shrink-0 animate-spin text-tertiary-accent" aria-hidden="true" />
        <span>
          Le escribimos al <span className="whitespace-nowrap font-semibold">{step.phone}</span>. Cuando responda <strong>ACEPTAR</strong> lo verás aquí solo.
        </span>
      </p>
      <p className="text-[12px] text-outline">El mensaje vence en 15 minutos. Si no le llega, pídele que revise ese número.</p>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="outline" onClick={onRetry} disabled={retrying}>{retrying ? "Enviando..." : "Enviar de nuevo"}</Button>
        <Button size="sm" variant="ghost" onClick={onSwitch}>Que ella nos escriba el código</Button>
        <Button size="sm" variant="ghost" onClick={onCancel}>Cancelar</Button>
      </div>
    </div>
  );
}

// Comprobación del WhatsApp de una persona ANTES de crearle el usuario. La plataforma le escribe un mensaje y la persona solo
// responde ACEPTAR (o RECHAZAR). Como alternativa, ella puede escribirnos un código. `value` = { id, phone } cuando ya quedó
// verificado. Si la plataforma no puede enviar mensajes ahora, se avisa y el usuario se puede crear con el número sin confirmar.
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

  const [step, setStep] = useState(null); // { id, phone, mode: "ask" | "code", ...datos del código }
  const [error, setError] = useState("");
  const clean = phone.trim();

  // Si cambian el número después de verificarlo (o de pedir la confirmación), lo anterior ya no vale.
  useEffect(() => {
    if (value && digits(value.phone) !== digits(clean)) onChange(null);
    if (step && digits(step.phone) !== digits(clean)) setStep(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clean]);

  const start = useMutation({
    mutationFn: (ask) => api.post("/whatsapp/verify/start", { target: "staff-invite", phone: clean, ask }).then((r) => r.data),
    onMutate: () => setError(""),
    onSuccess: (data) => setStep({ ...data, mode: data.mode === "ask" ? "ask" : "code", expiresAt: Date.now() + data.expiresInSec * 1000 }),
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
        Ahora mismo no se pueden verificar números de WhatsApp. Puedes crear el usuario igual: el número queda sin confirmar y no recibe avisos por WhatsApp hasta que lo verifique. Cuando se pueda, genera desde su ficha el mensaje con el código de 24 horas.
      </p>
    );
  }

  const verified = () => {
    onChange({ id: step.id, phone: step.phone });
    setStep(null);
  };

  if (step && digits(step.phone) === digits(clean)) {
    if (step.mode === "ask") {
      return (
        <WaitingForAnswer
          phone={clean}
          step={step}
          onVerified={verified}
          onRetry={() => start.mutate(true)}
          retrying={start.isPending}
          onSwitch={() => start.mutate(false)}
          onCancel={() => setStep(null)}
        />
      );
    }
    return (
      <div className="rounded-xl border border-surface-container-high p-3.5">
        <WhatsappSendCode
          who={{ target: "staff-invite", phone: clean }}
          step={step}
          otherPerson="esa persona"
          onVerified={verified}
          onRetry={() => start.mutate(false)}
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
        <MessageCircle className="h-4 w-4 text-tertiary-accent" aria-hidden="true" /> Confirma su WhatsApp (opcional)
      </p>
      <p className="mb-3 text-[12.5px] leading-5 text-on-surface-variant">
        Si está conectada ahora, le enviamos un mensaje al <span className="whitespace-nowrap font-semibold">{clean}</span> y solo responde <strong>ACEPTAR</strong>.
        Si no, <strong>crea el usuario igual</strong>: al terminar te damos un mensaje para pasárselo y tiene 24 horas para enviarnos el código.
      </p>
      {error && <p role="alert" className="mb-2 text-[13px] font-semibold text-error">{error}</p>}
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" onClick={() => start.mutate(true)} disabled={start.isPending || !availability}>
          {start.isPending ? "Enviando..." : "Enviar mensaje de confirmación"}
        </Button>
        <button type="button" onClick={() => start.mutate(false)} disabled={start.isPending || !availability} className="min-h-11 px-1 text-[12.5px] font-bold text-tertiary-accent disabled:opacity-50">
          Prefiero que ella nos escriba un código
        </button>
      </div>
    </div>
  );
}
