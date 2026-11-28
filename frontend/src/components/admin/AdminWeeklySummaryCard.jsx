import { useEffect, useRef } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Loader2, Send } from "lucide-react";
import toast from "../../lib/toast.jsx";
import { api } from "../../lib/api.js";

const KEY = ["admin-weekly-summary"];
const when = (iso) => new Intl.DateTimeFormat("es-ES", { timeZone: "America/Havana", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" }).format(new Date(iso));

function lastText(last) {
  if (!last) return "Todavía no se ha enviado ninguno.";
  const where = [last.emailOk && last.emails ? "por correo" : null, last.whatsapp ? "por WhatsApp" : null].filter(Boolean).join(" y ");
  return `Último envío: ${when(last.sentAt)} (hora de Cuba), ${last.manual ? "a mano" : "automático"}${where ? `, ${where}` : ""}.${last.emailOk ? "" : " El correo no se pudo enviar."}`;
}

// Admin > Actividad: el resumen semanal de la plataforma se puede pedir en cualquier momento. El envío automático de los
// sábados no cambia. El servidor lo prepara por detrás y la tarjeta pregunta hasta que termina.
export function AdminWeeklySummaryCard() {
  const queryClient = useQueryClient();
  // Envío pedido desde esta pantalla: con qué "último envío" empezó, para saber si salió.
  const waiting = useRef(null);
  const { data, isError, dataUpdatedAt } = useQuery({
    queryKey: KEY,
    queryFn: async () => (await api.get("/admin/weekly-summary")).data,
    refetchInterval: (q) => (q.state.data?.sending ? 3000 : false),
  });

  const send = useMutation({
    mutationFn: async () => {
      const before = data?.last?.sentAt ?? null;
      await api.post("/admin/weekly-summary/send");
      return before;
    },
    onSuccess: async (before) => {
      await queryClient.invalidateQueries({ queryKey: KEY });
      waiting.current = { before };
    },
    onError: (err) => {
      toast.error(err.response?.data?.error ?? "No se pudo pedir el resumen.");
      queryClient.invalidateQueries({ queryKey: KEY });
    },
  });

  useEffect(() => {
    if (!waiting.current || !data || data.sending) return;
    const { before } = waiting.current;
    waiting.current = null;
    if (data.last && data.last.sentAt !== before) toast.success("Resumen enviado.", "Revisa tu correo y tu WhatsApp.");
    else toast.error(data.error ?? "No se pudo confirmar el envío. Revisa tu correo en unos minutos.");
  }, [data, dataUpdatedAt, send.isSuccess]);

  const sending = send.isPending || !!data?.sending;

  return (
    <section aria-labelledby="resumen-semanal" className="mb-5 rounded-2xl border border-surface-container-high bg-surface-container-lowest p-4 sm:p-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0">
          <h2 id="resumen-semanal" className="flex items-center gap-2 text-[15px] font-bold text-on-surface">
            <Send className="h-4 w-4 flex-shrink-0 text-tertiary-accent" aria-hidden="true" /> Resumen semanal de la plataforma
          </h2>
          <p className="mt-1 text-[12.5px] leading-[18px] text-outline">
            Te llega solo los sábados a las 12:00 (hora de Cuba), a los correos de admin y a los WhatsApp confirmados. Con el botón sale ahora, con los últimos 7 días; el del sábado no cambia.
          </p>
          <p role="status" className="mt-1.5 text-[12.5px] text-on-surface-variant">
            {isError ? "No se pudo cargar el estado. Recarga la página." : sending ? "Preparando el resumen. Puede tardar un par de minutos y puedes salir de esta pantalla." : data ? lastText(data.last) : "Cargando..."}
          </p>
        </div>
        <button
          type="button"
          disabled={sending || !data}
          onClick={() => send.mutate()}
          className="flex min-h-11 flex-shrink-0 items-center justify-center gap-2 rounded-full bg-secondary-container px-5 text-[13.5px] font-bold text-on-secondary-container hover:brightness-95 disabled:opacity-50"
        >
          {sending && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
          {sending ? "Enviando..." : "Enviar ahora"}
        </button>
      </div>
    </section>
  );
}
