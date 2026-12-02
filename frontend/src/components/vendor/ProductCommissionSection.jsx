import { currencyCodesFor, currencyLabel } from "../../lib/catalog.js";
import { Input } from "../ui/Input.jsx";
import { Select } from "../ui/Select.jsx";
import ToggleSwitch from "../admin/ToggleSwitch.jsx";

const SECTION_BOX = "rounded-xl border border-surface-container-high bg-surface-container/30 p-4";

// Lo que ganará el agente por cada venta de este producto (solo tiendas con usuarios en el equipo). Porcentaje del importe de la
// línea, en la moneda del producto; o un monto fijo por unidad, en la moneda que se elija. Se guarda como una regla que queda
// congelada en cada pedido: cambiarla después no cambia lo ya vendido.
export function ProductCommissionSection({ form, setForm }) {
  const on = !!form.commissionMode;
  const set = (patch) => setForm((f) => ({ ...f, ...patch }));
  const per = form.commissionMode === "FIXED" ? "por cada unidad" : "del importe de cada venta";

  return (
    <div id="producto-comision" className={SECTION_BOX}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <span className="block text-[13px] font-bold text-on-surface">Comisión para quien lo venda</span>
          <p className="mt-0.5 text-label-sm text-outline">
            Si un agente atiende la venta (con su código o porque tú lo registras), gana esta comisión cuando el pedido se entrega. Se suma a su billetera.
          </p>
        </div>
        <ToggleSwitch
          isActive={on}
          label="Este producto paga comisión"
          onToggle={() => (on ? set({ commissionMode: "", commissionValue: "", commissionCurrency: "" }) : set({ commissionMode: "PERCENT", commissionValue: "", commissionCurrency: form.currency }))}
        />
      </div>

      {on && (
        <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Select label="Tipo de comisión" value={form.commissionMode} onChange={(e) => set({ commissionMode: e.target.value, commissionCurrency: e.target.value === "FIXED" ? form.commissionCurrency || form.currency : "" })}>
            <option value="PERCENT">Porcentaje (%)</option>
            <option value="FIXED">Monto fijo por unidad</option>
          </Select>
          <Input
            label={form.commissionMode === "PERCENT" ? "Porcentaje" : "Monto por unidad"}
            type="number"
            min={0.01}
            max={form.commissionMode === "PERCENT" ? 100 : undefined}
            step="0.01"
            inputMode="decimal"
            value={form.commissionValue}
            onChange={(e) => set({ commissionValue: e.target.value })}
            placeholder={form.commissionMode === "PERCENT" ? "Ej: 5" : "Ej: 10"}
          />
          {form.commissionMode === "FIXED" && (
            <Select label="Moneda de la comisión" value={form.commissionCurrency} onChange={(e) => set({ commissionCurrency: e.target.value })}>
              {currencyCodesFor(form.commissionCurrency || form.currency).map((c) => (
                <option key={c} value={c}>
                  {currencyLabel(c)}
                </option>
              ))}
            </Select>
          )}
          <p className="text-label-sm text-outline sm:col-span-2">
            {Number(form.commissionValue) > 0
              ? form.commissionMode === "PERCENT"
                ? `El agente gana el ${form.commissionValue} % ${per}, en ${form.currency}.`
                : `El agente gana ${form.commissionValue} ${form.commissionCurrency || form.currency} ${per}.`
              : "Escribe cuánto gana el agente."}
          </p>
        </div>
      )}
    </div>
  );
}
