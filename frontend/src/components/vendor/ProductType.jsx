import { Store, UtensilsCrossed } from "lucide-react";
import ToggleSwitch from "../admin/ToggleSwitch.jsx";

// Un restaurante o cafetería tiene dos clases de producto: el de su tienda y el de su menú. Se elige al crear y el
// formulario muestra solo las opciones de esa clase. En los datos es la marca availableForTableMenu.
const BOX = "rounded-xl border border-surface-container-high bg-surface-container/30 p-4";

const TYPES = [
  { menu: false, icon: Store, title: "Producto de tu tienda", short: "De la tienda", help: "Se publica en tu tienda para venderlo a tus clientes." },
  { menu: true, icon: UtensilsCrossed, title: "Producto del menú", short: "Del menú", help: "De tu restaurante o cafetería. Se pide desde la mesa con el QR y, si quieres, también sale en tu tienda." },
];

export function ProductTypeChooser({ onChoose }) {
  return (
    <div>
      <p className="mb-3 text-body-md font-semibold text-on-surface">¿Qué vas a crear?</p>
      <div className="grid gap-3">
        {TYPES.map(({ menu, icon: Icon, title, help }) => (
          <button
            key={title}
            type="button"
            onClick={() => onChoose(menu)}
            className="flex items-center gap-4 rounded-2xl border border-outline-variant p-4 text-left transition-colors hover:border-tertiary-accent hover:bg-tertiary-accent/[0.06] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-tertiary-accent"
          >
            <span className="flex h-12 w-12 flex-shrink-0 items-center justify-center rounded-xl bg-tertiary-accent/10 text-tertiary-accent">
              <Icon className="h-6 w-6" aria-hidden="true" />
            </span>
            <span className="min-w-0">
              <span className="block text-[15px] font-bold text-on-surface">{title}</span>
              <span className="mt-0.5 block text-label-md text-on-surface-variant">{help}</span>
            </span>
          </button>
        ))}
      </div>
    </div>
  );
}

function SwitchRow({ label, help, checked, onToggle }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <span className="min-w-0">
        <span className="block text-body-md font-semibold text-on-surface">{label}</span>
        {help && <span className="block text-label-sm text-outline">{help}</span>}
      </span>
      <ToggleSwitch isActive={checked} onToggle={onToggle} label={label} />
    </div>
  );
}

// Dónde verá el cliente el producto con lo que está marcado ahora mismo.
function whereItShows(form, menuPublic) {
  if (!form.availableForTableMenu) return "Se ve en tu tienda. No sale en el menú del QR.";
  const qr = form.tableRestricted ? "en el menú del QR de las mesas que elijas" : "en el menú del QR";
  if (form.hiddenFromStore) return `Solo se ve ${qr}.`;
  if (menuPublic === false) return `Solo se ve ${qr}, porque en Configuración tienes el menú oculto en tu tienda.`;
  return `Se ve en tu tienda y ${qr}.`;
}

// Arriba del formulario: la clase elegida (se puede cambiar) y, si es del menú, sus dos opciones.
export function ProductTypeSection({ form, setForm, tables, tablesError, menuPublic }) {
  const set = (changes) => setForm((f) => ({ ...f, ...changes }));
  const isMenu = form.availableForTableMenu;
  return (
    <div className={BOX}>
      <span id="tipo-de-producto" className="mb-2 block text-[13px] font-bold text-on-surface">Tipo de producto</span>
      <div role="radiogroup" aria-labelledby="tipo-de-producto" className="grid grid-cols-2 gap-1 rounded-full border border-outline-variant bg-surface-container-lowest p-1">
        {TYPES.map(({ menu, icon: Icon, short }) => (
          <button
            key={short}
            type="button"
            role="radio"
            aria-checked={isMenu === menu}
            onClick={() => set({ availableForTableMenu: menu })}
            className={`flex min-h-11 items-center justify-center gap-2 rounded-full px-3 text-label-md font-bold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-tertiary-accent ${isMenu === menu ? "bg-primary text-on-primary" : "text-on-surface-variant hover:bg-surface-container"}`}
          >
            <Icon className="h-4 w-4 flex-shrink-0" aria-hidden="true" /> {short}
          </button>
        ))}
      </div>
      <p aria-live="polite" className="mt-2 text-label-sm text-on-surface-variant">
        {whereItShows(form, menuPublic)}
      </p>
      {isMenu && (
        <div className="mt-2 flex flex-col gap-1.5 border-t border-surface-container-high/70 pt-2">
          <SwitchRow
            label="Solo para la mesa"
            help="No sale en tu tienda."
            checked={form.hiddenFromStore}
            onToggle={() => set({ hiddenFromStore: !form.hiddenFromStore })}
          />
          <SwitchRow
            label="Solo en algunas mesas"
            checked={form.tableRestricted}
            onToggle={() => set({ tableRestricted: !form.tableRestricted })}
          />
          {form.tableRestricted && (
            <div className="flex flex-col rounded-md bg-surface-container px-3 py-1">
              {tables?.length ? (
                tables.map((t) => (
                  <label key={t.id} className="flex min-h-11 items-center gap-2 text-label-md text-on-surface">
                    <input
                      type="checkbox"
                      checked={form.restrictedTableIds.includes(t.id)}
                      onChange={(e) =>
                        setForm((f) => ({
                          ...f,
                          restrictedTableIds: e.target.checked
                            ? [...f.restrictedTableIds, t.id]
                            : f.restrictedTableIds.filter((id) => id !== t.id),
                        }))
                      }
                    />
                    {t.label || `Mesa ${t.tableNumber}`}
                  </label>
                ))
              ) : (
                <p className="py-2 text-label-sm text-on-surface-variant">
                  {tablesError ? "No se pudieron cargar las mesas." : 'Todavía no agregaste ninguna mesa en "Mesas / QR".'}
                </p>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

// Una tienda que dejó de ser restaurante y conserva un producto marcado "solo para la mesa": aquí puede volver a mostrarlo.
export function HiddenTableProductSection({ form, setForm }) {
  return (
    <div className={BOX}>
      <SwitchRow
        label="Mostrar en mi tienda"
        help="Este producto quedó marcado solo para la mesa y tu tienda ya no usa mesas."
        checked={!form.hiddenFromStore}
        onToggle={() => setForm((f) => ({ ...f, hiddenFromStore: !f.hiddenFromStore }))}
      />
    </div>
  );
}
