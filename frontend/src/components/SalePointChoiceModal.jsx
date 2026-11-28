import { useEffect, useId, useState } from "react";
import { X } from "lucide-react";
import toast from "../lib/toast.jsx";
import { useCart } from "../context/CartContext.jsx";
import { formatPrice } from "../lib/format.js";
import { canMoveAll, stockAt } from "../lib/cartPoints.js";
import { lockPageScroll } from "../lib/scrollLock.js";
import { Button } from "./ui/Button.jsx";
import { SalePointOptions } from "./SalePointOptions.jsx";

// Al agregar un producto que se vende en varios puntos, cuando no está claro de cuál lo quiere el cliente (o pide uno distinto
// del que ya tiene el carrito). Un pedido sale de un solo punto.
function Dialog({ pending }) {
  const { items, point, choosePoint } = useCart();
  const titleId = useId();
  const { product } = pending;
  const size = product.size ?? null;
  const options = product.salePoints;
  const usable = options.filter((o) => stockAt(o, size) > 0);
  const [selected, setSelected] = useState(
    () => pending.preselected ?? usable.find((o) => o.pointId === point?.pointId)?.pointId ?? usable.find((o) => o.servesZone)?.pointId ?? usable[0]?.pointId ?? null
  );
  const switching = items.length > 0 && point && selected && selected !== point.pointId;
  const keeps = switching && canMoveAll(items, selected);
  const chosen = options.find((o) => o.pointId === selected);

  useEffect(() => lockPageScroll(), []);
  useEffect(() => {
    const onKey = (e) => e.key === "Escape" && choosePoint(null);
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [choosePoint]);

  const confirm = (e) => {
    e.preventDefault();
    const result = choosePoint(selected);
    if (!result) return;
    toast.success(
      result.replaced ? "Carrito nuevo" : result.moved ? "Carrito cambiado de punto" : "Agregado al carrito",
      `${product.name}, en ${chosen.name}`,
      { icon: "cart" }
    );
  };

  return (
    <div className="fixed inset-0 z-[70] flex items-end justify-center bg-black/45 p-3 sm:items-center" onClick={(e) => e.target === e.currentTarget && choosePoint(null)}>
      <form role="dialog" aria-modal="true" aria-labelledby={titleId} onSubmit={confirm} className="flex max-h-[90dvh] w-full max-w-md flex-col rounded-2xl bg-surface-container-lowest shadow-2xl motion-safe:animate-modal-pop">
        <div className="flex items-start justify-between gap-3 px-5 pb-1 pt-4">
          <div className="min-w-0">
            <h2 id={titleId} className="text-[17px] font-bold text-on-surface">¿Dónde lo quieres?</h2>
            <p className="break-words text-[13px] text-on-surface-variant">{product.name}{size ? `, talla ${size}` : ""}</p>
          </div>
          <button type="button" onClick={() => choosePoint(null)} aria-label="Cerrar" className="flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-full text-outline hover:bg-surface-container">
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="overflow-y-auto px-5 py-3">
          <SalePointOptions options={options} size={size} value={selected} onChange={setSelected} name={titleId} />
          {!usable.length && <p role="alert" className="mt-3 text-body-md text-error">Está agotado en todos los puntos.</p>}
          {switching && (
            <p role="status" className="mt-3 rounded-lg bg-[#fff1d6] px-3 py-2 text-[13px] text-[#4a3000]">
              {keeps
                ? `Tu carrito sale de ${point.name}. Pasará entero a ${chosen.name}, con los precios de allí.`
                : `Tu carrito sale de ${point.name} y no todo está en ${chosen.name}. Si continúas, se vacía y empieza un pedido nuevo. Para conservarlo, cancela y termina ese pedido primero.`}
            </p>
          )}
        </div>
        <div className="flex gap-3 border-t border-surface-container-high px-5 py-3">
          <Button type="button" variant="outline" className="flex-1" onClick={() => choosePoint(null)}>Cancelar</Button>
          <Button type="submit" className="flex-1" disabled={!selected}>
            {switching && !keeps ? "Vaciar y agregar" : chosen ? `Agregar, ${formatPrice(chosen.price, chosen.currency)}` : "Agregar"}
          </Button>
        </div>
      </form>
    </div>
  );
}

export function SalePointChoiceModal() {
  const { pendingPoint } = useCart();
  if (!pendingPoint) return null;
  return <Dialog key={`${pendingPoint.product.id}:${pendingPoint.product.size ?? ""}`} pending={pendingPoint} />;
}
