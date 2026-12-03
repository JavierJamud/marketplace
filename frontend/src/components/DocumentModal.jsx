import { useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import toast from "../lib/toast.jsx";
import { FileText, ShieldCheck, Download, Mail } from "lucide-react";
import { api, getErrorMessage } from "../lib/api.js";
import { Input } from "./ui/Input.jsx";
import { Button } from "./ui/Button.jsx";
import ToggleSwitch from "./admin/ToggleSwitch.jsx";
import { UnsavedChangesModal } from "./UnsavedChangesModal.jsx";
import { useDirtyModal } from "../lib/useDirtyModal.js";

function fmtCUP(n) {
  return `${Number(n).toLocaleString("es-CU")} CUP`;
}

function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

// Bloque 29: factura y garantía comparten el mismo formulario de datos del
// cliente + acciones de descargar/enviar — kind="warranty" suma selección
// de productos del pedido y días de vigencia. Se genera sobre un pedido ya
// Vendido (confirmOrderSale ya corrió), nunca sobre uno Pendiente.
// canEmail=false: quien abre el modal no puede escribir en Pedidos (personal de solo lectura). El servidor pide escritura
// para enviar el correo; aquí se oculta el envío sin el aviso del plan, que no es su caso.
export function DocumentModal({ kind, order, vendor, onClose, canEmail: canEmailProp = true }) {
  const isWarranty = kind === "warranty";
  const queryClient = useQueryClient();
  // Si recibió otra persona, el documento es de ella; si no, el de quien compró (los pidió el checkout al hacer el pedido).
  const [customerName, setCustomerName] = useState((order.recipientName || order.customerName) ?? "");
  const [customerIdNumber, setCustomerIdNumber] = useState((order.recipientName ? order.recipientIdNumber : order.customerIdNumber) ?? "");
  const [customerPhone, setCustomerPhone] = useState((order.recipientName ? order.recipientPhone : order.customerPhone) ?? "");
  const [useSignature, setUseSignature] = useState(true);
  // La firma que el cliente dio a la tienda (en este pedido o en una compra anterior): la garantía puede llevarla.
  const clientSignature = useQuery({
    queryKey: ["order-client-signature", order.id],
    queryFn: async () => (await api.get(`/orders/${order.id}/client-signature`)).data.signature,
    enabled: kind === "warranty",
    staleTime: 15_000,
  });
  const savedSignature = clientSignature.data ?? null;
  const [sendTo, setSendTo] = useState(order.customerEmail ?? "");
  const [selectedItemIds, setSelectedItemIds] = useState(order.items.map((i) => i.id));
  // Precargado desde la sección "Garantías" de VendorSettings.jsx — sigue
  // siendo editable por certificado, esto es solo el punto de partida.
  const [warrantyDays, setWarrantyDays] = useState(vendor?.warrantyDefaultDays ?? 90);

  // Mandarla por correo usa los correos a clientes del plan (invoices.controller.js responde 403 sin ellos). Sin ese
  // interruptor no se ofrece el envío: se descarga y se manda por WhatsApp, como dice el aviso de abajo.
  const planAllowsEmail = vendor?.planFeatures?.allowCustomerEmails !== false;
  const canEmail = canEmailProp && planAllowsEmail;
  const docLabel = isWarranty ? "garantía" : "factura";
  const endpoint = isWarranty ? "warranty" : "invoice";

  function buildPayload() {
    return {
      customerName: customerName.trim() || undefined,
      customerIdNumber: customerIdNumber.trim(),
      customerPhone: customerPhone.trim() || undefined,
      ...(isWarranty ? { orderItemIds: selectedItemIds, warrantyDays: Number(warrantyDays), useClientSignature: !!savedSignature && useSignature } : {}),
    };
  }

  const download = useMutation({
    mutationFn: async () => (await api.post(`/orders/${order.id}/${endpoint}/download`, buildPayload(), { responseType: "blob" })).data,
    onSuccess: (blob) => {
      downloadBlob(blob, `${endpoint === "invoice" ? "factura" : "garantia"}-${order.code}.pdf`);
      toast.success(`PDF de ${docLabel} descargado.`);
      queryClient.invalidateQueries({ queryKey: ["my-orders"] });
    },
    onError: async (err) => toast.error(await getErrorMessage(err, `No se pudo generar la ${docLabel}.`)),
  });

  const sendEmail = useMutation({
    mutationFn: async () => (await api.post(`/orders/${order.id}/${endpoint}/email`, { ...buildPayload(), sendTo: sendTo.trim() })).data,
    onSuccess: () => {
      toast.success(`${isWarranty ? "Garantía" : "Factura"} enviada a ${sendTo}.`);
      // Queda anotado en el historial del pedido: se refresca y la ventana se cierra sola.
      queryClient.invalidateQueries({ queryKey: ["my-orders"] });
      onClose();
    },
    onError: async (err) => toast.error(await getErrorMessage(err, `No se pudo enviar la ${docLabel}.`)),
  });

  const pending = download.isPending || sendEmail.isPending;
  const canGenerate = customerIdNumber.trim().length > 0 && (!isWarranty || (selectedItemIds.length > 0 && Number(warrantyDays) > 0));

  function toggleItem(id, checked) {
    setSelectedItemIds((ids) => (checked ? [...ids, id] : ids.filter((x) => x !== id)));
  }

  // Bloque 196: snapshot del borrador con el que se abrió el modal — no hay
  // un único botón "Guardar" (hay "Descargar PDF" y "Enviar por email"),
  // así que "Guardar y salir" reusa la misma mutación/condición que ya usa
  // el botón "Descargar PDF" (el primero de los dos, mismo mutation que ya
  // existía, sin inventar un camino nuevo) — bajarlo ya deja el documento
  // en manos del vendedor antes de cerrar.
  const draftSnapshot = () => JSON.stringify({ customerName, customerIdNumber, customerPhone, sendTo, selectedItemIds, warrantyDays, useSignature });
  const initialFormSnapshot = useRef(draftSnapshot());
  const isDirty = draftSnapshot() !== initialFormSnapshot.current;
  const dirtyModal = useDirtyModal({ isDirty, onClose, onSave: canGenerate ? () => download.mutateAsync() : undefined });

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-inverse-surface/40 p-4"
      onClick={dirtyModal.handleBackdropClick}
    >
      <div className="modal-panel-6 w-full max-w-md rounded-lg bg-surface-container-lowest p-6">
        <div className="mb-1 flex items-center gap-2">
          {isWarranty ? <ShieldCheck className="h-5 w-5 text-tertiary-accent" /> : <FileText className="h-5 w-5 text-tertiary-accent" />}
          <h3 className="text-title-lg text-on-surface">{isWarranty ? "Certificado de garantía" : "Factura de compra"}</h3>
        </div>
        <p className="mb-4 text-[12.5px] text-outline">Pedido {order.code}</p>

        <div className="flex flex-col gap-3">
          <Input label="Nombre del cliente" value={customerName} onChange={(e) => setCustomerName(e.target.value)} />
          <Input
            label="Identificación del cliente"
            required
            value={customerIdNumber}
            onChange={(e) => setCustomerIdNumber(e.target.value)}
            placeholder="Carnet de identidad / pasaporte"
          />
          <Input label="Teléfono (opcional)" value={customerPhone} onChange={(e) => setCustomerPhone(e.target.value)} />

          {isWarranty && (
            <>
              <div>
                <span className="mb-1.5 block text-label-md text-on-surface-variant">Productos a incluir</span>
                <div className="flex flex-col gap-1.5 rounded-md border border-outline-variant p-3">
                  {order.items.map((item) => (
                    <label key={item.id} className="flex items-center gap-2 text-[13px] text-on-surface">
                      <input type="checkbox" checked={selectedItemIds.includes(item.id)} onChange={(e) => toggleItem(item.id, e.target.checked)} />
                      {item.name} · {item.quantity} × {fmtCUP(item.price)}
                    </label>
                  ))}
                </div>
              </div>
              <Input
                label="Días de garantía"
                type="number"
                min={1}
                required
                value={warrantyDays}
                onChange={(e) => setWarrantyDays(e.target.value)}
              />
              <div className="rounded-md border border-outline-variant p-3">
                <span className="mb-1.5 block text-label-md text-on-surface-variant">Firma del cliente</span>
                {clientSignature.isPending ? (
                  <p className="text-[12.5px] text-outline">Buscando su firma...</p>
                ) : savedSignature ? (
                  <>
                    <div className="mb-2 rounded bg-white p-2">
                      <img src={savedSignature.image} alt={`Firma guardada de ${savedSignature.name}`} className="mx-auto max-h-16 max-w-full" />
                    </div>
                    <p className="mb-2 text-[12.5px] text-on-surface-variant">
                      {savedSignature.name} firmó el {new Date(savedSignature.signedAt).toLocaleDateString("es-CU")}
                      {savedSignature.via === "CLIENT" ? " en una compra anterior" : " en este pedido"}. Autorizó usar su firma en sus garantías y facturas.
                    </p>
                    <div className="flex items-center justify-between gap-3">
                      <span className="text-[13px] font-semibold text-on-surface">Poner su firma en la garantía</span>
                      <ToggleSwitch isActive={useSignature} onToggle={() => setUseSignature((v) => !v)} label="Poner la firma del cliente en la garantía" />
                    </div>
                  </>
                ) : (
                  <p className="text-[12.5px] leading-[18px] text-on-surface-variant">
                    Este cliente todavía no firmó. La garantía saldrá sin su firma; queda guardada cuando firma su factura y se usa sola en sus próximas garantías.
                  </p>
                )}
              </div>
            </>
          )}

          {canEmail ? (
            <Input
              label="Enviar copia por email a (opcional)"
              type="email"
              value={sendTo}
              onChange={(e) => setSendTo(e.target.value)}
              placeholder="correo@ejemplo.com"
            />
          ) : !planAllowsEmail ? (
            <p className="rounded-md bg-surface-container px-3 py-2.5 text-[12.5px] leading-[18px] text-on-surface-variant">
              Tu plan no incluye enviar la {docLabel} por correo. Descárgala y mándasela al cliente por WhatsApp.
            </p>
          ) : null}
        </div>

        <div className="mt-5 flex flex-col gap-2.5">
          <div className="flex gap-2.5">
            <Button variant="outline" className="flex-1" onClick={onClose} disabled={pending}>
              Cancelar
            </Button>
            <Button variant="outline" className="flex-1" disabled={!canGenerate || pending} onClick={() => download.mutate()}>
              <Download className="h-4 w-4" /> {download.isPending ? "Generando..." : "Descargar PDF"}
            </Button>
          </div>
          {canEmail && (
            <Button disabled={!canGenerate || !sendTo.trim() || pending} onClick={() => sendEmail.mutate()}>
              <Mail className="h-4 w-4" /> {sendEmail.isPending ? "Enviando..." : "Enviar por email"}
            </Button>
          )}
        </div>
      </div>

      <UnsavedChangesModal
        open={dirtyModal.confirming}
        saving={dirtyModal.saving}
        onSave={canGenerate ? dirtyModal.handleSaveAndClose : undefined}
        onDiscard={dirtyModal.handleDiscard}
        onCancel={dirtyModal.handleKeepEditing}
      />
    </div>
  );
}
