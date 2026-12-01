import { Link } from "react-router-dom";
import { MapPin, Star, Truck } from "lucide-react";
import { api } from "../lib/api.js";
import { imgUrl, thumbUrl } from "../lib/imgUrl.js";
import { isWaitingImage } from "../lib/imageStates.js";
import { formatPrice } from "../lib/format.js";
import { shippingAt } from "../lib/shipping.js";
import { conditionLabel, isNotNew } from "../lib/productCondition.js";
import { VerifiedBadge } from "./ui/VerifiedBadge.jsx";
import { AddToCartControl } from "./AddToCartControl.jsx";

// Tarjeta horizontal de un producto destacado (product.highlight, que arma el servidor: lib/productHighlights.js). Va entre
// las tarjetas normales de la portada y alterna el lado de la foto (`flip`). La foto se ve entera. Su ancho cambia según las
// columnas que ocupa, así que se ajusta por el ancho de su contenedor (el padre declara container-type): desde 440px la foto,
// el nombre y el precio crecen, y desde 700px crecen otra vez. El botón del carrito va siempre abajo a la derecha de la
// tarjeta; con la foto a la derecha queda sobre ella.
export function HighlightProductCard({ product, flip = false, trackSource = "home" }) {
  const v = product.vendor;
  const firstImage = product.images?.[0];
  const image = imgUrl(firstImage);
  const thumb = thumbUrl(firstImage);
  const hasOldPrice = product.oldPrice != null && Number(product.oldPrice) > Number(product.price);
  const points = product.salePoints ?? [];
  const shownPoint = points.find((o) => o.pointId === product.pointId) ?? points[0];
  const placeLabel = shownPoint?.name ?? v?.locations?.[0]?.municipality?.name ?? v?.locations?.[0]?.province?.name ?? null;
  const shipping = shippingAt(product, v, shownPoint);

  const control = (
    // Sobre blanco (las tallas y el contador usan texto oscuro) y sin abrir el producto.
    <div
      data-cart-control
      className={`rounded bg-surface-container-lowest text-on-surface empty:hidden ${flip ? "absolute bottom-3 right-3 shadow-lg [@container(min-width:440px)]:bottom-4 [@container(min-width:440px)]:right-4" : "ml-auto"}`}
      onClick={(e) => {
        e.preventDefault();
        e.stopPropagation();
      }}
      onMouseDown={(e) => e.stopPropagation()}
    >
      <AddToCartControl product={product} />
    </div>
  );

  return (
    <Link
      to={`/producto/${v?.slug}/${product.slug}`}
      onClick={() => api.post(`/products/${product.id}/track-click`, { source: trackSource }).catch(() => {})}
      className={`relative grid h-full min-h-[188px] overflow-hidden rounded-[22px] bg-primary-container text-white shadow-[0_1px_3px_rgba(27,27,29,0.12)] transition-shadow hover:shadow-lg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-tertiary-accent ${
        flip
          ? "grid-cols-[minmax(0,1fr)_42%] [@container(min-width:440px)]:grid-cols-[minmax(0,1fr)_48%]"
          : "grid-cols-[42%_minmax(0,1fr)] [@container(min-width:440px)]:grid-cols-[48%_minmax(0,1fr)]"
      }`}
    >
      <div className={`relative m-1.5 overflow-hidden rounded-[17px] bg-white ${flip ? "order-2" : ""}`}>
        {thumb && (
          <img
            src={thumb}
            alt={product.name}
            loading="lazy"
            className="absolute inset-0 h-full w-full object-contain p-0.5"
            onError={(e) => {
              if (isWaitingImage(e.currentTarget)) return;
              if (e.currentTarget.src !== image) {
                e.currentTarget.onerror = null;
                e.currentTarget.src = image;
              }
            }}
          />
        )}
      </div>
      <div className={`flex min-w-0 flex-col py-3 [@container(min-width:440px)]:py-4 ${flip ? "pl-3 pr-1.5 [@container(min-width:440px)]:pl-4" : "pl-1.5 pr-3 [@container(min-width:440px)]:pl-2.5 [@container(min-width:440px)]:pr-4"}`}>
        <div className="mb-1.5 flex flex-col items-start gap-1">
          <span className="rounded-md bg-secondary-container px-2 py-0.5 text-[11px] font-extrabold text-on-secondary-container [@container(min-width:440px)]:text-[12px]">{product.highlight.label}</span>
          <span className="text-[11.5px] leading-4 text-white/80 [@container(min-width:440px)]:text-[12.5px]">
            {product.highlight.reason}
            {isNotNew(product.condition) && ` · ${conditionLabel(product.condition)}`}
          </span>
        </div>
        <span className="line-clamp-2 text-[13.5px] font-bold leading-[18px] [@container(min-width:440px)]:text-[17px] [@container(min-width:440px)]:leading-[22px] [@container(min-width:700px)]:text-[21px] [@container(min-width:700px)]:leading-7">
          {product.name}
        </span>
        <div className="mt-1 flex min-w-0 items-center gap-1.5">
          <span className="truncate text-[11.5px] font-bold text-[#9adbd9] [@container(min-width:440px)]:text-[12.5px]">{v?.companyName}</span>
          {v?.isVerified && <VerifiedBadge size="sm" />}
          {product.reviewCount > 0 && (
            <span className="flex flex-shrink-0 items-center gap-0.5 text-[11px] font-semibold text-white">
              <Star className="h-3 w-3 fill-secondary-container text-secondary-container" aria-hidden="true" />
              <span className="sr-only">Calificación </span>
              {Number(product.rating).toFixed(1)}
            </span>
          )}
        </div>
        {placeLabel && (
          <div className="mt-0.5 flex min-w-0 items-center gap-1 text-[11px] text-white/75 [@container(min-width:440px)]:text-[12px]">
            <MapPin className="h-3 w-3 flex-shrink-0" aria-hidden="true" />
            <span className="truncate">{placeLabel}</span>
            {points.length > 1 && <span className="flex-shrink-0">y {points.length - 1} más</span>}
          </div>
        )}
        {product.description && (
          <p className="mt-2 text-[12px] leading-[17px] text-white/80 max-sm:hidden sm:line-clamp-2 [@container(min-width:440px)]:line-clamp-3 [@container(min-width:700px)]:line-clamp-4 [@container(min-width:700px)]:text-[13.5px] [@container(min-width:700px)]:leading-5">
            {product.description}
          </p>
        )}
        <div className="mt-1.5 flex min-w-0 items-center gap-1 text-[11px] text-white/75 [@container(min-width:440px)]:text-[12px]" title={shipping.text}>
          <Truck className="h-3 w-3 flex-shrink-0" aria-hidden="true" />
          <span className="truncate">{shipping.short}</span>
        </div>
        {/* Precio y botón pegados al borde inferior. */}
        <div className="mt-auto flex flex-wrap items-end justify-between gap-x-2 gap-y-1.5 pt-2">
          <div className="flex min-h-11 flex-col justify-end">
            <span className="whitespace-nowrap font-display text-[17px] font-extrabold leading-6 text-secondary-container [@container(min-width:440px)]:text-[23px] [@container(min-width:440px)]:leading-7 [@container(min-width:700px)]:text-[28px] [@container(min-width:700px)]:leading-9">
              {formatPrice(product.price, product.currency)}
            </span>
            {hasOldPrice && <span className="text-[11.5px] leading-tight text-white/75 line-through [@container(min-width:440px)]:text-[13px]">{formatPrice(product.oldPrice, product.currency)}</span>}
          </div>
          {!flip && control}
        </div>
      </div>
      {flip && control}
    </Link>
  );
}
