import { useEffect, useId, useRef } from "react";
import { X } from "lucide-react";
import { lockPageScroll } from "../../../lib/scrollLock.js";

// Ventana de las facturas: en el celular ocupa la pantalla desde abajo; en la computadora, centrada. Escape o tocar fuera
// la cierra, y el foco vuelve a donde estaba.
export function Modal({ title, onClose, children, footer, wide = false, z = "z-50" }) {
  const titleId = useId();
  const panel = useRef(null);
  const close = useRef(onClose);
  close.current = onClose;

  useEffect(() => {
    const before = document.activeElement;
    const unlock = lockPageScroll();
    panel.current?.focus();
    const onKey = (e) => {
      // Solo la ventana de arriba atiende Escape.
      const open = [...document.querySelectorAll("[data-invoice-modal]")];
      if (e.key === "Escape" && open[open.length - 1] === panel.current) close.current();
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      unlock();
      before?.focus?.();
    };
  }, []);

  return (
    <div className={`fixed inset-0 ${z} flex items-end justify-center bg-black/45 sm:items-center sm:p-4`} onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div
        ref={panel}
        data-invoice-modal
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        className={`flex max-h-[94dvh] w-full flex-col rounded-t-2xl bg-surface-container-lowest shadow-2xl outline-none motion-safe:animate-modal-pop sm:rounded-2xl ${wide ? "sm:max-w-3xl" : "sm:max-w-lg"}`}
      >
        <div className="flex items-center justify-between gap-3 border-b border-surface-container-high px-4 py-2.5 sm:px-5">
          <h2 id={titleId} className="min-w-0 break-words text-[16px] font-bold text-on-surface">{title}</h2>
          <button type="button" onClick={onClose} aria-label="Cerrar" className="flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-full text-outline hover:bg-surface-container">
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4 sm:px-5">{children}</div>
        {footer && <div className="flex flex-wrap justify-end gap-2 border-t border-surface-container-high px-4 py-3 sm:px-5">{footer}</div>}
      </div>
    </div>
  );
}
