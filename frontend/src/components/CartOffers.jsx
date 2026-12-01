import { useEffect, useState } from "react";
import { useLocation } from "react-router-dom";
import { Tag, X } from "lucide-react";
import { useCart } from "../context/CartContext.jsx";
import { useCartOffers, offerDiscountText, offerUntilText } from "../lib/useCartOffers.js";

const BUTTON = "min-h-11 flex-shrink-0 rounded-full bg-primary-container px-4 text-[13px] font-bold text-on-primary transition-colors hover:bg-primary disabled:opacity-60";

function OfferText({ offer }) {
  return (
    <div className="min-w-0">
      <p className="text-[13.5px] font-bold leading-snug text-on-surface">
        {offerDiscountText(offer)} en {offer.productName}
      </p>
      <p className="mt-0.5 text-[12.5px] leading-snug text-on-surface-variant">
        Te lo ofrece {offer.vendorName} porque está en tu carrito. {offerUntilText(offer)}
      </p>
    </div>
  );
}

// Dentro del carrito, del panel lateral y del pago.
export function CartOfferList({ className = "" }) {
  const { offers, apply, hasDiscount } = useCartOffers();
  if (!offers.length) return null;
  return (
    <ul className={`flex flex-col gap-2 ${className}`}>
      {offers.map((o) => (
        <li key={o.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-2xl border border-secondary-container/60 bg-secondary-container/10 p-3.5">
          <Tag className="h-5 w-5 flex-shrink-0 text-secondary" aria-hidden="true" />
          <div className="min-w-[180px] flex-1">
            <OfferText offer={o} />
          </div>
          <button type="button" className={`${BUTTON} ml-auto`} disabled={apply.isPending} onClick={() => apply.mutate(o)}>
            {hasDiscount ? "Cambiar por esta oferta" : "Usar oferta"}
          </button>
        </li>
      ))}
    </ul>
  );
}

const SEEN_KEY = "zeudin_cart_offers_seen";
function readSeen() {
  try {
    const list = JSON.parse(localStorage.getItem(SEEN_KEY) ?? "[]");
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

// Aviso flotante en el resto del sitio: aparece una vez por oferta a quien tiene el producto en su carrito.
export function CartOfferNotice() {
  const { pathname } = useLocation();
  const { isDrawerOpen, openCart } = useCart();
  const { offers, apply, hasDiscount } = useCartOffers();
  const [seen, setSeen] = useState(readSeen);
  useEffect(() => {
    try {
      localStorage.setItem(SEEN_KEY, JSON.stringify(seen.slice(-50)));
    } catch {
      /* sin almacenamiento: el aviso vuelve a salir al recargar */
    }
  }, [seen]);

  const offer = offers.find((o) => !seen.includes(o.id));
  const visible = !!offer && !isDrawerOpen && !["/carrito", "/checkout"].includes(pathname) && !pathname.startsWith("/mesa/");
  // Mientras está a la vista, el globito de saludo del chat espera: uno encima del otro no se podía leer (index.css).
  useEffect(() => {
    if (!visible) return undefined;
    document.documentElement.setAttribute("data-cart-offer", "");
    return () => document.documentElement.removeAttribute("data-cart-offer");
  }, [visible]);
  if (!visible) return null;
  const dismiss = () => setSeen((list) => [...list, offer.id]);

  return (
    <div
      role="status"
      className="cart-offer-notice fixed inset-x-3 bottom-[92px] z-40 animate-fade-up rounded-3xl border border-secondary-container/60 bg-surface-container-lowest p-4 shadow-[0_18px_44px_-14px_rgba(14,26,40,0.45)] sm:inset-x-auto sm:bottom-6 sm:left-1/2 sm:w-[400px] sm:-translate-x-1/2 sm:animate-none"
    >
      <div className="flex items-start gap-3">
        <span className="flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-full bg-secondary-container text-on-secondary-container">
          <Tag className="h-5 w-5" aria-hidden="true" />
        </span>
        <div className="min-w-0 flex-1">
          <OfferText offer={offer} />
        </div>
        <button type="button" onClick={dismiss} aria-label="Cerrar aviso de oferta" className="-mr-2 -mt-2 flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-full text-outline hover:bg-surface-container">
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>
      <button
        type="button"
        className={`${BUTTON} mt-3 w-full`}
        disabled={apply.isPending}
        onClick={() => apply.mutate(offer, { onSuccess: () => { dismiss(); openCart(); } })}
      >
        {hasDiscount ? "Cambiar mi código por esta oferta" : "Usar oferta y ver mi carrito"}
      </button>
    </div>
  );
}
