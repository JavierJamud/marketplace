import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus, Trash2, X } from "lucide-react";
import { ScanIcon } from "../ui/ScanIcon.jsx";
import { unlockScanSound } from "../../lib/scanSound.js";
import { api } from "../../lib/api.js";
import toast from "../../lib/toast.jsx";
import { formatPrice } from "../../lib/format.js";
import { checkoutLabel } from "../../lib/catalog.js";
import { Button } from "../ui/Button.jsx";
import { Input } from "../ui/Input.jsx";
import { Select } from "../ui/Select.jsx";
import { PhoneInput } from "../ui/PhoneInput.jsx";
import { IdentityFields, InvoiceDataNotice } from "../checkout/IdentityFields.jsx";
import { isValidId } from "../../lib/idDocument.js";
import { SerialScanSheet } from "./SerialScanSheet.jsx";

// Registrar un pedido que no llegó por el carrito (llamada, WhatsApp, venta en persona).
// mode "owner": la tienda lo registra y se crea de una vez (puede decir qué agente atendió la venta).
// mode "agent": un agente con permiso lo propone y la tienda lo aprueba antes de que sea un pedido.
// mode "salesAgent": un agente de ventas con cuenta propia (la tienda le dio permiso) lo crea de una vez, atado a su código.
export function ManualOrderModal({ mode, membershipId, onClose, onDone }) {
  const queryClient = useQueryClient();
  const sales = mode === "salesAgent";
  const isAgent = mode === "agent" || sales;
  const { data: catalog, isLoading, isError } = useQuery({
    queryKey: ["manual-order-catalog", mode, membershipId],
    queryFn: async () => (await api.get(sales ? `/sales-agents/memberships/${membershipId}/order-catalog` : isAgent ? "/vendor-staff/me/agent/catalog" : "/orders/manual/catalog")).data,
    staleTime: 60 * 1000,
  });
  const { data: provinces } = useQuery({ queryKey: ["provinces"], queryFn: async () => (await api.get("/locations/provinces")).data.provinces });

  const [form, setForm] = useState({
    customerName: "", customerPhone: "", customerEmail: "", provinceId: "", municipalityId: "", address: "", channel: "", agentId: "",
    // Documento de quien recibe (va en la factura): el del cliente, o el de otra persona si recibe ella.
    idType: "CU_ID", idNumber: "", forSomeoneElse: false, recipientName: "", recipientPhone: "", recipientIdType: "CU_ID", recipientIdNumber: "",
  });
  const [lines, setLines] = useState([{ productId: "", quantity: 1, size: "", serials: [] }]);
  const [scanOpen, setScanOpen] = useState(false);
  const set = (patch) => setForm((f) => ({ ...f, ...patch }));

  const { data: municipalities = [] } = useQuery({
    queryKey: ["municipalities-for-province", form.provinceId],
    queryFn: async () => (await api.get(`/locations/provinces/${form.provinceId}/municipalities`)).data.municipalities,
    enabled: !!form.provinceId,
  });

  const productOf = (id) => catalog?.products.find((p) => p.id === id);
  const channel = form.channel || catalog?.paymentOptions?.[0] || "";
  const municipalityName = municipalities.find((m) => m.id === form.municipalityId)?.name;

  function setLine(i, patch) {
    setLines((ls) => ls.map((l, idx) => (idx === i ? { ...l, ...patch } : l)));
  }

  // Lo que lee el escáner: una unidad con serie (suma una y guarda su serie) o un producto con un solo código (suma una línea).
  function addScannedUnit(product, code) {
    setLines((ls) => {
      const at = ls.findIndex((l) => l.productId === product.id);
      if (at >= 0) {
        return ls.map((l, i) => (i === at ? { ...l, serials: [...l.serials, code], quantity: Math.max(Number(l.quantity) || 0, l.serials.length + 1) } : l));
      }
      const fresh = { productId: product.id, quantity: 1, size: "", serials: [code] };
      return ls.length === 1 && !ls[0].productId ? [fresh] : [...ls.filter((l) => l.productId), fresh];
    });
  }
  function addScannedProduct(product) {
    setLines((ls) => {
      const fresh = { productId: product.id, quantity: 1, size: "", serials: [] };
      return ls.length === 1 && !ls[0].productId ? [fresh] : [...ls.filter((l) => l.productId), fresh];
    });
  }
  function removeSerial(productId, code) {
    setLines((ls) => ls.map((l) => (l.productId === productId ? { ...l, serials: l.serials.filter((c) => c !== code) } : l)));
  }

  const totalsLabel = (() => {
    const totals = {};
    for (const l of lines) {
      const p = productOf(l.productId);
      if (p) totals[p.currency] = (totals[p.currency] ?? 0) + Number(p.price) * Number(l.quantity || 0);
    }
    const parts = Object.entries(totals).map(([cur, amount]) => formatPrice(amount, cur));
    return parts.length ? `${parts.join(" + ")} (sin envío ni descuentos)` : "";
  })();

  // Las series escaneadas de cada producto: quedan reservadas en el pedido.
  const serialPicks = (() => {
    const picks = {};
    for (const l of lines) if (l.productId && l.serials?.length) picks[l.productId] = [...(picks[l.productId] ?? []), ...l.serials];
    return Object.keys(picks).length ? picks : null;
  })();

  const submit = useMutation({
    mutationFn: async () => {
      const body = {
        channel,
        customerName: form.customerName.trim(),
        customerPhone: form.customerPhone,
        customerEmail: form.customerEmail.trim() || undefined,
        ...(form.forSomeoneElse
          ? { recipientName: form.recipientName.trim(), recipientPhone: form.recipientPhone, recipientIdType: form.recipientIdType, recipientIdNumber: form.recipientIdNumber.replace(/\s+/g, "").toUpperCase() }
          : { customerIdType: form.idType, customerIdNumber: form.idNumber.replace(/\s+/g, "").toUpperCase() }),
        shippingProvinceId: form.provinceId || undefined,
        shippingMunicipalityId: form.municipalityId || undefined,
        shippingAddress: [municipalityName, form.address.trim()].filter(Boolean).join(", ") || undefined,
        items: lines.filter((l) => l.productId).map((l) => ({ productId: l.productId, quantity: Number(l.quantity), size: l.size || undefined })),
        ...(!isAgent && form.agentId ? { agentId: form.agentId } : {}),
        ...(serialPicks ? { serialPicks } : {}),
      };
      return (await api.post(sales ? `/sales-agents/memberships/${membershipId}/orders` : isAgent ? "/vendor-staff/me/agent/orders" : "/orders/manual", body)).data;
    },
    onSuccess: (data) => {
      toast.success(sales ? `Pedido ${data.order.code} creado. La tienda lo recibe.` : isAgent ? "Enviamos tu pedido a la tienda para que lo apruebe." : `Pedido ${data.order.code} registrado.`);
      if (data.serialWarning) toast.warning(data.serialWarning);
      queryClient.invalidateQueries({ queryKey: ["my-orders"] });
      queryClient.invalidateQueries({ queryKey: ["my-agent-panel"] });
      queryClient.invalidateQueries({ queryKey: ["agent-drafts"] });
      onDone?.();
    },
    onError: (err) => toast.error(err.response?.data?.error ?? "No se pudo registrar el pedido."),
  });

  const lineErrors = lines.some((l) => l.productId && (productOf(l.productId)?.sizes?.length ?? 0) > 0 && !l.size);
  const ready =
    form.customerName.trim().length > 1 && /^\+\d{7,15}$/.test(form.customerPhone) && !!channel &&
    (form.forSomeoneElse
      ? form.recipientName.trim().length > 1 && /^\+\d{7,15}$/.test(form.recipientPhone) && isValidId(form.recipientIdType, form.recipientIdNumber)
      : isValidId(form.idType, form.idNumber)) && !!form.provinceId && form.address.trim().length > 2 &&
    lines.some((l) => l.productId) && !lineErrors && Number(lines.find((l) => l.productId)?.quantity) > 0;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-inverse-surface/40 p-4" onClick={onClose}>
      <div className="modal-panel-6 max-h-[92dvh] w-full max-w-lg overflow-y-auto rounded-lg bg-surface-container-lowest p-6" onClick={(e) => e.stopPropagation()}>
        <div className="mb-3 flex items-start justify-between gap-3">
          <div>
            <h3 className="text-title-lg font-bold text-on-surface">{sales ? "Crear un pedido" : isAgent ? "Proponer un pedido" : "Registrar un pedido manual"}</h3>
            <p className="mt-0.5 text-[12.5px] text-on-surface-variant">
              {sales
                ? "Entra a la tienda como un pedido tuyo, con tu código. Tu comisión se calcula sola cuando se entregue."
                : isAgent
                ? "Para ventas por llamada, WhatsApp o en persona. No es un pedido hasta que la tienda lo aprueba."
                : "Para ventas por llamada, WhatsApp o en persona. Se crea como un pedido normal, con su stock y su factura."}
            </p>
          </div>
          <button type="button" onClick={onClose} aria-label="Cerrar" className="flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-full text-outline hover:bg-surface-container">
            <X className="h-4 w-4" />
          </button>
        </div>

        {isLoading && <p className="py-6 text-center text-[13px] text-on-surface-variant">Cargando productos...</p>}
        {isError && <p className="py-6 text-center text-[13px] font-semibold text-error">No se pudo cargar. Cierra y vuelve a abrir.</p>}

        {catalog && (
          <div className="flex flex-col gap-3.5">
            <Input label="Nombre del cliente" value={form.customerName} onChange={(e) => set({ customerName: e.target.value })} />
            <PhoneInput label="Teléfono del cliente" value={form.customerPhone} onChange={(v) => set({ customerPhone: v })} anyCountry />
            <Input label="Correo del cliente (opcional)" type="email" value={form.customerEmail} onChange={(e) => set({ customerEmail: e.target.value })} />

            <fieldset className="flex flex-col gap-3 rounded-xl border border-surface-container-high p-3">
              <legend className="px-1 text-[13px] font-bold text-on-surface">¿Quién recibe el pedido?</legend>
              <InvoiceDataNotice forOther={form.forSomeoneElse} staff />
              <div role="radiogroup" className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {[[false, "Lo recibe el cliente"], [true, "Otra persona"]].map(([value, text]) => (
                  <button
                    key={text}
                    type="button"
                    role="radio"
                    aria-checked={form.forSomeoneElse === value}
                    onClick={() => set({ forSomeoneElse: value })}
                    className={`min-h-11 rounded-lg border-2 px-3 text-left text-[13.5px] font-semibold ${form.forSomeoneElse === value ? "border-primary bg-primary/[0.04] text-on-surface" : "border-outline-variant text-on-surface-variant"}`}
                  >
                    {text}
                  </button>
                ))}
              </div>
              {form.forSomeoneElse ? (
                <>
                  <Input label="Nombre y apellido de quien recibe" value={form.recipientName} onChange={(e) => set({ recipientName: e.target.value })} />
                  <PhoneInput label="Teléfono de quien recibe" value={form.recipientPhone} onChange={(v) => set({ recipientPhone: v })} anyCountry />
                  <IdentityFields id="mo-recibe-documento" who="de quien recibe" type={form.recipientIdType} number={form.recipientIdNumber} onChange={({ type, number }) => set({ recipientIdType: type, recipientIdNumber: number })} />
                </>
              ) : (
                <IdentityFields id="mo-documento" who="del cliente" type={form.idType} number={form.idNumber} onChange={({ type, number }) => set({ idType: type, idNumber: number })} />
              )}
            </fieldset>

            <fieldset aria-label="Productos" className="flex flex-col gap-2.5 rounded-xl border border-surface-container-high p-3">
              {/* Vender escaneando: la cámara queda abierta y cada lectura suma una unidad o un producto. */}
              <div className="flex items-center justify-between gap-2">
                <p className="text-[13px] font-bold text-on-surface">Productos</p>
                <Button type="button" variant="outline" className="gap-1.5 px-3.5" onClick={() => { unlockScanSound(); setScanOpen(true); }}>
                  <ScanIcon /> Escanear
                </Button>
              </div>
              {lines.map((l, i) => {
                const p = productOf(l.productId);
                const serials = l.serials ?? [];
                return (
                  <div key={i} className="flex flex-col gap-2 rounded-lg bg-surface-container/40 p-2.5">
                    <Select aria-label="Producto" value={l.productId} onChange={(e) => setLine(i, { productId: e.target.value, size: "", serials: [] })}>
                      <option value="">Elige un producto</option>
                      {catalog.products.map((pr) => (
                        <option key={pr.id} value={pr.id}>
                          {pr.name} · {formatPrice(pr.price, pr.currency)}
                        </option>
                      ))}
                    </Select>
                    <div className="flex items-center gap-2">
                      {p?.sizes?.length > 0 && (
                        <Select aria-label="Talla" value={l.size} onChange={(e) => setLine(i, { size: e.target.value })}>
                          <option value="">Talla</option>
                          {p.sizes.map((s) => (
                            <option key={s} value={s}>
                              {s}
                            </option>
                          ))}
                        </Select>
                      )}
                      <input
                        type="number"
                        min="1"
                        max="9999"
                        inputMode="numeric"
                        aria-label="Cantidad"
                        value={l.quantity}
                        onChange={(e) => setLine(i, { quantity: e.target.value === "" ? "" : String(Math.max(Number(e.target.value), serials.length)) })}
                        className="h-11 w-24 rounded border border-outline-variant bg-surface-container-lowest px-3 text-[14px] outline-none focus:border-primary-container"
                      />
                      {lines.length > 1 && (
                        <button type="button" onClick={() => setLines((ls) => ls.filter((_, idx) => idx !== i))} aria-label="Quitar producto" className="flex h-11 w-11 items-center justify-center rounded-full text-error hover:bg-error/10">
                          <Trash2 className="h-4 w-4" />
                        </button>
                      )}
                    </div>
                    {p?.serialTracking && (
                      <div className="rounded-lg bg-surface-container-lowest px-2.5 py-2">
                        <p className="text-[12.5px] text-on-surface-variant">
                          Lleva serie por unidad · {p.stock} disponibles.{" "}
                          {serials.length === 0 ? "Escanea las unidades o déjalo así: se asignan las más antiguas al confirmar." : serials.length >= (Number(l.quantity) || 0) ? "Todas escaneadas." : `${serials.length} de ${Number(l.quantity) || 0} escaneadas; el resto se asigna solo.`}
                        </p>
                        {serials.length > 0 && (
                          <div className="mt-1.5 flex flex-wrap gap-1.5">
                            {serials.map((c) => (
                              <span key={c} className="inline-flex h-10 items-center rounded-full bg-surface-container pl-3 font-mono text-[12.5px] font-semibold text-on-surface">
                                {c}
                                <button type="button" onClick={() => removeSerial(l.productId, c)} aria-label={`Quitar ${c}`} className="flex h-10 w-10 items-center justify-center rounded-full text-outline hover:text-error">
                                  <X className="h-3.5 w-3.5" aria-hidden="true" />
                                </button>
                              </span>
                            ))}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
              <button type="button" onClick={() => setLines((ls) => [...ls, { productId: "", quantity: 1, size: "", serials: [] }])} className="flex min-h-11 items-center gap-1.5 self-start px-1 text-[13px] font-bold text-tertiary-accent">
                <Plus className="h-4 w-4" /> Agregar otro producto
              </button>
              {totalsLabel && <p className="text-[12.5px] font-semibold text-on-surface">Total aproximado: {totalsLabel}</p>}
            </fieldset>

            <Select label="Provincia de entrega" value={form.provinceId} onChange={(e) => set({ provinceId: e.target.value, municipalityId: "" })}>
              <option value="">Elige la provincia</option>
              {(provinces ?? []).map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </Select>
            {municipalities.length > 0 && (
              <Select label="Municipio" value={form.municipalityId} onChange={(e) => set({ municipalityId: e.target.value })}>
                <option value="">Elige el municipio</option>
                {municipalities.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name}
                  </option>
                ))}
              </Select>
            )}
            <Input label="Dirección" value={form.address} onChange={(e) => set({ address: e.target.value })} placeholder="Calle, número, entre calles" />

            <Select label="Forma de pago" value={channel} onChange={(e) => set({ channel: e.target.value })}>
              {catalog.paymentOptions.map((c) => (
                <option key={c} value={c}>
                  {checkoutLabel(c)}
                </option>
              ))}
            </Select>

            {!isAgent && catalog.agents?.length > 0 && (
              <Select label="Agente que atendió la venta (opcional)" value={form.agentId} onChange={(e) => set({ agentId: e.target.value })}>
                <option value="">Ninguno</option>
                {catalog.agents.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name} · {a.agentCode}
                  </option>
                ))}
              </Select>
            )}

            <Button className="mt-1 w-full" disabled={!ready || submit.isPending} onClick={() => submit.mutate()}>
              {submit.isPending ? "Enviando..." : sales ? "Crear pedido" : isAgent ? "Enviar a la tienda" : "Registrar pedido"}
            </Button>
          </div>
        )}
      </div>
      {scanOpen && catalog && (
        <SerialScanSheet
          scanUrl={isAgent ? "/vendor-staff/me/agent/scan" : "/products/me/scan"}
          catalog={catalog}
          lines={lines}
          onAddUnit={addScannedUnit}
          onAddProduct={addScannedProduct}
          onRemoveSerial={removeSerial}
          onClose={() => setScanOpen(false)}
        />
      )}
    </div>
  );
}
