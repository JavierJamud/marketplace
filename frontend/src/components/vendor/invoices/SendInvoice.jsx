import { useEffect, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Link2, Mail, MessageCircle, Share2 } from "lucide-react";
import toast from "../../../lib/toast.jsx";
import { api, getErrorMessage } from "../../../lib/api.js";
import { Button } from "../../ui/Button.jsx";
import { Input } from "../../ui/Input.jsx";
import ToggleSwitch from "../../admin/ToggleSwitch.jsx";
import { Modal } from "./Modal.jsx";
import { copyToClipboard } from "../../../lib/clipboard.js";
import { waLink } from "../../../lib/whatsapp.js";
import { INVOICES_KEY, canShareFile, fetchInvoicePdf, invoiceFileName, pdfAsFile, totalsLabel } from "../../../lib/invoices.js";

// Enviar por correo: lo normal. Con un plan sin correos a clientes se explica y quedan WhatsApp y la descarga.
export function EmailSend({ invoice, emailAllowed, onSent }) {
  const queryClient = useQueryClient();
  const [to, setTo] = useState(invoice.clientEmail ?? "");
  // Copias para otras personas (el cliente y alguien más): hasta tres correos, separados por coma o espacio.
  const [copies, setCopies] = useState("");
  const ccList = copies.split(/[\s,;]+/).map((e) => e.trim()).filter(Boolean);
  const send = useMutation({
    mutationFn: async () => (await api.post(`/vendor-invoices/${invoice.id}/email`, { to: to.trim(), cc: ccList })).data,
    onSuccess: (data) => {
      const sent = data.sent?.length ? data.sent.join(", ") : to.trim();
      toast.success("Factura enviada.", `Salió a ${sent} como archivo PDF.`);
      if (data.failed?.length) toast.warning(`No llegó a: ${data.failed.join("; ")}`);
      queryClient.invalidateQueries({ queryKey: INVOICES_KEY });
      onSent?.(to.trim());
    },
    onError: async (err) => toast.error(await getErrorMessage(err, "No se pudo enviar la factura.")),
  });

  if (!emailAllowed) {
    return <p className="rounded-lg bg-surface-container px-3.5 py-3 text-[13px] text-on-surface">Tu plan no incluye enviar correos a clientes. Puedes enviarla por WhatsApp o descargarla.</p>;
  }
  return (
    <form
      className="flex flex-col gap-2.5 sm:flex-row sm:items-end"
      onSubmit={(e) => {
        e.preventDefault();
        send.mutate();
      }}
    >
      <div className="flex min-w-0 flex-1 flex-col gap-2.5">
        <Input label="Correo del cliente" type="email" required value={to} onChange={(e) => setTo(e.target.value)} />
        <Input label="Copia para otros correos (opcional)" value={copies} onChange={(e) => setCopies(e.target.value)} placeholder="Ej.: contador@empresa.com, jefe@empresa.com" />
        {ccList.length > 3 && <p role="alert" className="text-[12.5px] font-semibold text-error">Máximo 3 correos de copia.</p>}
      </div>
      <Button type="submit" disabled={!to.trim() || ccList.length > 3 || send.isPending}>
        <Mail className="h-4 w-4" aria-hidden="true" /> {send.isPending ? "Enviando..." : "Enviar por correo"}
      </Button>
    </form>
  );
}

// WhatsApp: sale del teléfono de la tienda. Se prepara un enlace privado a la factura (para el chat del cliente) y, donde el
// teléfono lo permite, se comparte el propio PDF.
export function WhatsAppSend({ invoice, storeName }) {
  const queryClient = useQueryClient();
  const [state, setState] = useState({ url: null, file: null, error: "" });
  // El número al que se manda se puede cambiar antes de abrir WhatsApp (otro teléfono del cliente, o de otra persona).
  const [phoneOverride, setPhoneOverride] = useState(null);

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const { url } = (await api.post(`/vendor-invoices/${invoice.id}/share`)).data;
        if (!alive) return;
        setState((s) => ({ ...s, url }));
        queryClient.invalidateQueries({ queryKey: INVOICES_KEY });
      } catch (err) {
        const message = await getErrorMessage(err, "No se pudo preparar el envío por WhatsApp.");
        if (alive) setState((s) => ({ ...s, error: message }));
        return;
      }
      // El archivo se pide antes: compartirlo tiene que responder al toque, sin esperas.
      try {
        const file = pdfAsFile(await fetchInvoicePdf(invoice.id, { view: true }), invoiceFileName(storeName));
        if (alive && canShareFile(file)) setState((s) => ({ ...s, file }));
      } catch {
        /* sin el archivo queda el enlace */
      }
    })();
    return () => {
      alive = false;
    };
  }, [invoice.id, storeName, queryClient]);

  if (state.error) return <p role="alert" className="text-[13px] text-error">{state.error}</p>;
  if (!state.url) return <p role="status" className="text-[13px] text-on-surface-variant">Preparando el enlace...</p>;

  const total = totalsLabel(invoice.fullTotals ?? invoice.totals);
  const message = `Hola ${invoice.clientName}, te envío la factura ${invoice.number} de ${storeName} por ${total}. Puedes verla y descargarla aquí: ${state.url}`;
  const savedPhone = invoice.client?.phone ?? invoice.clientPhone ?? "";
  const phone = phoneOverride ?? savedPhone;

  return (
    <div className="flex flex-col gap-2">
      <Input label="Enviar al número" value={phone} onChange={(e) => setPhoneOverride(e.target.value)} placeholder="+53 5555 5555" inputMode="tel" />
      <a href={waLink(phone, message)} target="_blank" rel="noopener noreferrer" className="flex min-h-12 items-center justify-center gap-2 rounded-xl bg-whatsapp px-4 text-center text-label-md font-bold text-primary hover:opacity-90">
        <MessageCircle className="h-5 w-5 flex-shrink-0" aria-hidden="true" /> {phone ? "Abrir el chat del cliente en WhatsApp" : "Abrir WhatsApp y elegir el contacto"}
      </a>
      <div className="flex flex-wrap gap-2">
        {state.file && (
          <Button type="button" variant="outline" className="flex-1" onClick={() => navigator.share({ files: [state.file] }).catch(() => {})}>
            <Share2 className="h-4 w-4" aria-hidden="true" /> Compartir el PDF
          </Button>
        )}
        <Button type="button" variant="outline" className="flex-1" onClick={() => copyToClipboard(state.url).then(() => toast.success("Enlace copiado.")).catch(() => toast.error("No se pudo copiar el enlace."))}>
          <Link2 className="h-4 w-4" aria-hidden="true" /> Copiar enlace
        </Button>
      </div>
      <p className="text-[12px] leading-[17px] text-outline">Quien tenga el enlace puede ver esta factura. Deja de abrir si la eliminas.</p>
    </div>
  );
}

// La ventana "Enviar" de una factura ya emitida: correo primero; WhatsApp solo si la tienda lo activa.
export function SendInvoiceModal({ invoice, storeName, emailAllowed, onClose }) {
  const [whatsapp, setWhatsapp] = useState(false);
  return (
    <Modal title={`Enviar ${invoice.number}`} onClose={onClose}>
      <EmailSend invoice={invoice} emailAllowed={emailAllowed} onSent={onClose} />
      <div className="mt-4 border-t border-surface-container-high pt-3">
        <div className="mb-2 flex items-center justify-between gap-3">
          <span className="text-[13.5px] font-semibold text-on-surface">Enviar por WhatsApp</span>
          <ToggleSwitch isActive={whatsapp} onToggle={() => setWhatsapp((w) => !w)} label="Enviar por WhatsApp" />
        </div>
        {whatsapp && <WhatsAppSend invoice={invoice} storeName={storeName} />}
      </div>
    </Modal>
  );
}
