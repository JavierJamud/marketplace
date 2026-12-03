import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useLocation, useNavigate, useOutletContext, useParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, CheckCircle2, Download, Eye, FilePlus2, Minus, Plus, Trash2 } from "lucide-react";
import toast from "../../lib/toast.jsx";
import { api, getErrorMessage } from "../../lib/api.js";
import { Button } from "../../components/ui/Button.jsx";
import { Input } from "../../components/ui/Input.jsx";
import { Select } from "../../components/ui/Select.jsx";
import { PanelSkeleton } from "../../components/ui/Skeleton.jsx";
import ToggleSwitch from "../../components/admin/ToggleSwitch.jsx";
import { useUnsavedGuard } from "../../lib/unsavedGuard.jsx";
import { currencyCodesFor, currencyLabel } from "../../lib/catalog.js";
import { computeInvoice, lineAmount } from "../../lib/invoiceMath.js";
import { InvoiceDetail } from "../../components/vendor/invoices/InvoiceDetail.jsx";
import { PdfModal } from "../../components/vendor/invoices/PdfModal.jsx";
import { SignatureModal } from "../../components/vendor/invoices/SignatureModal.jsx";
import { RemoteSignaturePanel } from "../../components/vendor/invoices/RemoteSignaturePanel.jsx";
import { DeliveryWizard } from "../../components/vendor/invoices/DeliveryWizard.jsx";
import { ProductPicker } from "../../components/vendor/invoices/ProductPicker.jsx";
import { EmailSend, WhatsAppSend } from "../../components/vendor/invoices/SendInvoice.jsx";
import { FRESH, INVOICES_KEY, INVOICE_SETTINGS_KEY, fetchInvoicePdf, invoiceFileName, money, saveBlob, todayInCuba, totalsLabel } from "../../lib/invoices.js";
import { ABOVE_FLOATING_BUTTONS } from "../../lib/floatingButtons.js";

const card = "rounded-2xl border border-surface-container-high bg-surface-container-lowest p-4 sm:p-5";
const area = "w-full rounded-xl border border-outline-variant bg-surface-container-lowest p-3 text-body-md text-on-surface outline-none focus:border-tertiary-accent";
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const num = (v) => {
  const n = Number(String(v ?? "").replace(",", ".").trim());
  return Number.isFinite(n) ? n : 0;
};
const serialList = (text) => String(text ?? "").split(/[\n,;]+/).map((s) => s.trim()).filter(Boolean);
let keys = 0;
const newKey = () => `l${(keys += 1)}`;

const lineFrom = (i) => ({
  key: newKey(),
  productId: i.productId ?? null,
  code: i.code ?? "",
  description: i.description ?? "",
  unit: i.unit ?? "U",
  quantity: String(i.quantity ?? 1),
  price: i.price === undefined || i.price === null ? "" : String(i.price),
  currency: i.currency,
  size: i.size ?? "",
  sizes: i.sizes ?? [],
  serials: (i.serials ?? []).join("\n"),
});

// El formulario al abrirlo: factura nueva, borrador de un pedido o una factura que se edita.
function initialForm({ settings, source, editing }) {
  const s = settings.settings;
  const src = source ?? {};
  const client = Object.fromEntries(["name", "idNumber", "kind", "address", "phone", "email", "contractNumber"].map((f) => [f, src.client?.[f] ?? ""]));
  const payment = editing
    ? { method: "", terms: "", bankDetails: "", notes: "", ...Object.fromEntries(Object.entries(src.payment ?? {}).map(([k, v]) => [k, v ?? ""])) }
    : { method: src.payment?.method ?? "", terms: s.paymentTerms ?? "", bankDetails: s.bankDetails ?? "", notes: s.notes ?? "" };
  const delivery = Object.fromEntries(["deliveredByName", "deliveredById", "deliveredByPhone", "deliveredByRole", "receivedByName", "receivedById", "receivedByPhone", "receivedByRole"].map((f) => [f, src.delivery?.[f] ?? ""]));
  const canSaved = settings.permissions.useSignature;
  // Con su propia firma registrada, el usuario del equipo firma con ella (también al editar: quien modifica responde por la factura).
  const ownSig = settings.permissions.ownSignature;
  const signatureMode = ownSig ? "SAVED" : editing ? (src.signed && canSaved ? "KEEP" : "NONE") : settings.hasSignature && canSaved ? "SAVED" : "NONE";
  return {
    client,
    items: (src.items ?? []).map(lineFrom),
    adjustments: (src.adjustments ?? []).map((a) => ({ key: newKey(), kind: a.kind, label: a.label, mode: a.mode, value: String(a.value), currency: a.currency ?? settings.store.currency })),
    payment,
    delivery,
    issueDate: editing ? String(src.issueDate).slice(0, 10) : todayInCuba(),
    pointId: src.pointId ?? settings.points.find((p) => p.isMain)?.id ?? "",
    deductStock: editing ? !!src.stockDeducted : false,
    // Datos personales del responsable: lo que tenía la factura, o lo que decide la tienda (por defecto, sí).
    showOwnerData: (editing ? src.showOwnerData : null) ?? s.showOwnerData !== false,
    signature: { mode: signatureMode, data: null, save: false, signerName: (editing ? src.signerName : s.signerName) ?? "", signerRole: (editing ? src.signerRole : s.signerRole) ?? "" },
    // La firma del cliente es solo de esta factura: la dibuja en el teléfono al emitir.
    clientSignature: { mode: editing && src.clientSigned ? "KEEP" : "NONE", data: null, requestId: null, snapshot: null, email: "" },
    // Firma de quien entrega: llega por un enlace a su correo (no es la del dueño).
    delivererSignature: { mode: editing && src.delivererSigned ? "KEEP" : "NONE", requestId: null, snapshot: null, email: "" },
  };
}

function EditorForm({ settings, source, existing, orderId, orderCode }) {
  const { vendor } = useOutletContext();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const editing = !!existing;
  const fromOrder = !!orderId;
  const { permissions, store, points, staffPoint, emailAllowed } = settings;
  const initial = useRef(null);
  if (!initial.current) initial.current = initialForm({ settings, source, editing });
  const [form, setForm] = useState(initial.current);
  const [picking, setPicking] = useState(false);
  const [previewing, setPreviewing] = useState(false);
  const [signing, setSigning] = useState(false);
  const [clientSigning, setClientSigning] = useState(false);
  // Cómo firma el cliente: aquí mismo (en este dispositivo) o a distancia (enlace al correo).
  const [signHow, setSignHow] = useState("here");
  const [sendEmail, setSendEmail] = useState(emailAllowed);
  const [sendWhatsApp, setSendWhatsApp] = useState(false);
  const [clientSearch, setClientSearch] = useState(false);
  const [wizard, setWizard] = useState(false);
  // Quién entrega, elegido del equipo (índice en settings.team) o "" para escribir a otra persona.
  const [delivererPick, setDelivererPick] = useState("");
  const team = settings.team ?? [];
  const delivererEmail = delivererPick !== "" ? team[Number(delivererPick)]?.email ?? "" : "";
  const pickDeliverer = (value) => {
    setDelivererPick(value);
    const t = value === "" ? null : team[Number(value)];
    if (t) set({ delivery: { ...form.delivery, deliveredByName: t.name, deliveredByRole: t.role }, delivererSignature: { mode: "NONE", requestId: null, snapshot: null, email: "" } });
  };
  const [done, setDone] = useState(null);
  const [leaveTo, setLeaveTo] = useState(null);

  const dirty = !done && !leaveTo && JSON.stringify(form) !== JSON.stringify(initial.current);
  useUnsavedGuard(dirty);
  useEffect(() => {
    if (leaveTo) navigate(leaveTo);
  }, [leaveTo, navigate]);

  const set = (patch) => setForm((f) => ({ ...f, ...patch }));
  const setIn = (group, field) => (e) => set({ [group]: { ...form[group], [field]: e.target.value } });
  const setLine = (key, patch) => setForm((f) => ({ ...f, items: f.items.map((i) => (i.key === key ? { ...i, ...patch } : i)) }));
  const setAdj = (key, patch) => setForm((f) => ({ ...f, adjustments: f.adjustments.map((a) => (a.key === key ? { ...a, ...patch } : a)) }));
  const defaultCurrency = form.items[0]?.currency ?? store.currency ?? "CUP";
  const addLine = (item) => setForm((f) => ({ ...f, items: [...f.items, lineFrom(item)] }));
  const addProduct = (p) => addLine({ productId: p.id, code: p.code, description: p.name, quantity: 1, price: p.price, currency: p.currency, sizes: p.sizes });
  const addAdjustment = (kind) => set({ adjustments: [...form.adjustments, { key: newKey(), kind, label: "", mode: "FIXED", value: "", currency: defaultCurrency }] });

  const clients = useQuery({
    queryKey: [...INVOICES_KEY, "clients", form.client.name],
    queryFn: async () => (await api.get("/vendor-invoices/clients", { params: { q: form.client.name || undefined } })).data.clients,
    enabled: clientSearch,
  });
  // Firma que este cliente ya dio a la tienda (la guardó al firmar otra compra): se puede usar sin pedírsela otra vez.
  const clientIdForSignature = form.client.idNumber.trim();
  const savedSignature = useQuery({
    queryKey: [...INVOICES_KEY, "client-signature", clientIdForSignature.toUpperCase()],
    queryFn: async () => (await api.get("/vendor-invoices/client-signature", { params: { idNumber: clientIdForSignature } })).data.signature,
    enabled: clientIdForSignature.length >= 5,
    staleTime: 30_000,
  });
  const saved = clientIdForSignature.length >= 5 ? savedSignature.data ?? null : null;
  useEffect(() => {
    // Si cambia el cliente y su firma guardada ya no existe, se vuelve a pedir.
    if (form.clientSignature.mode === "SAVED" && !savedSignature.isFetching && !saved) set({ clientSignature: { mode: "NONE", data: null, requestId: null, snapshot: null, email: "" } });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [saved, savedSignature.isFetching]);

  // El cliente pidió que se quite su firma: solo el dueño la borra (las facturas ya emitidas no cambian).
  const forgetSignature = useMutation({
    mutationFn: async () => (await api.delete("/vendor-invoices/client-signature", { params: { idNumber: clientIdForSignature } })).data,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: [...INVOICES_KEY, "client-signature"] });
      queryClient.invalidateQueries({ queryKey: ["client-signatures"] });
      toast.success("Firma borrada.", "El cliente tendrá que firmar de nuevo.");
    },
    onError: (err) => toast.error(err.response?.data?.error ?? "No se pudo borrar la firma."),
  });
  const useClient = (c) => {
    set({ client: Object.fromEntries(Object.keys(form.client).map((f) => [f, c[f] ?? ""])) });
    setClientSearch(false);
  };

  // ---- cuentas en vivo
  const lines = form.items.map((i) => ({ ...i, quantity: num(i.quantity), price: num(i.price) }));
  const adjustments = form.adjustments.map((a) => ({ kind: a.kind, label: a.label.trim() || (a.kind === "DISCOUNT" ? "Descuento" : "Cargo"), mode: a.mode, value: num(a.value), currency: a.mode === "FIXED" ? a.currency : null }));
  const computed = useMemo(() => computeInvoice(lines.filter((i) => i.quantity > 0), adjustments), [JSON.stringify(lines), JSON.stringify(adjustments)]); // eslint-disable-line react-hooks/exhaustive-deps

  const catalogLines = form.items.filter((i) => i.productId);
  const canDeduct = !fromOrder && catalogLines.length > 0;
  const deducting = canDeduct && form.deductStock;

  // Qué falta para emitir, con el campo al que lleva cada aviso.
  const missing = [
    !store.address && ["inv-top", "Dirección de la empresa (en Datos y firma)"],
    permissions.requireClientSignature && form.clientSignature.mode === "NONE" && ["inv-client-signature", "Firma del cliente"],
    !form.client.name.trim() && ["inv-client-name", "Nombre del cliente"],
    !form.client.idNumber.trim() && ["inv-client-id", "Identificación del cliente"],
    form.client.email.trim() && !EMAIL.test(form.client.email.trim()) && ["inv-client-email", "Correo del cliente válido"],
    form.items.length === 0 && ["inv-add", "Al menos un producto"],
    ...form.items.flatMap((i, n) => [
      !i.description.trim() && [`inv-${i.key}-desc`, `Descripción del producto ${n + 1}`],
      !(num(i.quantity) > 0) && [`inv-${i.key}-qty`, `Cantidad del producto ${n + 1}`],
      (String(i.price).trim() === "" || num(i.price) < 0) && [`inv-${i.key}-price`, `Precio del producto ${n + 1}`],
      deducting && i.productId && i.sizes.length > 0 && !i.size && [`inv-${i.key}-size`, `Talla del producto ${n + 1}`],
      serialList(i.serials).length > Math.ceil(num(i.quantity)) && [`inv-${i.key}-serials`, `Sobran números de serie en el producto ${n + 1}`],
    ]),
    ...form.adjustments.flatMap((a) => [
      !a.label.trim() && [`inv-${a.key}-label`, `Nombre del ${a.kind === "DISCOUNT" ? "descuento" : "cargo"}`],
      !(num(a.value) > 0) && [`inv-${a.key}-value`, `Valor del ${a.kind === "DISCOUNT" ? "descuento" : "cargo"}`],
    ]),
    ...computed.errors.map((text) => ["inv-adjustments", text]),
  ].filter(Boolean);
  const ready = missing.length === 0;
  const goTo = (id) => {
    const box = document.getElementById(id);
    const field = box?.matches("input, select, textarea, button") ? box : box?.querySelector("input, select, textarea, button");
    (field ?? box)?.scrollIntoView({ block: "center" });
    field?.focus({ preventScroll: true });
  };

  const payload = () => ({
    orderId: orderId ?? undefined,
    pointId: fromOrder ? undefined : form.pointId || undefined,
    issueDate: form.issueDate || undefined,
    version: existing?.version,
    client: Object.fromEntries(Object.entries(form.client).map(([k, v]) => [k, v.trim()])),
    items: form.items.map((i) => ({ productId: i.productId, code: i.code, description: i.description.trim(), unit: i.unit, quantity: num(i.quantity), price: num(i.price), currency: i.currency, size: i.size || null, serials: serialList(i.serials) })),
    adjustments,
    payment: form.payment,
    delivery: form.delivery,
    signature: form.signature.mode === "DRAWN" ? form.signature : { mode: form.signature.mode, signerName: form.signature.signerName, signerRole: form.signature.signerRole },
    clientSignature: form.clientSignature.mode === "DRAWN" ? { mode: "DRAWN", data: form.clientSignature.data } : form.clientSignature.mode === "REMOTE" ? { mode: "REMOTE", requestId: form.clientSignature.requestId } : { mode: form.clientSignature.mode },
    deductStock: deducting,
    delivererSignature:
      form.delivererSignature.mode === "REMOTE" ? { mode: "REMOTE", requestId: form.delivererSignature.requestId }
      : form.delivererSignature.mode === "DRAWN" && form.delivererSignature.data ? { mode: "DRAWN", data: form.delivererSignature.data }
      : { mode: form.delivererSignature.mode === "KEEP" ? "KEEP" : "NONE" },
    // Solo el dueño lo decide; para el resto vale lo de la tienda.
    showOwnerData: permissions.owner ? form.showOwnerData : undefined,
  });

  const submit = useMutation({
    mutationFn: async () => (editing ? await api.patch(`/vendor-invoices/${existing.id}`, payload()) : await api.post("/vendor-invoices", payload())).data.invoice,
    onSuccess: async (invoice) => {
      queryClient.invalidateQueries({ queryKey: INVOICES_KEY });
      queryClient.invalidateQueries({ queryKey: ["my-products"] });
      queryClient.invalidateQueries({ queryKey: ["my-orders"] });
      queryClient.invalidateQueries({ queryKey: INVOICE_SETTINGS_KEY });
      if (editing) {
        toast.success("Cambios guardados.", `Factura ${invoice.number}.`);
        setLeaveTo(fromOrder && source.orderRoute ? `/vendedor/pedidos/factura/${orderId}` : `/vendedor/facturas?ver=${invoice.id}`);
        return;
      }
      // Correo: lo normal. Sale solo si está encendido y el cliente tiene correo.
      let email = null;
      if (emailAllowed && sendEmail && invoice.clientEmail) {
        email = await api.post(`/vendor-invoices/${invoice.id}/email`, { to: invoice.clientEmail }).then(
          () => ({ to: invoice.clientEmail }),
          async (err) => ({ error: await getErrorMessage(err, "No se pudo enviar el correo.") }),
        );
      }
      setDone({ invoice, email, whatsapp: sendWhatsApp });
      window.scrollTo(0, 0);
    },
    onError: async (err) => {
      const other = err.response?.data?.details?.invoiceId;
      toast.error(await getErrorMessage(err, "No se pudo guardar la factura."));
      // Cambió algo que el cliente había firmado (o falta su firma): se la pide otra vez.
      if (err.response?.data?.details?.reason === "CLIENT_SIGNATURE_REQUIRED") {
        set({ clientSignature: { mode: "NONE", data: null } });
        setClientSigning(true);
      }
      if (other) queryClient.invalidateQueries({ queryKey: INVOICES_KEY });
    },
  });

  const back = fromOrder && source?.orderRoute ? "/vendedor/pedidos" : "/vendedor/facturas";

  if (done) return <Issued done={done} storeName={vendor.companyName} emailAllowed={emailAllowed} back={back} backLabel={fromOrder && source?.orderRoute ? "Volver a Pedidos" : "Volver a Facturas"} />;

  const currencies = (current) => currencyCodesFor(current);
  const sig = form.signature;
  const signatureImage = sig.mode === "DRAWN" ? sig.data : sig.mode === "SAVED" ? settings.signature : sig.mode === "KEEP" ? source?.signature : null;

  const summary = (
    <section className={card} aria-labelledby="inv-summary">
      <h2 id="inv-summary" className="mb-2 text-[16px] font-bold text-on-surface">Resumen</h2>
      {computed.totals.length === 0 && <p className="text-body-md text-on-surface-variant">Agrega productos para ver el total.</p>}
      <div className="space-y-3" aria-live="polite">
        {computed.totals.map((t) => (
          <div key={t.currency}>
            <p className="flex justify-between gap-3 text-[13px] text-on-surface-variant"><span>Subtotal</span><span>{money(t.subtotal, t.currency)}</span></p>
            {t.lines.map((l, i) => (
              <p key={i} className="flex justify-between gap-3 text-[13px] text-on-surface-variant">
                <span className="min-w-0 break-words">{l.label}{l.percent ? ` (${l.percent} %)` : ""}</span>
                <span className="flex-shrink-0">{l.kind === "DISCOUNT" ? "-" : "+"}{money(l.amount, t.currency)}</span>
              </p>
            ))}
            <p className="flex justify-between gap-3 border-t border-surface-container-high pt-1 text-[17px] font-extrabold text-on-surface"><span>Total {currencyLabel(t.currency)}</span><span data-testid={`total-${t.currency}`}>{money(t.total, t.currency)}</span></p>
          </div>
        ))}
      </div>

      {!editing && (
        <div className="mt-3 space-y-1 border-t border-surface-container-high pt-3">
          <p className="text-[12px] font-bold uppercase tracking-wide text-on-surface-variant">Al emitir</p>
          {emailAllowed ? (
            <div className="flex items-center justify-between gap-3">
              <span className="min-w-0">
                <span className="block text-[13.5px] font-semibold text-on-surface">Enviar por correo</span>
                <span className="block break-words text-[12px] text-outline">{form.client.email.trim() ? `A ${form.client.email.trim()}` : "Escribe el correo del cliente para enviarla."}</span>
              </span>
              <ToggleSwitch isActive={sendEmail} onToggle={() => setSendEmail((v) => !v)} label="Enviar por correo" />
            </div>
          ) : (
            <p className="text-[12px] text-outline">Tu plan no incluye enviarla por correo.</p>
          )}
          <div className="flex items-center justify-between gap-3">
            <span className="min-w-0">
              <span className="block text-[13.5px] font-semibold text-on-surface">Enviar por WhatsApp</span>
              <span className="block text-[12px] text-outline">Sale desde tu WhatsApp, al terminar.</span>
            </span>
            <ToggleSwitch isActive={sendWhatsApp} onToggle={() => setSendWhatsApp((v) => !v)} label="Enviar por WhatsApp" />
          </div>
        </div>
      )}

      <div className="mt-3 flex flex-col gap-2">
        <Button type="button" variant="outline" disabled={!ready} onClick={() => setPreviewing(true)}>
          <Eye className="h-4 w-4" aria-hidden="true" /> Vista previa
        </Button>
        <Button type="button" disabled={!ready || submit.isPending} aria-describedby={ready ? undefined : "inv-missing"} onClick={() => submit.mutate()}>
          <CheckCircle2 className="h-4 w-4" aria-hidden="true" /> {submit.isPending ? (editing ? "Guardando..." : "Emitiendo...") : editing ? "Guardar cambios" : "Emitir factura"}
        </Button>
      </div>
      {!ready && (
        <div id="inv-missing" className="mt-3">
          <p className="text-[13px] text-on-surface-variant">Para {editing ? "guardar" : "emitir"} falta:</p>
          <ul className="mt-1.5 flex flex-wrap gap-2">
            {missing.slice(0, 8).map(([id, text]) => (
              <li key={`${id}-${text}`}>
                <button type="button" onClick={() => goTo(id)} className="min-h-11 rounded-full border border-outline-variant px-3 text-left text-[12.5px] font-semibold text-on-surface hover:border-tertiary-accent">{text}</button>
              </li>
            ))}
          </ul>
          {missing.length > 8 && <p className="mt-1 text-[12px] text-outline">Y {missing.length - 8} más.</p>}
        </div>
      )}
    </section>
  );

  return (
    <div id="inv-top">
      <Link to={back} className="mb-2 inline-flex min-h-11 items-center gap-1.5 text-[13px] font-semibold text-tertiary-accent">
        <ArrowLeft className="h-4 w-4" aria-hidden="true" /> {back === "/vendedor/pedidos" ? "Pedidos" : "Facturas"}
      </Link>
      <h1 className="mb-1 break-words font-display text-[22px] font-extrabold leading-tight tracking-tight text-on-surface sm:text-[26px]">
        {editing ? `Editar ${existing.number}` : "Nueva factura"}
      </h1>
      <p className="mb-4 text-[13px] text-outline">
        {fromOrder ? `Del pedido ${orderCode}. Revisa los datos antes de ${editing ? "guardar" : "emitir"}.` : "Sin pedido: escribe el cliente y agrega lo que vendiste."}
      </p>

      <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-[minmax(0,1fr)_340px]">
        <div className="flex min-w-0 flex-col gap-4">
          <section className={card} aria-labelledby="inv-client">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <h2 id="inv-client" className="text-[16px] font-bold text-on-surface">Cliente</h2>
              <button type="button" onClick={() => setClientSearch((v) => !v)} aria-expanded={clientSearch} className="min-h-11 rounded-full border border-outline-variant px-3.5 text-[12.5px] font-bold text-on-surface">
                {clientSearch ? "Cerrar" : "Usar un cliente anterior"}
              </button>
            </div>
            {clientSearch && (
              <div className="mb-3 rounded-xl bg-surface-container p-2">
                {clients.isPending && <p className="px-1 py-2 text-[13px] text-on-surface-variant">Buscando...</p>}
                {clients.data?.length === 0 && <p className="px-1 py-2 text-[13px] text-on-surface-variant">{form.client.name ? "Ninguno coincide con ese nombre." : "Todavía no has facturado a nadie."}</p>}
                <ul>
                  {clients.data?.map((c) => (
                    <li key={c.idNumber}>
                      <button type="button" onClick={() => useClient(c)} className="block min-h-11 w-full rounded-lg px-2 py-1.5 text-left hover:bg-surface-container-lowest">
                        <span className="block break-words text-[13.5px] font-semibold text-on-surface">{c.name}</span>
                        <span className="block text-[12px] text-outline">{c.idNumber}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            )}
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <Input id="inv-client-name" label="Nombre o razón social" required maxLength={120} value={form.client.name} onChange={setIn("client", "name")} />
              <Input id="inv-client-id" label="Carné, pasaporte o NIT" required maxLength={40} value={form.client.idNumber} onChange={setIn("client", "idNumber")} />
              <Input label="Teléfono" type="tel" inputMode="tel" maxLength={30} value={form.client.phone} onChange={setIn("client", "phone")} placeholder="+53 5..." />
              <Input id="inv-client-email" label="Correo" type="email" maxLength={254} value={form.client.email} onChange={setIn("client", "email")} />
              <Input label="Domicilio" maxLength={300} value={form.client.address} onChange={setIn("client", "address")} />
              <Input label="Tipo de cliente" maxLength={80} value={form.client.kind} onChange={setIn("client", "kind")} placeholder="Ej.: Mipyme, trabajador por cuenta propia" />
              <Input label="N.º de contrato con este cliente" maxLength={60} value={form.client.contractNumber} onChange={setIn("client", "contractNumber")} />
              <Input label="Fecha de la factura" type="date" max={todayInCuba()} value={form.issueDate} onChange={(e) => set({ issueDate: e.target.value })} />
            </div>
          </section>

          <section className={card} aria-labelledby="inv-items">
            <h2 id="inv-items" className="mb-3 text-[16px] font-bold text-on-surface">Productos y servicios</h2>
            {!fromOrder && points.length > 1 && (
              <div className="mb-3 max-w-sm">
                <Select label="Punto de venta" value={form.pointId} onChange={(e) => set({ pointId: e.target.value })}>
                  {points.map((p) => (
                    <option key={p.id} value={p.id}>{p.name}{p.isMain ? " (principal)" : ""}</option>
                  ))}
                </Select>
                <p className="mt-1 text-[12px] text-outline">Los productos que agregues traen el precio y las existencias de ese punto.</p>
              </div>
            )}
            {staffPoint && !fromOrder && <p className="mb-3 text-[13px] text-on-surface-variant">Facturas desde <strong className="text-on-surface">{staffPoint.name}</strong>, tu punto de venta.</p>}
            <ol className="flex flex-col gap-3">
              {form.items.map((i, n) => {
                const serials = serialList(i.serials);
                return (
                  <li key={i.key} className="rounded-xl border border-surface-container-high p-3">
                    <div className="mb-2 flex items-center justify-between gap-2">
                      <span className="text-[12px] font-bold uppercase tracking-wide text-on-surface-variant">Producto {n + 1}{i.productId ? " · de tu tienda" : ""}</span>
                      <button type="button" onClick={() => set({ items: form.items.filter((x) => x.key !== i.key) })} aria-label={`Quitar el producto ${n + 1}`} className="flex h-11 w-11 items-center justify-center rounded-lg text-error hover:bg-error/5">
                        <Trash2 className="h-4 w-4" aria-hidden="true" />
                      </button>
                    </div>
                    <Input id={`inv-${i.key}-desc`} label="Descripción" required maxLength={600} value={i.description} onChange={(e) => setLine(i.key, { description: e.target.value })} />
                    <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-5">
                      <Input id={`inv-${i.key}-qty`} label="Cantidad" required inputMode="decimal" value={i.quantity} onChange={(e) => setLine(i.key, { quantity: e.target.value.replace(/[^0-9.,]/g, "") })} />
                      <Input label="Unidad" maxLength={12} value={i.unit} onChange={(e) => setLine(i.key, { unit: e.target.value })} />
                      <Input id={`inv-${i.key}-price`} label="Precio" required inputMode="decimal" value={i.price} onChange={(e) => setLine(i.key, { price: e.target.value.replace(/[^0-9.,]/g, "") })} />
                      <Select label="Moneda" value={i.currency} onChange={(e) => setLine(i.key, { currency: e.target.value })}>
                        {currencies(i.currency).map((c) => (
                          <option key={c} value={c}>{currencyLabel(c)}</option>
                        ))}
                      </Select>
                      <Input label="Código" maxLength={60} className="col-span-2 sm:col-span-1" value={i.code} onChange={(e) => setLine(i.key, { code: e.target.value })} />
                    </div>
                    {(i.sizes.length > 0 || i.size) && (
                      <div className="mt-2 max-w-[220px]">
                        {i.sizes.length > 0 ? (
                          <Select id={`inv-${i.key}-size`} label="Talla" value={i.size} onChange={(e) => setLine(i.key, { size: e.target.value })}>
                            <option value="">Sin especificar</option>
                            {i.sizes.map((s) => (
                              <option key={s} value={s}>{s}</option>
                            ))}
                          </Select>
                        ) : (
                          <p className="text-[13px] text-on-surface-variant">Talla: {i.size}</p>
                        )}
                      </div>
                    )}
                    <details className="mt-1" open={serials.length > 0 || undefined}>
                      <summary className="flex min-h-11 cursor-pointer items-center text-[13px] font-semibold text-tertiary-accent">
                        Números de serie{serials.length ? ` (${serials.length} de ${Math.ceil(num(i.quantity))})` : " (opcional)"}
                      </summary>
                      <textarea id={`inv-${i.key}-serials`} aria-label={`Números de serie del producto ${n + 1}`} rows={Math.min(6, Math.max(2, serials.length + 1))} className={`${area} font-mono text-[13px]`} placeholder="Uno por línea. Puedes escanearlos o pegar la lista." value={i.serials} onChange={(e) => setLine(i.key, { serials: e.target.value })} />
                    </details>
                    <p className="text-right text-[13.5px] font-bold text-on-surface">{money(lineAmount({ quantity: num(i.quantity), price: num(i.price) }), i.currency)}</p>
                  </li>
                );
              })}
            </ol>
            <div id="inv-add" className="mt-3 flex flex-wrap gap-2">
              <Button type="button" variant="outline" onClick={() => setPicking(true)} disabled={!permissions.manual && !fromOrder}>
                <Plus className="h-4 w-4" aria-hidden="true" /> De mi tienda
              </Button>
              <Button type="button" variant="outline" onClick={() => addLine({ quantity: 1, price: "", currency: defaultCurrency })}>
                <FilePlus2 className="h-4 w-4" aria-hidden="true" /> Escrito a mano
              </Button>
            </div>
            {canDeduct && (
              <div className="mt-3 flex items-center justify-between gap-3 border-t border-surface-container-high pt-3">
                <span className="min-w-0">
                  <span className="block text-[13.5px] font-semibold text-on-surface">Descontar del inventario</span>
                  <span className="block text-[12px] text-outline">Resta lo vendido de tus existencias. Si eliminas la factura, vuelve.</span>
                </span>
                <ToggleSwitch isActive={form.deductStock} onToggle={() => set({ deductStock: !form.deductStock })} label="Descontar del inventario" />
              </div>
            )}
          </section>

          <section id="inv-adjustments" className={card} aria-labelledby="inv-adj">
            <h2 id="inv-adj" className="mb-1 text-[16px] font-bold text-on-surface">Cargos extra y descuentos</h2>
            <p className="mb-3 text-[12.5px] text-outline">Un porcentaje se aplica sobre cada moneda. Los cargos se calculan después de los descuentos.</p>
            <ul className="flex flex-col gap-3">
              {form.adjustments.map((a) => {
                const kind = a.kind === "DISCOUNT" ? "Descuento" : "Cargo";
                return (
                  <li key={a.key} className="rounded-xl border border-surface-container-high p-3">
                    <div className="mb-2 flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 text-[12px] font-bold uppercase tracking-wide text-on-surface-variant">
                        {a.kind === "DISCOUNT" ? <Minus className="h-3.5 w-3.5" aria-hidden="true" /> : <Plus className="h-3.5 w-3.5" aria-hidden="true" />} {kind}
                      </span>
                      <button type="button" onClick={() => set({ adjustments: form.adjustments.filter((x) => x.key !== a.key) })} aria-label={`Quitar ${kind.toLowerCase()}`} className="flex h-11 w-11 items-center justify-center rounded-lg text-error hover:bg-error/5">
                        <Trash2 className="h-4 w-4" aria-hidden="true" />
                      </button>
                    </div>
                    <Input id={`inv-${a.key}-label`} label="Concepto" required maxLength={80} value={a.label} onChange={(e) => setAdj(a.key, { label: e.target.value })} placeholder={a.kind === "DISCOUNT" ? "Ej.: Descuento por cantidad" : "Ej.: Transporte, instalación"} />
                    <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-3">
                      <Select label="Cómo" value={a.mode} onChange={(e) => setAdj(a.key, { mode: e.target.value })}>
                        <option value="FIXED">Monto fijo</option>
                        <option value="PERCENT">Porcentaje</option>
                      </Select>
                      <Input id={`inv-${a.key}-value`} label={a.mode === "PERCENT" ? "Por ciento" : "Monto"} required inputMode="decimal" value={a.value} onChange={(e) => setAdj(a.key, { value: e.target.value.replace(/[^0-9.,]/g, "") })} />
                      {a.mode === "FIXED" && (
                        <Select label="Moneda" value={a.currency} onChange={(e) => setAdj(a.key, { currency: e.target.value })}>
                          {currencies(a.currency).map((c) => (
                            <option key={c} value={c}>{currencyLabel(c)}</option>
                          ))}
                        </Select>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
            <div className="mt-3 flex flex-wrap gap-2">
              <Button type="button" variant="outline" onClick={() => addAdjustment("CHARGE")}><Plus className="h-4 w-4" aria-hidden="true" /> Cargo extra</Button>
              <Button type="button" variant="outline" onClick={() => addAdjustment("DISCOUNT")}><Minus className="h-4 w-4" aria-hidden="true" /> Descuento</Button>
            </div>
          </section>

          <section className={card} aria-labelledby="inv-payment">
            <h2 id="inv-payment" className="mb-3 text-[16px] font-bold text-on-surface">Pago</h2>
            <div className="flex flex-col gap-3">
              <Input label="Forma de pago" maxLength={80} value={form.payment.method} onChange={setIn("payment", "method")} placeholder="Ej.: Transferencia bancaria" />
              {[["terms", "Términos de pago", 2, 600], ["bankDetails", "Información bancaria", 3, 1000], ["notes", "Observaciones", 2, 1000]].map(([field, label, rows, max]) => (
                <label key={field} className="block">
                  <span className="mb-1 block text-label-md text-on-surface-variant">{label}</span>
                  <textarea rows={rows} maxLength={max} className={area} value={form.payment[field]} onChange={setIn("payment", field)} />
                </label>
              ))}
            </div>
          </section>

          <details className={card} open={Object.values(form.delivery).some(Boolean) || undefined}>
            <summary className="flex min-h-11 cursor-pointer items-center text-[16px] font-bold text-on-surface">Quién entrega y quién recibe (opcional)</summary>
            <p className="mb-3 text-[12.5px] text-outline">Salen en la factura con su línea de firma. Quien entrega puede firmar aquí mismo o desde un enlace que le llega al correo.</p>
            <div className="mb-3 rounded-xl border border-tertiary-accent/30 bg-tertiary-accent/[0.06] p-3">
              <p className="text-[13px] font-bold text-on-surface">Firmar la entrega ahora, paso a paso</p>
              <p className="mb-2 text-[12.5px] text-on-surface-variant">Primero los datos y la firma de quien entrega y después los de quien recibe. Pásale el teléfono a cada persona.</p>
              <Button type="button" variant="outline" onClick={() => setWizard(true)}>Empezar</Button>
            </div>
            <fieldset className="mb-3">
              <legend className="mb-1.5 text-[13px] font-bold text-on-surface">Entrega</legend>
              {team.length > 0 && (
                <div className="mb-2">
                  <Select label="Quién entrega" value={delivererPick} onChange={(e) => pickDeliverer(e.target.value)}>
                    <option value="">Escribir a otra persona</option>
                    {team.map((t, n) => (
                      <option key={`${t.email}-${n}`} value={n}>{t.name} · {t.role}</option>
                    ))}
                  </Select>
                </div>
              )}
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <Input label="Nombre" maxLength={100} value={form.delivery.deliveredByName} onChange={setIn("delivery", "deliveredByName")} />
                <Input label="Carné, pasaporte o ID" maxLength={40} value={form.delivery.deliveredById} onChange={setIn("delivery", "deliveredById")} />
                <Input label="Teléfono" type="tel" inputMode="tel" maxLength={30} value={form.delivery.deliveredByPhone} onChange={setIn("delivery", "deliveredByPhone")} />
                <Input label="Cargo" maxLength={60} value={form.delivery.deliveredByRole} onChange={setIn("delivery", "deliveredByRole")} />
              </div>
              {(orderId ?? existing?.orderId) && (
                <div className="mt-3 rounded-xl border border-surface-container-high bg-surface-container/40 p-3">
                  <p className="text-[13px] font-bold text-on-surface">Firma de quien entrega (opcional)</p>
                  <p className="mb-2 text-[12.5px] text-on-surface-variant">No se usa la firma del dueño: a quien entrega le llega un enlace a su correo para que firme él.</p>
                  {form.delivererSignature.mode === "DRAWN" && form.delivererSignature.data ? (
                    <div>
                      <div className="mb-2 rounded-lg bg-white p-2">
                        <img src={form.delivererSignature.data} alt="Firma de quien entrega" className="mx-auto max-h-20 max-w-full" />
                      </div>
                      <Button type="button" variant="outline" onClick={() => set({ delivererSignature: { mode: "NONE", requestId: null, snapshot: null, email: "" } })}>Quitar firma</Button>
                    </div>
                  ) : form.delivererSignature.mode === "KEEP" ? (
                    <div>
                      <p className="mb-2 rounded-lg bg-verified/10 px-3 py-2 text-[13px] font-semibold text-verified-dark">
                        Quien entrega ya firmó{existing?.delivererSignedAt ? ` el ${new Date(existing.delivererSignedAt).toLocaleDateString("es-CU")}` : ""}. Si cambias productos o montos, tendrá que firmar de nuevo.
                      </p>
                      <Button type="button" variant="outline" onClick={() => set({ delivererSignature: { mode: "NONE", requestId: null, snapshot: null, email: "" } })}>Pedir otra firma</Button>
                    </div>
                  ) : (
                    <RemoteSignaturePanel
                      key={delivererPick}
                      role="DELIVERER"
                      orderId={orderId ?? existing?.orderId}
                      clientName={form.delivery.deliveredByName.trim()}
                      clientEmail={delivererEmail}
                      snapshot={JSON.stringify([lines.map((l) => [l.description.trim(), l.quantity, l.price, l.currency]), adjustments])}
                      blockedReason={!form.delivery.deliveredByName.trim() ? "Primero escribe el nombre de quien entrega." : !form.client.name.trim() || form.items.length === 0 ? "Primero completa el cliente y los productos." : null}
                      requestBody={() => ({ client: payload().client, items: payload().items, adjustments: payload().adjustments })}
                      value={form.delivererSignature}
                      onChange={(next) => set({ delivererSignature: next })}
                    />
                  )}
                </div>
              )}
            </fieldset>
            <fieldset className="mb-3">
              <legend className="mb-1.5 text-[13px] font-bold text-on-surface">Recibe</legend>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                <Input label="Nombre" maxLength={100} value={form.delivery.receivedByName} onChange={setIn("delivery", "receivedByName")} />
                <Input label="Carné, pasaporte o ID" maxLength={40} value={form.delivery.receivedById} onChange={setIn("delivery", "receivedById")} />
                <Input label="Teléfono" type="tel" inputMode="tel" maxLength={30} value={form.delivery.receivedByPhone} onChange={setIn("delivery", "receivedByPhone")} />
              </div>
            </fieldset>
          </details>

          {permissions.owner && (
            <section className={card} aria-labelledby="inv-owner-data">
              <div className="flex items-start justify-between gap-3">
                <span className="min-w-0">
                  <h2 id="inv-owner-data" className="text-[16px] font-bold text-on-surface">Mis datos personales en esta factura</h2>
                  <span className="block text-[12.5px] text-outline">
                    {form.showOwnerData
                      ? "Salen tu nombre y tu carné junto a los datos de la empresa."
                      : "No salen. La factura lleva solo los datos de la empresa: nombre, dirección, número de identificación y tipo de entidad."}
                  </span>
                </span>
                <ToggleSwitch isActive={form.showOwnerData} onToggle={() => set({ showOwnerData: !form.showOwnerData })} label="Mostrar mis datos personales en esta factura" />
              </div>
            </section>
          )}

          <section className={card} aria-labelledby="inv-signature">
            <h2 id="inv-signature" className="mb-1 text-[16px] font-bold text-on-surface">Firma</h2>
            {signatureImage ? (
              <div className="mb-3 rounded-xl border border-surface-container-high bg-white p-3">
                <img src={signatureImage} alt="Firma de esta factura" className="mx-auto max-h-24 max-w-full" />
                {(sig.signerName || sig.signerRole) && <p className="mt-1 text-center text-[12.5px] text-[#44474c]">{[sig.signerName, sig.signerRole].filter(Boolean).join(", ")}</p>}
              </div>
            ) : (
              <p className="mb-3 text-body-md text-on-surface-variant">
                {permissions.useSignature
                  ? "Sin firma digital: la línea queda en blanco para firmar a mano."
                  : editing && existing.signed
                    ? "Al guardar tus cambios la factura queda sin la firma del dueño."
                    : "La línea de firma queda en blanco. Para firmar con tu nombre, registra tu firma digital una vez en tu perfil."}
              </p>
            )}
            {!permissions.owner && !permissions.ownSignature && (
              <p className="mb-3 text-[13px]">
                <Link to="/vendedor/perfil" className="font-bold text-tertiary-accent">Registrar mi firma digital</Link>
              </p>
            )}
            <div className="flex flex-wrap gap-2">
              {permissions.owner && <Button type="button" variant="outline" onClick={() => setSigning(true)}>{signatureImage ? "Firmar de nuevo" : "Firmar ahora"}</Button>}
              {permissions.useSignature && settings.hasSignature && sig.mode !== "SAVED" && (
                <Button type="button" variant="outline" onClick={() => set({ signature: { mode: "SAVED", data: null, save: false, signerName: settings.settings.signerName ?? "", signerRole: settings.settings.signerRole ?? "" } })}>Usar mi firma guardada</Button>
              )}
              {sig.mode !== "NONE" && <Button type="button" variant="outline" onClick={() => set({ signature: { ...sig, mode: "NONE", data: null } })}>Quitar firma</Button>}
            </div>
          </section>

          <section id="inv-client-signature" className={card} aria-labelledby="inv-client-sig-title">
            <h2 id="inv-client-sig-title" className="mb-1 text-[16px] font-bold text-on-surface">
              Firma del cliente {permissions.requireClientSignature && <span className="text-error">*</span>}
            </h2>
            <p className="mb-3 text-[13px] text-on-surface-variant">
              {permissions.requireClientSignature
                ? "Antes de emitir, el cliente firma en el teléfono."
                : "Opcional: el cliente puede firmar en el teléfono."}{" "}
              Al firmar, autoriza que la tienda guarde su firma y la use en las garantías de este pedido y en sus próximas facturas y garantías.
            </p>
            {saved && form.clientSignature.mode !== "KEEP" && form.clientSignature.mode !== "DRAWN" && form.clientSignature.mode !== "REMOTE" && (
              <div className="mb-3 rounded-xl border border-verified/30 bg-verified/10 p-3">
                <p className="text-[13px] font-bold text-verified-dark">
                  {saved.name} ya firmó en tu tienda el {new Date(saved.signedAt).toLocaleDateString("es-CU")}.
                </p>
                <div className="my-2 rounded-lg bg-white p-2">
                  <img src={saved.image} alt={`Firma guardada de ${saved.name}`} className="mx-auto max-h-20 max-w-full" />
                </div>
                {form.clientSignature.mode === "SAVED" ? (
                  <p className="text-[12.5px] font-semibold text-verified-dark">Esta factura saldrá con esa firma.</p>
                ) : (
                  <div className="flex flex-wrap gap-2">
                    <Button type="button" onClick={() => set({ clientSignature: { mode: "SAVED", data: null, requestId: null, snapshot: null, email: "" } })}>Usar su firma guardada</Button>
                    {permissions.owner && (
                      <Button type="button" variant="outline" className="!text-error" disabled={forgetSignature.isPending} onClick={() => forgetSignature.mutate()}>
                        {forgetSignature.isPending ? "Borrando..." : "Borrar firma guardada"}
                      </Button>
                    )}
                  </div>
                )}
              </div>
            )}
            {form.clientSignature.mode === "DRAWN" && form.clientSignature.data ? (
              <div className="mb-3 rounded-xl border border-surface-container-high bg-white p-3">
                <img src={form.clientSignature.data} alt="Firma del cliente" className="mx-auto max-h-24 max-w-full" />
              </div>
            ) : form.clientSignature.mode === "KEEP" ? (
              <p className="mb-3 rounded-lg bg-verified/10 px-3 py-2 text-[13px] font-semibold text-verified-dark">
                El cliente ya firmó{existing?.clientSignedAt ? ` el ${new Date(existing.clientSignedAt).toLocaleDateString("es-CU")}` : ""}. Si cambias productos o montos, tendrá que firmar de nuevo.
              </p>
            ) : (
              <p className="mb-3 text-[13px] text-on-surface-variant">Todavía sin firma del cliente.</p>
            )}
            {form.clientSignature.mode !== "KEEP" && form.clientSignature.mode !== "SAVED" && (
              <div role="radiogroup" aria-label="Cómo firma el cliente" className="mb-3 grid grid-cols-2 gap-2">
                {[["here", "Firma aquí", "En este dispositivo"], ["remote", "A distancia", "Enlace al correo"]].map(([id, title, text]) => (
                  <button
                    key={id}
                    type="button"
                    role="radio"
                    aria-checked={signHow === id}
                    onClick={() => setSignHow(id)}
                    className={`min-h-14 rounded-xl border-2 px-3 py-2 text-left ${signHow === id ? "border-tertiary-accent bg-tertiary-accent/10" : "border-outline-variant hover:bg-surface-container"}`}
                  >
                    <span className="block text-[14px] font-bold text-on-surface">{title}</span>
                    <span className="block text-[12px] text-on-surface-variant">{text}</span>
                  </button>
                ))}
              </div>
            )}
            {form.clientSignature.mode === "SAVED" ? (
              <div className="flex flex-wrap gap-2">
                <Button type="button" variant="outline" onClick={() => set({ clientSignature: { mode: "NONE", data: null, requestId: null, snapshot: null, email: "" } })}>Quitar firma</Button>
              </div>
            ) : signHow === "remote" && form.clientSignature.mode !== "KEEP" && form.clientSignature.mode !== "DRAWN" ? (
              <RemoteSignaturePanel
                orderId={orderId ?? existing?.orderId}
                clientName={form.client.name}
                clientEmail={form.client.email}
                snapshot={JSON.stringify([lines.map((l) => [l.description.trim(), l.quantity, l.price, l.currency]), adjustments])}
                blockedReason={!form.client.name.trim() ? "Primero escribe el nombre del cliente." : !form.client.idNumber.trim() ? "Primero escribe la identificación del cliente." : form.items.length === 0 ? "Primero agrega los productos." : null}
                requestBody={() => ({ client: payload().client, items: payload().items, adjustments: payload().adjustments })}
                value={form.clientSignature}
                onChange={(next) => set({ clientSignature: next })}
              />
            ) : (
              <div className="flex flex-wrap gap-2">
                <Button type="button" variant="outline" onClick={() => { setSignHow("here"); setClientSigning(true); }}>
                  {form.clientSignature.mode === "NONE" ? "Pedir la firma del cliente" : "Firmar de nuevo"}
                </Button>
                {form.clientSignature.mode !== "NONE" && (
                  <Button type="button" variant="outline" onClick={() => set({ clientSignature: { mode: "NONE", data: null, requestId: null, snapshot: null, email: "" } })}>Quitar firma</Button>
                )}
              </div>
            )}
          </section>
        </div>

        <div className="min-w-0 lg:sticky lg:top-4">{summary}</div>
      </div>

      {/* En el celular, el total siempre a la vista mientras se escribe. */}
      {computed.totals.length > 0 && (
        <div className={`${ABOVE_FLOATING_BUTTONS} z-10 mt-3 flex items-center justify-between gap-3 rounded-2xl bg-primary px-4 py-2.5 text-on-primary shadow-lg lg:hidden`}>
          <span className="min-w-0 break-words text-[15px] font-extrabold">{totalsLabel(computed.totals)}</span>
          <a href="#inv-summary" onClick={(e) => { e.preventDefault(); document.getElementById("inv-summary")?.scrollIntoView({ block: "start" }); }} className="flex min-h-11 flex-shrink-0 items-center rounded-full bg-white/15 px-4 text-[13px] font-bold">Ver resumen</a>
        </div>
      )}

      {picking && <ProductPicker pointId={fromOrder ? existing?.pointId ?? source?.pointId : form.pointId} added={form.items.map((i) => i.productId)} onAdd={addProduct} onClose={() => setPicking(false)} />}
      {signing && (
        <SignatureModal
          title="Firmar la factura"
          askSave
          signerName={sig.signerName}
          signerRole={sig.signerRole}
          onUse={(v) => {
            set({ signature: { mode: "DRAWN", data: v.data, save: v.save, signerName: v.signerName, signerRole: v.signerRole } });
            setSigning(false);
          }}
          onClose={() => setSigning(false)}
        />
      )}
      {wizard && (
        <DeliveryWizard
          team={team}
          receiver={{ name: form.delivery.receivedByName || form.client.name, idNumber: form.delivery.receivedById || form.client.idNumber, phone: form.delivery.receivedByPhone || form.client.phone }}
          delivery={form.delivery}
          onClose={() => setWizard(false)}
          onDone={(r) => {
            set({
              delivery: { ...form.delivery, ...r.delivery },
              client: { ...form.client, name: r.receiver.name, idNumber: r.receiver.idNumber, phone: r.receiver.phone },
              delivererSignature: { mode: "DRAWN", data: r.delivererSignature, requestId: null, snapshot: null, email: "" },
              clientSignature: { mode: "DRAWN", data: r.clientSignature },
            });
            setWizard(false);
          }}
        />
      )}
      {clientSigning && (
        <SignatureModal
          title="Firma del cliente"
          hint="Pásale el teléfono al cliente: que firme dentro del recuadro con el dedo. Al firmar autoriza a la tienda a guardar su firma y usarla en sus garantías y facturas."
          showSigner={false}
          useLabel="Confirmar firma del cliente"
          onUse={(v) => {
            set({ clientSignature: { mode: "DRAWN", data: v.data } });
            setClientSigning(false);
          }}
          onClose={() => setClientSigning(false)}
        />
      )}
      {previewing && (
        <PdfModal
          title="Vista previa"
          actions={false}
          fileName={invoiceFileName(vendor.companyName)}
          load={async () => (await api.post("/vendor-invoices/preview", { ...payload(), invoiceId: existing?.id }, { responseType: "blob" })).data}
          onClose={() => setPreviewing(false)}
        />
      )}
    </div>
  );
}

// Recién emitida: lo que pasó con el correo, WhatsApp si lo pidió y la descarga.
function Issued({ done, storeName, emailAllowed, back, backLabel }) {
  const { invoice, email } = done;
  const [viewing, setViewing] = useState(false);
  const [whatsapp, setWhatsapp] = useState(done.whatsapp);
  const download = useMutation({
    mutationFn: async () => saveBlob(await fetchInvoicePdf(invoice.id), invoiceFileName(storeName, invoice.number)),
    onError: async (err) => toast.error(await getErrorMessage(err, "No se pudo descargar.")),
  });
  const [sentTo, setSentTo] = useState(email?.to ?? null);

  return (
    <div className="mx-auto max-w-lg">
      <div className={card}>
        <div className="mb-3 flex items-center gap-3">
          <CheckCircle2 className="h-9 w-9 flex-shrink-0 text-verified" aria-hidden="true" />
          <div className="min-w-0">
            <h1 className="text-[19px] font-extrabold text-on-surface">Factura emitida</h1>
            <p className="break-words text-[13.5px] text-on-surface-variant">{invoice.number} · {invoice.clientName} · {totalsLabel(invoice.fullTotals)}</p>
          </div>
        </div>
        <div className="mb-4 grid grid-cols-2 gap-2">
          <Button type="button" variant="outline" onClick={() => setViewing(true)}><Eye className="h-4 w-4" aria-hidden="true" /> Ver PDF</Button>
          <Button type="button" variant="outline" onClick={() => download.mutate()} disabled={download.isPending}><Download className="h-4 w-4" aria-hidden="true" /> Descargar</Button>
        </div>

        <div className="border-t border-surface-container-high pt-3">
          {sentTo ? (
            <p role="status" className="text-[13.5px] font-semibold text-verified-dark">Enviada por correo a {sentTo}.</p>
          ) : (
            <>
              {email?.error && <p role="alert" className="mb-2 rounded-lg bg-error/10 px-3 py-2 text-[13px] text-error">La factura se emitió, pero el correo no salió. {email.error.replace(/^No se pudo enviar el correo:\s*/, "")}</p>}
              <EmailSend invoice={invoice} emailAllowed={emailAllowed} onSent={setSentTo} />
            </>
          )}
        </div>

        <div className="mt-4 border-t border-surface-container-high pt-3">
          <div className="mb-2 flex items-center justify-between gap-3">
            <span className="text-[13.5px] font-semibold text-on-surface">Enviar por WhatsApp</span>
            <ToggleSwitch isActive={whatsapp} onToggle={() => setWhatsapp((w) => !w)} label="Enviar por WhatsApp" />
          </div>
          {whatsapp && <WhatsAppSend invoice={invoice} storeName={storeName} />}
        </div>
      </div>
      <Link to={back} className="mt-4 flex min-h-11 items-center justify-center rounded-xl border border-outline-variant text-label-md font-bold text-on-surface">{backLabel}</Link>
      {viewing && <PdfModal title={`Factura ${invoice.number}`} load={() => fetchInvoicePdf(invoice.id, { view: true })} fileName={invoiceFileName(storeName, invoice.number)} download={() => download.mutate()} onClose={() => setViewing(false)} />}
    </div>
  );
}

// Rutas: /vendedor/facturas/nueva, /vendedor/facturas/:id/editar, /vendedor/pedidos/factura/:orderId (y /editar).
export default function VendorInvoiceEditor() {
  const { vendor } = useOutletContext();
  const { id, orderId } = useParams();
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const editing = /\/editar\/?$/.test(pathname);
  const settings = useQuery({ queryKey: INVOICE_SETTINGS_KEY, queryFn: async () => (await api.get("/vendor-invoices/settings")).data, ...FRESH });
  // El formulario trabaja con una foto de los datos al abrirlo: no se vuelve a pedir mientras se escribe.
  const source = useQuery({
    queryKey: ["vendor-invoice-source", id ?? null, orderId ?? null, editing],
    queryFn: async () => {
      if (orderId) return (await api.get(`/vendor-invoices/order/${orderId}`)).data;
      if (id) return { invoice: (await api.get(`/vendor-invoices/${id}`)).data.invoice };
      return {};
    },
    gcTime: 0,
    staleTime: Infinity,
    refetchOnWindowFocus: false,
  });

  // El formulario se llena una sola vez: espera los datos de ahora, no los que quedaran de antes.
  if (!settings.isError && !source.isError && (!settings.isFetchedAfterMount || !source.isFetchedAfterMount)) return <PanelSkeleton />;
  if (settings.isError || source.isError) {
    const error = source.error ?? settings.error;
    return (
      <div className="max-w-lg">
        <p role="alert" className="mb-3 text-body-md text-error">{error?.response?.data?.error ?? "No se pudo abrir la factura."}</p>
        <Button variant="outline" onClick={() => navigate(orderId ? "/vendedor/pedidos" : "/vendedor/facturas")}>Volver</Button>
      </div>
    );
  }

  const { invoice, draft } = source.data;
  const orderRoute = !!orderId;
  const permissions = settings.data.permissions;

  // Desde un pedido que ya tiene factura: se muestra con sus acciones.
  if (orderId && invoice && !editing) {
    return (
      <div className="max-w-[640px]">
        <Link to="/vendedor/pedidos" className="mb-2 inline-flex min-h-11 items-center gap-1.5 text-[13px] font-semibold text-tertiary-accent">
          <ArrowLeft className="h-4 w-4" aria-hidden="true" /> Pedidos
        </Link>
        <h1 className="mb-3 break-words font-display text-[22px] font-extrabold leading-tight text-on-surface">Factura {invoice.number}</h1>
        <div className={card}>
          <InvoiceDetail
            invoice={invoice}
            storeName={vendor.companyName}
            emailAllowed={settings.data.emailAllowed}
            canWrite={permissions.order}
            purgeDays={settings.data.purgeDays}
            onEdit={() => navigate(`/vendedor/pedidos/factura/${orderId}/editar`)}
            onChanged={() => source.refetch()}
          />
        </div>
      </div>
    );
  }

  const current = invoice ?? draft ?? null;
  const canEdit = current?.orderId ? permissions.order : permissions.manual;
  if (!canEdit || invoice?.deletionRequestedAt) {
    return (
      <div className="max-w-lg">
        <p role="alert" className="mb-3 text-body-md text-on-surface">{invoice?.deletionRequestedAt ? "Esta factura está suspendida. Restáurala para cambiarla." : "No tienes permiso para crear ni cambiar esta factura."}</p>
        <Button variant="outline" onClick={() => navigate("/vendedor/facturas")}>Volver a Facturas</Button>
      </div>
    );
  }

  return (
    <EditorForm
      key={`${invoice?.id ?? draft?.orderId ?? "nueva"}-${invoice?.version ?? 0}`}
      settings={settings.data}
      source={current ? { ...current, orderRoute } : null}
      existing={invoice ?? null}
      orderId={current?.orderId ?? null}
      orderCode={current?.orderCode ?? null}
    />
  );
}
