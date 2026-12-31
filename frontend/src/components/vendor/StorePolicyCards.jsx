import { Clock, Undo2 } from "lucide-react";
import { Input } from "../ui/Input.jsx";
import { Select } from "../ui/Select.jsx";
import ToggleSwitch from "../admin/ToggleSwitch.jsx";
import { MAX_POLICY_DAYS, REFUND_TYPES, RETURN_CONDITIONS, RETURN_METHODS, RETURN_PAYERS, deliveryText, returnDetails, returnText } from "../../lib/storePolicy.js";

// Configuración, pestaña "Entregas y políticas". `form` guarda los números como texto (inputs controlados).
const CARD = "mb-5 rounded-2xl border border-surface-container-high bg-surface-container-lowest p-6 shadow-sm";
const TITLE = "mb-1 flex items-center gap-2 font-body text-[17px] font-bold leading-snug text-on-surface sm:text-title-lg";

export const POLICY_FORM = {
  deliveryPrepDays: "",
  deliveryMinDays: "",
  deliveryMaxDays: "",
  returnsAccepted: null,
  returnDays: "",
  returnCondition: "",
  returnRefundType: "",
  returnMethod: "",
  returnShippingBy: "",
  returnTerms: "",
};
const text = (v) => (v === null || v === undefined ? "" : String(v));
export const policyFormOf = (vendor) => Object.fromEntries(Object.keys(POLICY_FORM).map((k) => [k, k === "returnsAccepted" ? vendor[k] ?? null : text(vendor[k])]));

const num = (v) => (v === "" ? null : Number(v));
export function policyPayload(form) {
  const on = form.returnsAccepted === true;
  return {
    deliveryPrepDays: num(form.deliveryPrepDays),
    deliveryMinDays: num(form.deliveryMinDays),
    deliveryMaxDays: num(form.deliveryMaxDays),
    returnsAccepted: form.returnsAccepted,
    returnDays: on ? num(form.returnDays) : null,
    returnCondition: (on && form.returnCondition) || null,
    returnRefundType: (on && form.returnRefundType) || null,
    returnMethod: (on && form.returnMethod) || null,
    returnShippingBy: (on && form.returnShippingBy) || null,
    returnTerms: form.returnTerms.trim() || null,
  };
}

function CustomerPreview({ children }) {
  return (
    <p className="mt-4 rounded-xl bg-surface-container-low p-3.5 text-[13px] leading-5 text-on-surface">
      <span className="font-bold">Tu cliente lee: </span>
      {children}
    </p>
  );
}

function DaysInput({ value, onChange, min = 0, ...props }) {
  return <Input type="number" inputMode="numeric" min={min} max={MAX_POLICY_DAYS} step="1" value={value} onChange={(e) => onChange(e.target.value)} {...props} />;
}

export function DeliveryTimeCard({ form, setForm, errors }) {
  const set = (patch) => setForm((f) => ({ ...f, ...patch }));
  const preview = deliveryText(form);
  return (
    <div className={CARD}>
      <h2 className={TITLE}>
        <Clock className="h-5 w-5 text-tertiary-accent" aria-hidden="true" /> Plazo de entrega
      </h2>
      <p className="mb-4 text-[12.5px] text-outline">Pon días que de verdad puedas cumplir. Escribe 0 si es el mismo día.</p>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <DaysInput label="Días para preparar el pedido" value={form.deliveryPrepDays} onChange={(v) => set({ deliveryPrepDays: v })} error={errors.deliveryPrepDays?.[0]} />
        <DaysInput label="Después llega en: mínimo" value={form.deliveryMinDays} onChange={(v) => set({ deliveryMinDays: v })} error={errors.deliveryMinDays?.[0]} />
        <DaysInput label="Después llega en: máximo" value={form.deliveryMaxDays} onChange={(v) => set({ deliveryMaxDays: v })} error={errors.deliveryMaxDays?.[0]} />
      </div>
      <CustomerPreview>{preview ?? "La tienda no indicó su plazo de entrega."}</CustomerPreview>
    </div>
  );
}

export function ReturnsCard({ form, setForm, errors }) {
  const set = (patch) => setForm((f) => ({ ...f, ...patch }));
  const on = form.returnsAccepted === true;
  const unset = form.returnsAccepted === null;
  const choices = [
    ["returnCondition", "En qué estado lo aceptas", RETURN_CONDITIONS],
    ["returnRefundType", "Qué recibe el cliente", REFUND_TYPES],
    ["returnMethod", "Cómo devuelve el producto", RETURN_METHODS],
    ["returnShippingBy", "Quién paga la devolución", RETURN_PAYERS],
  ];
  return (
    <div className={CARD}>
      <h2 className={TITLE}>
        <Undo2 className="h-5 w-5 text-tertiary-accent" aria-hidden="true" /> Devoluciones y reembolsos
      </h2>
      <p className="mb-2 text-[12.5px] text-outline">Tú decides las condiciones y tú respondes por ellas ante el cliente. Un producto defectuoso o distinto del anunciado lo cubre la ley, aunque no aceptes devoluciones.</p>
      <div className="flex min-h-11 items-center justify-between gap-3">
        <span className="text-[13.5px] font-semibold text-on-surface">Acepto devoluciones</span>
        <ToggleSwitch isActive={on} onToggle={() => set({ returnsAccepted: !on })} label="Acepto devoluciones" />
      </div>
      {unset && (
        <button type="button" onClick={() => set({ returnsAccepted: false })} className="mt-1 min-h-11 text-left text-[13px] font-semibold text-tertiary-accent underline underline-offset-2">
          No acepto devoluciones: decírselo a mis clientes
        </button>
      )}
      {on && (
        <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
          <DaysInput required min={1} placeholder="Desde la entrega" label="Días para devolver" value={form.returnDays} onChange={(v) => set({ returnDays: v })} error={errors.returnDays?.[0]} />
          {choices.map(([key, label, options]) => (
            <Select key={key} required label={label} value={form[key]} onChange={(e) => set({ [key]: e.target.value })} error={errors[key]?.[0]}>
              <option value="">Elige una opción</option>
              {options.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.label}
                </option>
              ))}
            </Select>
          ))}
        </div>
      )}
      {!unset && (
        <label className="mt-4 block">
          <span className="mb-1.5 block text-label-md text-on-surface-variant">{on ? "Condiciones de devolución (opcional)" : "Explicación para el cliente (opcional)"}</span>
          <textarea
            value={form.returnTerms}
            onChange={(e) => set({ returnTerms: e.target.value })}
            rows={4}
            maxLength={2000}
            placeholder={on ? "Ej.: trae la factura. No se devuelven cables cortados ni equipos golpeados. El dinero se devuelve en 3 días por la misma vía del pago." : "Ej.: por higiene, no se devuelven alimentos ni cosméticos abiertos."}
            className="w-full rounded-xl border border-outline-variant bg-surface-container-lowest p-3.5 text-[13px] outline-none focus:border-tertiary-accent focus:ring-1 focus:ring-tertiary-accent"
          />
          {errors.returnTerms?.[0] && <span className="mt-1 block text-label-sm text-error">{errors.returnTerms[0]}</span>}
        </label>
      )}
      <CustomerPreview>{[returnText(form) ?? "La tienda no indicó si acepta devoluciones.", ...returnDetails(form)].join(" ")}</CustomerPreview>
    </div>
  );
}
