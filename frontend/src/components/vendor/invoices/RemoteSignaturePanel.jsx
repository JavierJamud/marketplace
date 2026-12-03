import { useEffect, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { CheckCircle2, Clock, Mail, RefreshCw, XCircle } from "lucide-react";
import { api } from "../../../lib/api.js";
import toast from "../../../lib/toast.jsx";
import { Button } from "../../ui/Button.jsx";
import { Input } from "../../ui/Input.jsx";

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const when = (d) => new Date(d).toLocaleString("es-CU", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });

// Firma del cliente a distancia: se le manda un enlace por correo (el suyo u otro), él firma desde su teléfono y la firma llega
// sola a esta factura. `snapshot` es lo que se va a facturar (productos y montos): si cambia después de pedirla, esa firma ya no
// vale y hay que pedirla otra vez. `value` = { mode, requestId, snapshot, email }; `onChange` guarda el estado en el formulario.
// `role`: "CLIENT" (quien recibe) o "DELIVERER" (quien entrega la mercancía: su firma es solo de esta factura). `clientName` es el
// nombre de quien firma.
export function RemoteSignaturePanel({ orderId, clientName, clientEmail, snapshot, requestBody, blockedReason = null, value, onChange, role = "CLIENT" }) {
  const deliverer = role === "DELIVERER";
  const who = deliverer ? "quien entrega" : "el cliente";
  const [email, setEmail] = useState(value.email ?? clientEmail ?? "");
  const requestId = value.requestId ?? null;
  const stale = !!requestId && value.snapshot !== snapshot;

  const status = useQuery({
    queryKey: ["invoice-signature-request", requestId],
    queryFn: async () => (await api.get(`/vendor-invoices/signature-requests/${requestId}`)).data.request,
    enabled: !!requestId,
    // Mientras espera, se revisa cada pocos segundos; al firmar, deja de preguntar.
    refetchInterval: (q) => (["SIGNED", "CANCELLED", "EXPIRED"].includes(q.state.data?.status) ? false : 5000),
  });
  const request = status.data;
  const signed = request?.status === "SIGNED" && !stale;

  // Cuando llega la firma, la factura la usa; si cambian productos o montos, deja de valer.
  useEffect(() => {
    if (signed && value.mode !== "REMOTE") onChange({ ...value, mode: "REMOTE" });
    else if (!signed && value.mode === "REMOTE") onChange({ ...value, mode: "NONE" });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signed]);

  const send = useMutation({
    mutationFn: async () => (await api.post("/vendor-invoices/signature-requests", { ...requestBody(), orderId, email: email.trim(), role, signerName: deliverer ? clientName : undefined })).data.request,
    onSuccess: (r) => {
      onChange({ mode: "NONE", data: null, requestId: r.id, snapshot, email: email.trim() });
      toast.success(r.emailSentAt ? `Enviamos el enlace a ${email.trim()}.` : "Se creó la petición, pero el correo no salió. Pulsa Reenviar.");
    },
    onError: (err) => toast.error(err.response?.data?.error ?? "No se pudo enviar el enlace. Prueba de nuevo."),
  });
  const resend = useMutation({
    mutationFn: async () => (await api.post(`/vendor-invoices/signature-requests/${requestId}/resend`, { email: email.trim() })).data.request,
    onSuccess: () => {
      status.refetch();
      onChange({ ...value, email: email.trim() });
      toast.success(`Enviamos otro enlace a ${email.trim()}.`);
    },
    onError: (err) => toast.error(err.response?.data?.error ?? "No se pudo reenviar."),
  });
  const cancel = useMutation({
    mutationFn: async () => (await api.post(`/vendor-invoices/signature-requests/${requestId}/cancel`)).data,
    onSuccess: () => onChange({ mode: "NONE", data: null, requestId: null, snapshot: null, email }),
    onError: (err) => toast.error(err.response?.data?.error ?? "No se pudo cancelar."),
  });

  const emailOk = EMAIL.test(email.trim());

  if (request && request.status === "SIGNED" && !stale) {
    return (
      <div className="rounded-xl border border-verified/30 bg-verified/10 p-3.5">
        <p className="flex items-center gap-1.5 text-[13.5px] font-bold text-verified-dark">
          <CheckCircle2 className="h-4 w-4" aria-hidden="true" /> {clientName || (deliverer ? "Quien entrega" : "El cliente")} firmó el {when(request.signedAt)}
        </p>
        {request.signature && (
          <div className="mt-2 rounded-lg bg-white p-2">
            <img src={request.signature} alt="Firma del cliente" className="mx-auto max-h-24 max-w-full" />
          </div>
        )}
        <p className="mt-2 text-[12.5px] text-on-surface-variant">La firma ya pasa a la factura al emitirla; no tienes que hacer nada más. Si cambias productos o montos, tendrá que firmar de nuevo.</p>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-3">
      {stale && (
        <p role="alert" className="flex items-start gap-2 rounded-lg bg-[#fff1d6] px-3 py-2 text-[13px] text-[#4a3000]">
          <XCircle className="mt-0.5 h-4 w-4 flex-shrink-0" aria-hidden="true" /> Cambiaste productos o montos después de pedir la firma: {who} tiene que firmar otra vez.
        </p>
      )}
      <Input label={deliverer ? "Correo de quien entrega" : "Correo del cliente"} type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder={deliverer ? "entrega@correo.com" : "cliente@correo.com"} />
      <p className="-mt-2 text-[12px] text-outline">{deliverer ? "Le llega un enlace para que firme como quien entrega. Si es de tu equipo, ya sale su correo." : "Va al correo del cliente; si firma otra persona, escribe el suyo."}</p>

      {!requestId || stale || request?.status === "CANCELLED" ? (
        <>
          {blockedReason && <p role="status" className="text-[12.5px] font-semibold text-on-surface-variant">{blockedReason}</p>}
          <Button type="button" disabled={!emailOk || !!blockedReason || send.isPending} onClick={() => send.mutate()}>
            <Mail className="h-4 w-4" aria-hidden="true" /> {send.isPending ? "Enviando..." : "Enviar enlace para firmar"}
          </Button>
        </>
      ) : (
        <div className="rounded-xl border border-surface-container-high bg-surface-container/50 p-3.5">
          <p className="flex items-center gap-1.5 text-[13.5px] font-bold text-on-surface">
            <Clock className="h-4 w-4 text-tertiary-accent" aria-hidden="true" />
            {request?.status === "EXPIRED" ? "El enlace venció." : `Esperando la firma de ${who}...`}
          </p>
          <p className="mt-0.5 text-[12.5px] text-on-surface-variant">
            {request?.emailSentAt ? `Enlace enviado a ${request.email} · ${when(request.emailSentAt)}.` : "El correo no salió todavía: pulsa Reenviar."} Esta pantalla se actualiza sola cuando firme.
          </p>
          <div className="mt-2.5 flex flex-wrap gap-2">
            <Button type="button" variant="outline" disabled={!emailOk || resend.isPending} onClick={() => resend.mutate()}>
              <RefreshCw className="h-4 w-4" aria-hidden="true" /> {resend.isPending ? "Enviando..." : "Reenviar"}
            </Button>
            <Button type="button" variant="ghost" disabled={cancel.isPending} onClick={() => cancel.mutate()}>Cancelar petición</Button>
          </div>
        </div>
      )}
    </div>
  );
}
