import { MapPin } from "lucide-react";
import ToggleSwitch from "../admin/ToggleSwitch.jsx";
import { Input } from "../ui/Input.jsx";
import { Select } from "../ui/Select.jsx";
import { currencyCodesFor, currencyLabel } from "../../lib/catalog.js";
import { pointDraftFrom } from "../../lib/salePoints.js";

// Sección "Dónde se vende" del formulario de producto. Solo aparece cuando la tienda tiene dos puntos o más. El punto
// principal usa el precio y las existencias de arriba; cada uno de los demás lleva sus existencias y, si la tienda quiere,
// su propio precio y moneda.

function Row({ title, subtitle, checked, onToggle, children }) {
  return (
    <div className="border-t border-surface-container-high/70 py-1 first:border-t-0">
      <div className="flex items-center justify-between gap-3">
        <span className="min-w-0">
          <span className="block break-words text-body-md font-semibold text-on-surface">{title}</span>
          {subtitle && <span className="block text-label-sm text-outline">{subtitle}</span>}
        </span>
        <ToggleSwitch isActive={checked} onToggle={onToggle} label={`Se vende en ${title}`} />
      </div>
      {checked && children && <div className="space-y-3 pb-3 pt-1">{children}</div>}
    </div>
  );
}

function Option({ label, checked, onToggle }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <span className="text-[13px] text-on-surface">{label}</span>
      <ToggleSwitch isActive={checked} onToggle={onToggle} label={label} />
    </div>
  );
}

export function SalePointsStock({ points, form, setForm, sizesEnabled }) {
  const draftOf = (id) => form.pointDrafts[id] ?? pointDraftFrom(null, form.currency);
  const patch = (id, changes) => setForm((f) => ({ ...f, pointDrafts: { ...f.pointDrafts, [id]: { ...(f.pointDrafts[id] ?? pointDraftFrom(null, f.currency)), ...changes } } }));
  const main = points.find((p) => p.isMain);
  const place = (p) => [p.municipality?.name, p.province?.name ?? p.stateOther].filter(Boolean).filter((x, i, a) => a.indexOf(x) === i).join(", ");
  const note = (p) => [place(p) === p.name ? null : place(p), p.paused ? "En pausa por tu plan: los clientes no lo ven" : p.outOfZone ? "Fuera de tus zonas: los clientes no lo ven" : !p.isActive ? "Apagado" : null].filter(Boolean).join(". ");

  return (
    <fieldset className="rounded-xl border border-surface-container-high bg-surface-container/30 p-4">
      <legend className="sr-only">Dónde se vende</legend>
      <div className="mb-1 flex items-center gap-2">
        <MapPin className="h-4 w-4 flex-shrink-0 text-tertiary-accent" aria-hidden="true" />
        <span className="text-[13px] font-bold text-on-surface">Dónde se vende</span>
      </div>
      <p className="mb-2 text-label-sm text-outline">Es un solo producto: marca los puntos donde lo tienes y pon cuántos hay en cada uno.</p>

      {main && (
        <Row
          title={main.name}
          subtitle={form.soldAtMain ? "Punto principal: usa el precio y las existencias de arriba." : "Punto principal."}
          checked={form.soldAtMain}
          onToggle={() => setForm((f) => ({ ...f, soldAtMain: !f.soldAtMain }))}
        />
      )}

      {points.filter((p) => !p.isMain).map((p) => {
        const d = draftOf(p.id);
        return (
          <Row key={p.id} title={p.name} subtitle={note(p)} checked={d.enabled} onToggle={() => patch(p.id, { enabled: !d.enabled })}>
            {sizesEnabled ? (
              form.sizes.length === 0 ? (
                <p className="text-label-sm text-outline">Elige primero las tallas arriba.</p>
              ) : (
                <div>
                  <p className="mb-1.5 text-label-sm text-on-surface-variant">Existencias por talla en este punto:</p>
                  <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                    {form.sizes.map((size) => (
                      <label key={size} className="flex items-center gap-1.5 rounded border border-outline-variant px-2.5 py-1.5">
                        <span className="flex-1 truncate text-[12.5px] font-bold text-on-surface">{size}</span>
                        <input
                          type="number"
                          min={0}
                          inputMode="numeric"
                          value={d.sizeStock?.[size] ?? 0}
                          onChange={(e) => patch(p.id, { sizeStock: { ...d.sizeStock, [size]: Math.max(0, Number(e.target.value) || 0) } })}
                          className="h-11 w-16 rounded border border-outline-variant bg-surface-container-lowest px-1.5 text-center text-[13px] outline-none focus:border-primary-container focus:ring-1 focus:ring-primary-container"
                        />
                      </label>
                    ))}
                  </div>
                </div>
              )
            ) : (
              <>
                {!d.unlimitedStock && (
                  <Input label="Existencias en este punto" type="number" min={0} required value={d.stock} onChange={(e) => patch(p.id, { stock: e.target.value })} />
                )}
                <Option label="Disponible siempre en este punto" checked={d.unlimitedStock} onToggle={() => patch(p.id, { unlimitedStock: !d.unlimitedStock })} />
              </>
            )}
            <Option
              label="Precio distinto en este punto"
              checked={d.ownPrice}
              onToggle={() => patch(p.id, { ownPrice: !d.ownPrice, currency: d.currency ?? form.currency })}
            />
            {d.ownPrice && (
              <>
                <div className="grid grid-cols-2 gap-3">
                  <Input label="Precio aquí" type="number" min={1} step="any" required value={d.price} onChange={(e) => patch(p.id, { price: e.target.value })} />
                  <Select label="Moneda" value={d.currency} onChange={(e) => patch(p.id, { currency: e.target.value })}>
                    {currencyCodesFor(d.currency).map((c) => (
                      <option key={c} value={c}>{currencyLabel(c)}</option>
                    ))}
                  </Select>
                </div>
                <Input label="Precio anterior aquí (opcional)" type="number" min={1} step="any" value={d.oldPrice} onChange={(e) => patch(p.id, { oldPrice: e.target.value })} />
              </>
            )}
          </Row>
        );
      })}
    </fieldset>
  );
}
