import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { Flame, Tag } from "lucide-react";
import { api } from "../../lib/api.js";
import { useZone } from "../../context/LocationContext.jsx";
import { imgUrl, thumbUrl } from "../../lib/imgUrl.js";
import { formatPrice } from "../../lib/format.js";
import { OffersSlider } from "../OffersSlider.jsx";
import { AutoCarouselLazy as AutoCarousel } from "../AutoCarouselLazy.jsx";

// Panel junto al título del catálogo (a la derecha en escritorio, debajo en el teléfono). Muestra las ofertas vigentes de la
// plataforma de una en una; si no hay ninguna, pasa un carrusel con los productos en oferta y los más vendidos. Sin nada que
// mostrar no ocupa lugar.
const MAX_PRODUCTS = 8;

const pctOff = (p) => (p.oldPrice != null && Number(p.oldPrice) > Number(p.price) ? Math.round(100 - (Number(p.price) / Number(p.oldPrice)) * 100) : 0);

function ProductSlide({ product }) {
  const off = pctOff(product);
  const sold = product.salesCount > 0;
  const photo = product.images?.[0];
  return (
    <Link
      to={`/producto/${product.vendor?.slug}/${product.slug}`}
      onClick={() => api.post(`/products/${product.id}/track-click`, { source: "catalog-spotlight" }).catch(() => {})}
      className="group flex h-full w-full overflow-hidden rounded-3xl border border-surface-container-high bg-surface-container-lowest shadow-sm transition-shadow hover:shadow-lg [container-type:size]"
    >
      <div className="relative aspect-square h-full flex-shrink-0 bg-surface-container">
        {photo && (
          <img
            src={thumbUrl(photo)}
            onError={(e) => {
              if (e.currentTarget.src !== imgUrl(photo)) e.currentTarget.src = imgUrl(photo);
            }}
            alt=""
            loading="lazy"
            draggable={false}
            className="h-full w-full object-cover"
          />
        )}
      </div>
      <div className="flex min-w-0 flex-1 flex-col justify-center gap-1 p-3.5">
        <span className={`inline-flex w-fit items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-bold ${off ? "bg-error text-white" : "bg-secondary-container text-on-secondary-container"}`}>
          {off ? <Tag className="h-3 w-3" aria-hidden="true" /> : <Flame className="h-3 w-3" aria-hidden="true" />}
          {off ? `En oferta −${off} %` : "Más vendido"}
        </span>
        <p className="line-clamp-2 font-display text-[15px] font-extrabold leading-tight text-on-surface">{product.name}</p>
        {product.vendor?.companyName && <p className="truncate text-[12px] text-on-surface-variant">{product.vendor.companyName}</p>}
        <p className="flex flex-wrap items-baseline gap-x-2">
          <span className="text-[16px] font-extrabold text-on-surface">{formatPrice(product.price, product.currency)}</span>
          {off > 0 && <span className="text-[12px] text-outline line-through">{formatPrice(product.oldPrice, product.currency)}</span>}
          {!off && sold && <span className="text-[11.5px] text-outline">{product.salesCount} vendidos</span>}
        </p>
      </div>
    </Link>
  );
}

export function CatalogSpotlight() {
  const { zoneParams, zoneKey, waiting } = useZone();
  const { data: offers, status: offersStatus } = useQuery({
    queryKey: ["home-active-offers", zoneKey],
    queryFn: async () => (await api.get("/offers/active", { params: zoneParams })).data.offers,
    enabled: !waiting,
  });
  const noOffers = offersStatus === "success" && !offers?.length;
  // Sin ofertas: los productos con descuento primero y después los más vendidos, sin repetir ninguno.
  const { data: products, isPending: productsPending } = useQuery({
    queryKey: ["catalog-spotlight-products", zoneKey],
    queryFn: async () => {
      const [onSale, best] = await Promise.all([
        api.get("/search", { params: { ...zoneParams, discount: true, sort: "sales", page: 1 } }).then((r) => r.data.products ?? []),
        api.get("/search", { params: { ...zoneParams, sort: "sales", page: 1 } }).then((r) => r.data.products ?? []),
      ]);
      const seen = new Set();
      return [...onSale, ...best.filter((p) => p.salesCount > 0)].filter((p) => p.vendor?.slug && !seen.has(p.id) && seen.add(p.id)).slice(0, MAX_PRODUCTS);
    },
    enabled: !waiting && noOffers,
    staleTime: 60 * 1000,
  });

  const loading = waiting || offersStatus === "pending" || (noOffers && productsPending);
  if (loading) return <div className="hidden aspect-[12/5] w-full animate-pulse rounded-3xl bg-surface-container lg:block" aria-hidden="true" />;
  if (offers?.length) return <OffersSlider offers={offers} single />;
  if (!products?.length) return null;
  if (products.length === 1) {
    return (
      <div className="aspect-[12/5] w-full">
        <ProductSlide product={products[0]} />
      </div>
    );
  }
  return (
    <AutoCarousel
      items={products}
      getKey={(p) => p.id}
      renderItem={(p) => (
        <div className="aspect-[12/5]">
          <ProductSlide product={p} />
        </div>
      )}
      itemClassName="basis-full"
      align="start"
      delay={4500}
      label="Productos en oferta y más vendidos"
    />
  );
}
