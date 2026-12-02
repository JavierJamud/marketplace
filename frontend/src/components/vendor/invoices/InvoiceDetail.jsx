import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Download, Eye, Pencil, RotateCcw, Send, Trash2 } from "lucide-react";
import toast from "../../../lib/toast.jsx";
import { api, getErrorMessage } from "../../../lib/api.js";
import { Button } from "../../ui/Button.jsx";
import { ConfirmModal } from "../../ConfirmModal.jsx";
import { PdfModal } from "./PdfModal.jsx";
import { SendInvoiceModal } from "./SendInvoice.jsx";
import { INVOICES_KEY, dayLabel, fetchInvoicePdf, invoiceFileName, momentLabel, money, saveBlob } from "../../../lib/invoices.js";

// Una factura emitida: sus datos, lo que se puede hacer con ella y sus cambios. `canWrite`: puede modificarla.
export function InvoiceDetail({ invoice, storeName, emailAllowed, canWrite, purgeDays, onEdit, onChanged }) {
  const queryClient = useQueryClient();
  const [viewing, setViewing] = useState(false);
  const [sending, setSending] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const suspended = !!invoice.deletionRequestedAt;

  const refresh = (data) => {
    queryClient.invalidateQueries({ queryKey: INVOICES_KEY });
    queryClient.invalidateQueries({ queryKey: ["my-products"] });
    onChanged?.(data.invoice);
  };
  const remove = useMutation({
    mutationFn: async () => (await api.delete(`/vendor-invoices/${invoice.id}`)).data,
    onSuccess: (data) => {
      setConfirming(false);
      toast.success("Factura suspendida.", `Se borrará sola en ${purgeDays} días. Hasta entonces puedes restaurarla.`);
      refresh(data);
    },
    onError: (err) => {
      setConfirming(false);
      toast.error(err.response?.data?.error ?? "No se pudo eliminar la factura.");
    },
  });
  const restore = useMutation({
    mutationFn: async () => (await api.post(`/vendor-invoices/${invoice.id}/restore`)).data,
    onSuccess: (data) => {
      toast.success("Factura restaurada.");
      refresh(data);
    },
    onError: (err) => toast.error(err.response?.data?.error ?? "No se pudo restaurar la factura."),
  });
  const download = useMutation({
    mutationFn: async () => saveBlob(await fetchInvoicePdf(invoice.id), invoiceFileName(storeName, invoice.number)),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["my-orders"] }),
    onError: async (err) => toast.error(await getErrorMessage(err, "No se pudo descargar la factura.")),
  });

  return (
    <div>
      {suspended && (
        <p role="status" className="mb-3 rounded-lg bg-[#fff1d6] px-3.5 py-3 text-[13px] text-[#4a3000]">
          Suspendida: se pidió eliminarla el {momentLabel(invoice.deletionRequestedAt)} y se borrará definitivamente el {momentLabel(invoice.purgeAt)}.
        </p>
      )}
      {invoice.orderCancelled && <p className="mb-3 rounded-lg bg-error/10 px-3.5 py-2.5 text-[13px] font-semibold text-error">El pedido de esta factura fue anulado.</p>}

      <dl className="grid grid-cols-1 gap-x-4 gap-y-2 text-[13.5px] sm:grid-cols-2">
        {[
          ["Cliente", invoice.clientName],
          ["Identificación", invoice.clientIdNumber],
          ["Fecha", dayLabel(invoice.issueDate)],
          ["Pedido", invoice.orderCode],
          ["Punto de venta", invoice.pointName],
          ["Firma", invoice.signed ? `Firmada${invoice.signerName ? ` por ${invoice.signerName}` : ""}` : "Sin firma digital"],
          ["Firma del cliente", invoice.clientSigned ? `Firmó${invoice.clientSignedAt ? ` el ${new Date(invoice.clientSignedAt).toLocaleDateString("es-CU")}` : ""}` : "Sin firma del cliente"],
          ["Enviada por correo", invoice.lastSentAt ? `${momentLabel(invoice.lastSentAt)} a ${invoice.lastSentTo}` : null],
          ["Preparada para WhatsApp", invoice.lastSharedAt ? momentLabel(invoice.lastSharedAt) : null],
        ]
          .filter((r) => r[1])
          .map(([label, value]) => (
            <div key={label} className="min-w-0">
              <dt className="text-[12px] text-outline">{label}</dt>
              <dd className="break-words font-semibold text-on-surface">{value}</dd>
            </div>
          ))}
      </dl>

      <ul className="mt-3 divide-y divide-surface-container-high border-y border-surface-container-high">
        {invoice.items.map((item, i) => (
          <li key={i} className="flex items-start justify-between gap-3 py-2 text-[13.5px]">
            <span className="min-w-0">
              <span className="block break-words text-on-surface">{item.description}</span>
              <span className="block text-[12px] text-outline">
                {item.quantity} {item.unit} × {money(item.price, item.currency)}
                {item.serials.length > 0 && ` · ${item.serials.length} ${item.serials.length === 1 ? "número de serie" : "números de serie"}`}
              </span>
            </span>
            <span className="flex-shrink-0 font-semibold text-on-surface">{money(item.quantity * item.price, item.currency)}</span>
          </li>
        ))}
      </ul>
      <div className="mt-2 space-y-0.5">
        {invoice.fullTotals.map((t) => (
          <div key={t.currency}>
            {t.lines.map((l, i) => (
              <p key={i} className="flex justify-between gap-3 text-[13px] text-on-surface-variant">
                <span className="min-w-0 break-words">{l.label}</span>
                <span className="flex-shrink-0">{l.kind === "DISCOUNT" ? "-" : "+"}{money(l.amount, t.currency)}</span>
              </p>
            ))}
            <p className="flex justify-between gap-3 text-[16px] font-extrabold text-on-surface">
              <span>Total</span>
              <span>{money(t.total, t.currency)}</span>
            </p>
          </div>
        ))}
      </div>

      <div className="mt-4 grid grid-cols-2 gap-2 sm:flex sm:flex-wrap">
        <Button type="button" variant="outline" onClick={() => setViewing(true)}>
          <Eye className="h-4 w-4" aria-hidden="true" /> Ver PDF
        </Button>
        <Button type="button" variant="outline" onClick={() => download.mutate()} disabled={download.isPending}>
          <Download className="h-4 w-4" aria-hidden="true" /> Descargar
        </Button>
        {canWrite && !suspended && (
          <>
            <Button type="button" onClick={() => setSending(true)}>
              <Send className="h-4 w-4" aria-hidden="true" /> Enviar
            </Button>
            <Button type="button" variant="outline" onClick={onEdit}>
              <Pencil className="h-4 w-4" aria-hidden="true" /> Editar
            </Button>
            <Button type="button" variant="outline" className="col-span-2 !text-error" onClick={() => setConfirming(true)}>
              <Trash2 className="h-4 w-4" aria-hidden="true" /> Eliminar
            </Button>
          </>
        )}
        {canWrite && suspended && (
          <Button type="button" className="col-span-2" onClick={() => restore.mutate()} disabled={restore.isPending}>
            <RotateCcw className="h-4 w-4" aria-hidden="true" /> {restore.isPending ? "Restaurando..." : "Restaurar"}
          </Button>
        )}
      </div>

      {invoice.history.length > 0 && (
        <details className="mt-4">
          <summary className="flex min-h-11 cursor-pointer items-center text-[13px] font-semibold text-tertiary-accent">Cambios ({invoice.history.length})</summary>
          <ul className="space-y-1 text-[12.5px] text-on-surface-variant">
            {invoice.history.map((h) => (
              <li key={h.version}>
                {momentLabel(h.createdAt)}, {h.actorName ?? "equipo de la tienda"}: antes el total era {h.totals.map((t) => money(t.total, t.currency)).join(" + ")}.
              </li>
            ))}
          </ul>
        </details>
      )}

      {viewing && (
        <PdfModal title={`Factura ${invoice.number}`} load={() => fetchInvoicePdf(invoice.id, { view: true })} fileName={invoiceFileName(storeName, invoice.number)} download={() => download.mutate()} onClose={() => setViewing(false)} />
      )}
      {sending && <SendInvoiceModal invoice={invoice} storeName={storeName} emailAllowed={emailAllowed} onClose={() => setSending(false)} />}
      <ConfirmModal
        open={confirming}
        danger
        title={`¿Eliminar la factura ${invoice.number}?`}
        message={`Queda suspendida: no se podrá editar ni enviar y su enlace dejará de abrir.${invoice.stockDeducted ? " Lo que descontó vuelve al inventario." : ""} Se borra definitivamente en ${purgeDays} días; antes puedes restaurarla.`}
        confirmLabel={remove.isPending ? "Eliminando..." : "Sí, eliminar"}
        confirmDisabled={remove.isPending}
        onConfirm={() => remove.mutate()}
        onCancel={() => setConfirming(false)}
      />
    </div>
  );
}
