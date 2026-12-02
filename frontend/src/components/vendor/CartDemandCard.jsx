import { useState } from "react";
import { Link } from "react-router-dom";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { ShoppingCart, Tag, X, ImageOff, Pause, Play } from "lucide-react";
import { api } from "../../lib/api.js";
import toast from "../../lib/toast.jsx";
import { imgUrl } from "../../lib/imgUrl.js";
import { formatPrice } from "../../lib/format.js";
import { Button } from "../ui/Button.jsx";
import { Input } from "../ui/Input.jsx";
import { CARD, CardHeader } from "../dashboard/DashboardCard.jsx";

// Productos de la tienda que la gente agregó al carrito (veces en 7 días y carritos que los tienen ahora) y el botón para
// lanzarles una oferta. `compact`: la versión del resumen del panel. Sin ningún producto no se muestra ningún número.
const MANY = 10;
const countText = ({ times, carts }) =>
  [
    times ? `Agregado ${times} ${times === 1 ? "vez" : "veces"} en 7 días` : null,
    carts ? `${times ? "ahora " : "Ahora "}en ${carts} ${carts === 1 ? "carrito" : "carritos"}` : null,
  ]
    .filter(Boolean)
    .join(", ");

// Estado de la oferta de un producto con el botón para pausarla o reanudarla justo al lado.
function OfferStatus({ offer }) {
  const queryClient = useQueryClient();
  const toggle = useMutation({
    mutationFn: async () => (await api.post(`/store-offers/${offer.id}/pause`, { paused: offer.active })).data,
    onSuccess: () => {
      toast.success(offer.active ? "Oferta en pausa: ya no se muestra ni se puede usar su código." : "Oferta reanudada.");
      ["cart-demand", "my-products", "my-store-offers", "my-discount-codes"].forEach((key) => queryClient.invalidateQueries({ queryKey: [key] }));
    },
    onError: (err) => toast.error(err.response?.data?.error ?? "No se pudo cambiar la oferta."),
  });
  return (
    <div className="ml-auto flex flex-wrap items-center gap-1.5">
      <span className={`rounded-full px-3 py-1.5 text-[12px] font-bold ${offer.suspended ? "bg-error/10 text-error" : offer.active ? "bg-verified/10 text-verified-dark" : "bg-surface-container-high text-on-surface-variant"}`}>
        {offer.suspended ? "Oferta suspendida" : offer.active ? "Con oferta activa" : "Oferta en pausa"}
      </span>
      {offer.canToggle && !offer.suspended && (
        <button
          type="button"
          onClick={() => toggle.mutate()}
          disabled={toggle.isPending}
          className="flex min-h-11 items-center gap-1 rounded-full px-3 text-[12px] font-bold text-tertiary-accent hover:bg-tertiary-accent/10 disabled:opacity-60"
        >
          {offer.active ? <Pause className="h-3.5 w-3.5" aria-hidden="true" /> : <Play className="h-3.5 w-3.5" aria-hidden="true" />}
          {toggle.isPending ? "..." : offer.active ? "Pausar" : "Reanudar"}
        </button>
      )}
    </div>
  );
}

export function CartDemandCard({ compact = false, canWrite = false, showEmpty = false, offersPath = null }) {
  const [target, setTarget] = useState(null);
  const { data } = useQuery({ queryKey: ["cart-demand"], queryFn: async () => (await api.get("/store-offers/me/cart-demand")).data, refetchInterval: 5 * 60 * 1000 });
  if (!data || (!data.products.length && !showEmpty)) return null;
  const list = compact ? data.products.slice(0, 4) : data.products;

  return (
    <section className={`${CARD} mb-5 p-5`}>
      <CardHeader icon={ShoppingCart} tone="orange" title="En los carritos de tus clientes" subtitle="Personas que ya eligieron tu producto" />
      {!data.products.length ? (
        <p className="mt-3 text-[13px] text-on-surface-variant">Cuando alguien agregue un producto tuyo al carrito, aparece aquí y puedes lanzarle una oferta.</p>
      ) : (
        <ul className="mt-3 divide-y divide-surface-container">
          {list.map((p) => (
            <li key={p.productId} className="flex flex-wrap items-center gap-3 py-3 first:pt-0 last:pb-0">
              <div className="flex h-12 w-12 flex-shrink-0 items-center justify-center overflow-hidden rounded-xl bg-surface-container">
                {p.image ? <img src={imgUrl(p.image)} alt="" className="h-full w-full object-cover" /> : <ImageOff className="h-4 w-4 text-outline" aria-hidden="true" />}
              </div>
              <div className="min-w-[160px] flex-1">
                <p className="break-words text-[13.5px] font-semibold text-on-surface">{p.name}</p>
                <p className="text-[12.5px] text-on-surface-variant">{countText(p)}</p>
                {p.carts >= MANY && !p.offer && <p className="mt-0.5 text-[12px] font-bold text-secondary">Mucho interés: buen momento para una oferta.</p>}
              </div>
              {p.offer && <OfferStatus offer={p.offer} />}
              {!compact &&
                (p.offer ? null : (
                  canWrite &&
                  !data.offerBlocked &&
                  !data.offerLimit &&
                  p.carts > 0 && (
                    <Button className="ml-auto rounded-full font-bold" onClick={() => setTarget(p)}>
                      <Tag className="mr-1.5 h-4 w-4" aria-hidden="true" /> Lanzar oferta
                    </Button>
                  )
                ))}
            </li>
          ))}
        </ul>
      )}
      {data.products.length > 0 && data.offerBlocked && (
        <p className="mt-3 rounded-xl bg-surface-container px-3.5 py-2.5 text-[12.5px] text-on-surface">
          Todavía no puedes lanzarles una oferta. {data.offerBlocked}{" "}
          <Link to="/vendedor/verificacion" className="font-bold text-tertiary-accent underline">
            Ver planes y verificación
          </Link>
        </p>
      )}
      {!compact && data.products.length > 0 && data.offerLimit && (
        <p className="mt-3 rounded-xl bg-surface-container px-3.5 py-2.5 text-[12.5px] text-on-surface">{data.offerLimit}</p>
      )}
      {compact && offersPath && !data.offerBlocked && !data.offerLimit && (
        <Link to={offersPath} className="mt-3 inline-flex min-h-11 items-center text-[13px] font-bold text-tertiary-accent underline">
          Lanzar una oferta
        </Link>
      )}
      {target && <CartOfferModal product={target} onClose={() => setTarget(null)} />}
    </section>
  );
}

const DAYS = [3, 7, 15];

function CartOfferModal({ product, onClose }) {
  const queryClient = useQueryClient();
  const [percent, setPercent] = useState("10");
  const [days, setDays] = useState(7);
  const value = Number(percent);
  const valid = Number.isInteger(value) && value >= 1 && value <= 90;

  const launch = useMutation({
    mutationFn: async () => (await api.post("/store-offers/cart", { productId: product.productId, percent: value, days })).data,
    onSuccess: ({ holders }) => {
      toast.success(
        holders > 0
          ? `Oferta publicada. Avisamos a ${holders === 1 ? "1 cliente con cuenta que lo tiene" : `${holders} clientes con cuenta que lo tienen`} en su carrito.`
          : "Oferta publicada. La verán en su carrito quienes tengan este producto."
      );
      for (const key of ["cart-demand", "my-store-offers", "my-discount-codes"]) queryClient.invalidateQueries({ queryKey: [key] });
      onClose();
    },
    onError: (err) => toast.error(err.response?.data?.error ?? "No se pudo publicar la oferta."),
  });

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-inverse-surface/40 p-4" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal-panel-6 w-full max-w-md rounded-2xl bg-surface-container-lowest p-6" role="dialog" aria-modal="true" aria-labelledby="cart-offer-title">
        <div className="mb-3 flex items-start justify-between gap-3">
          <h3 id="cart-offer-title" className="text-title-lg text-on-surface">Oferta para carritos</h3>
          <button type="button" onClick={onClose} aria-label="Cerrar" className="-mr-2 -mt-2 flex h-11 w-11 items-center justify-center rounded-full text-outline hover:bg-surface-variant">
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
        <p className="mb-4 text-[13px] text-on-surface-variant">
          <strong className="text-on-surface">{product.name}</strong>. {countText(product)}. El descuento vale solo para este producto y lo ven en su carrito.
        </p>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (valid) launch.mutate();
          }}
          className="flex flex-col gap-4"
        >
          <div>
            <Input label="Descuento (%)" type="number" inputMode="numeric" min={1} max={90} step={1} required value={percent} onChange={(e) => setPercent(e.target.value)} />
            <p className="mt-1.5 text-[12.5px] text-on-surface-variant" aria-live="polite">
              {valid
                ? `Cada unidad pasa de ${formatPrice(product.price, product.currency)} a ${formatPrice(Math.round(product.price * (100 - value)) / 100, product.currency)}.`
                : "Escribe un número entero entre 1 y 90."}
            </p>
          </div>
          <div>
            <span className="mb-1.5 block text-label-md text-on-surface-variant">Cuánto dura</span>
            <div role="group" aria-label="Cuánto dura" className="flex gap-2">
              {DAYS.map((d) => (
                <button
                  key={d}
                  type="button"
                  aria-pressed={days === d}
                  onClick={() => setDays(d)}
                  className={`min-h-11 flex-1 rounded-full border text-[13px] font-bold transition-colors ${days === d ? "border-primary bg-primary text-on-primary" : "border-outline-variant text-on-surface hover:bg-surface-container"}`}
                >
                  {d} días
                </button>
              ))}
            </div>
          </div>
          <div className="flex gap-3 pt-1">
            <Button type="button" variant="outline" className="flex-1" onClick={onClose}>
              Cancelar
            </Button>
            <Button type="submit" className="flex-1" disabled={!valid || launch.isPending}>
              {launch.isPending ? "Publicando..." : "Publicar oferta"}
            </Button>
          </div>
        </form>
      </div>
    </div>
  );
}
