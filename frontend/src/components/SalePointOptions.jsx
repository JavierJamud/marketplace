import { formatPrice } from "../lib/format.js";
import { stockAt } from "../lib/cartPoints.js";

// La lista de puntos de venta para elegir uno (ficha del producto y ventana al agregar al carrito).

export const pointPlace = (o) => [o.municipalityName, o.provinceName, o.countryName].filter(Boolean).filter((x, i, a) => a.indexOf(x) === i).join(", ");
export const pointWays = (o) => (o.pickup && o.delivery ? "Recogida o entrega" : o.pickup ? "Solo recogida" : "Solo entrega a domicilio");

export function SalePointOptions({ options, size = null, value, onChange, name }) {
  return (
    <fieldset className="space-y-2">
      <legend className="sr-only">Punto de venta</legend>
      {options.map((o) => {
        const stock = stockAt(o, size);
        const out = stock <= 0;
        const checked = value === o.pointId;
        return (
          <label
            key={o.pointId}
            className={`flex min-h-11 items-start gap-3 rounded-xl border p-3 ${out ? "cursor-not-allowed border-outline-variant opacity-60" : "cursor-pointer"} ${checked ? "border-primary bg-surface-container-low ring-1 ring-primary" : "border-outline-variant"}`}
          >
            <input type="radio" name={name} className="mt-1 h-4 w-4 flex-shrink-0 accent-primary" checked={checked} disabled={out} onChange={() => onChange(o.pointId)} />
            <span className="min-w-0 flex-1">
              <span className="flex flex-wrap items-baseline justify-between gap-x-3">
                <span className="break-words text-[14px] font-bold text-on-surface">{o.name}</span>
                <span className="whitespace-nowrap text-[14px] font-bold text-on-surface">{formatPrice(o.price, o.currency)}</span>
              </span>
              {pointPlace(o) && pointPlace(o) !== o.name && <span className="block break-words text-[12.5px] text-on-surface-variant">{pointPlace(o)}</span>}
              <span className="block text-[12.5px] text-on-surface-variant">
                {out ? "Agotado aquí" : o.unlimitedStock ? "Disponible" : `${stock} ${stock === 1 ? "disponible" : "disponibles"}`}. {pointWays(o)}
              </span>
              {o.servesZone === false && <span className="block text-[12.5px] text-on-surface-variant">No llega a tu zona{o.pickup ? ": solo si lo recoges allí" : ""}</span>}
            </span>
          </label>
        );
      })}
    </fieldset>
  );
}
