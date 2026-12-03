import { useEffect, useRef, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Copy, MessageCircle } from "lucide-react";
import { api, getErrorMessage } from "../../lib/api.js";
import toast from "../../lib/toast.jsx";
import { Button } from "../ui/Button.jsx";
import { WhatsappSendCode } from "../WhatsappSendCode.jsx";

// Verificar el WhatsApp de una persona de tu equipo SIN que esté conectada en este momento. Se genera un código que vale 24 horas y
// un mensaje listo para mandárselo (desde tu propio WhatsApp, por ejemplo). Cuando ella lo envíe al número de Baznova desde su
// teléfono, queda verificado y el panel se actualiza solo.
export function StaffWhatsappPending({ staffId, firstName, onVerified, onSkip }) {
  const queryClient = useQueryClient();
  const [step, setStep] = useState(null);
  const [error, setError] = useState("");
  const started = useRef(false);

  const start = useMutation({
    mutationFn: () => api.post("/whatsapp/verify/start", { target: "staff", staffId, long: true }).then((r) => r.data),
    onMutate: () => setError(""),
    onSuccess: (data) => setStep(data),
    onError: async (err) => setError(await getErrorMessage(err, "No pudimos preparar el mensaje. Prueba de nuevo.")),
  });
  // Al abrir la ventana ya se genera el mensaje: es lo que el dueño viene a buscar.
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    start.mutate();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function copyMessage() {
    try {
      await navigator.clipboard.writeText(step.message);
      toast.success("Mensaje copiado.", `Pégalo en el WhatsApp de ${firstName}.`);
    } catch {
      toast.error("No se pudo copiar. Mantén pulsado el texto para copiarlo.");
    }
  }
  const verified = () => {
    queryClient.invalidateQueries({ queryKey: ["my-staff"] });
    toast.success("WhatsApp verificado.", `${firstName} ya puede recibir avisos.`);
    onVerified?.();
  };

  if (!step) {
    return (
      <div className="rounded-xl border border-surface-container-high bg-surface-container/40 p-3.5">
        {error ? (
          <>
            <p role="alert" className="mb-2 text-[13px] font-semibold text-error">{error}</p>
            <Button size="sm" onClick={() => start.mutate()} disabled={start.isPending}>Intentar de nuevo</Button>
          </>
        ) : (
          <p className="text-[13px] text-on-surface-variant">Preparando el mensaje para {firstName}...</p>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <div className="rounded-xl border border-surface-container-high bg-surface-container-low p-3.5">
        <p className="mb-1 flex items-center gap-1.5 text-[13px] font-bold text-on-surface">
          <MessageCircle className="h-4 w-4 text-tertiary-accent" aria-hidden="true" /> Mensaje para {firstName}
        </p>
        <p className="mb-2 text-[12.5px] text-on-surface-variant">
          Mándaselo por WhatsApp (o como quieras). Cuando {firstName} lo envíe al <span className="whitespace-nowrap font-semibold text-on-surface">{step.platformPhone}</span> desde su teléfono, queda verificado. Vale {step.hours} horas.
        </p>
        <textarea readOnly value={step.message} rows={7} aria-label={`Mensaje para ${firstName}`} className="w-full resize-none rounded-lg border border-outline-variant bg-surface-container-lowest px-3 py-2 text-[13px] leading-5 text-on-surface outline-none" onFocus={(e) => e.target.select()} />
        <div className="mt-2 flex flex-wrap gap-2">
          <Button size="sm" onClick={copyMessage}><Copy className="h-4 w-4" aria-hidden="true" /> Copiar mensaje</Button>
          <a href={step.personLink} target="_blank" rel="noopener noreferrer" className="flex min-h-11 items-center justify-center gap-1.5 rounded-full border border-outline-variant px-4 text-[13px] font-bold text-on-surface">
            <MessageCircle className="h-4 w-4" aria-hidden="true" /> Abrir WhatsApp con {firstName}
          </a>
        </div>
      </div>

      <WhatsappSendCode
        who={{ target: "staff", staffId }}
        step={step}
        otherPerson={firstName}
        onVerified={verified}
        onRetry={() => start.mutate()}
        retrying={start.isPending}
        onDiscard={() => setStep(null)}
        onCancel={onSkip}
        cancelLabel="Lo hago después"
      />
      <p className="text-[12px] text-outline">Si no lo envía a tiempo, el código vence y generas otro. Mientras tanto el usuario ya puede entrar al panel; solo no recibe avisos por WhatsApp.</p>
    </div>
  );
}
