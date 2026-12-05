import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Copy, MailCheck, Send } from "lucide-react";
import { api } from "../../lib/api.js";
import toast from "../../lib/toast.jsx";
import { Button } from "../ui/Button.jsx";

const when = (iso) => new Date(iso).toLocaleDateString("es-CU", { day: "numeric", month: "short" });
const STATE = {
  REVIEWED: { label: "Ya reseñó", style: "bg-verified/10 text-verified-dark" },
  SENT: { label: "Invitación enviada", style: "bg-tertiary-accent/10 text-tertiary-accent" },
  NOT_SENT: { label: "Sin invitar", style: "bg-secondary-container/50 text-on-secondary-container" },
};

// Compras entregadas y si el cliente ya recibió el agradecimiento con el enlace para reseñar. El sistema lo manda solo 24 horas después
// de entregar; aquí la tienda ve a quién todavía no le llegó (sin correo, plan sin correos, o un fallo) y lo manda o copia el enlace
// para pasárselo por WhatsApp. Solo quien puede escribir en Reseñas envía.
export function ReviewInvitations({ canWrite }) {
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const { data } = useQuery({ queryKey: ["review-invitations"], queryFn: async () => (await api.get("/reviews/invitations")).data.orders, staleTime: 15_000 });
  const rows = data ?? [];
  const pending = rows.filter((r) => r.state === "NOT_SENT");

  const send = useMutation({
    mutationFn: async (orderId) => (await api.post("/reviews/invitations/send", { orderId })).data,
    onSuccess: async (r) => {
      queryClient.invalidateQueries({ queryKey: ["review-invitations"] });
      if (r.emailed) toast.success("Invitación enviada.", "El cliente recibe el agradecimiento con el enlace para reseñar.");
      else {
        try {
          await navigator.clipboard.writeText(r.link);
          toast.success("Enlace copiado.", r.reason === "NO_EMAIL" ? "Este cliente no dejó correo: pásale el enlace por WhatsApp." : "No salió el correo; pásale el enlace por WhatsApp.");
        } catch {
          toast.error("No se pudo copiar el enlace.", r.link);
        }
      }
    },
    onError: (err) => toast.error(err.response?.data?.error ?? "No se pudo enviar la invitación."),
  });

  if (!rows.length) return null;
  return (
    <section className="mb-6 max-w-[760px] rounded-2xl border border-surface-container-high bg-surface-container-lowest p-4" aria-labelledby="inv-rev-title">
      <button type="button" onClick={() => setOpen((v) => !v)} aria-expanded={open} className="flex min-h-11 w-full items-center justify-between gap-3 text-left">
        <span className="min-w-0">
          <span id="inv-rev-title" className="flex items-center gap-1.5 text-[15px] font-bold text-on-surface">
            <MailCheck className="h-4 w-4 text-tertiary-accent" aria-hidden="true" /> Invitar a dejar una reseña
          </span>
          <span className="block text-[12.5px] text-outline">
            24 horas después de entregar un pedido, el cliente recibe un agradecimiento con un enlace para reseñar, sin iniciar sesión.
            {pending.length > 0 ? ` ${pending.length} compra${pending.length === 1 ? "" : "s"} sin invitar.` : " Todas tus compras recientes ya tienen su invitación."}
          </span>
        </span>
        <span className="flex-shrink-0 text-[12.5px] font-bold text-tertiary-accent">{open ? "Ocultar" : "Ver"}</span>
      </button>
      {open && (
        <ul className="mt-3 flex flex-col gap-2">
          {rows.map((r) => (
            <li key={r.orderId} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-surface-container-high px-3 py-2">
              <span className="min-w-0 flex-1">
                <span className="block break-words text-[13.5px] font-bold text-on-surface">{r.customerName} · {r.code}</span>
                <span className="block break-words text-[12px] text-on-surface-variant">{r.items.join(", ")} · entregado el {when(r.deliveredAt)}</span>
                <span className={`mt-1 inline-block rounded-full px-2.5 py-0.5 text-[11px] font-bold ${STATE[r.state].style}`}>
                  {STATE[r.state].label}{r.state === "SENT" && r.sentAt ? ` el ${when(r.sentAt)}` : ""}
                </span>
              </span>
              {canWrite && r.state !== "REVIEWED" && (
                <Button size="sm" variant={r.state === "NOT_SENT" ? "primary" : "outline"} disabled={send.isPending} onClick={() => send.mutate(r.orderId)}>
                  {r.hasEmail ? <Send className="h-4 w-4" aria-hidden="true" /> : <Copy className="h-4 w-4" aria-hidden="true" />}
                  {r.hasEmail ? (r.state === "SENT" ? "Enviar otra vez" : "Enviar invitación") : "Copiar enlace"}
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
