import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { ArrowRight, Flame, Sparkles, Tag } from "lucide-react";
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
      className="group flex h-full w-full overflow-hidden rounded-2xl bg-surface-container-lowest"
    >
      {/* La foto entera sobre un fondo suave: nada se recorta. */}
      <div className="relative flex w-[42%] flex-shrink-0 items-center justify-center bg-gradient-to-br from-surface-container-low to-surface-container p-3">
        {photo && (
          <img
            src={thumbUrl(photo)}
            onError={(e) => {
              if (e.currentTarget.src !== imgUrl(photo)) e.currentTarget.src = imgUrl(photo);
            }}
            alt=""
            loading="lazy"
            draggable={false}
            className="h-full w-full object-contain transition-transform duration-300 group-hover:scale-[1.04]"
          />
        )}
        {off > 0 && <span className="absolute left-2 top-2 rounded-full bg-error px-2 py-0.5 text-[11.5px] font-extrabold text-white shadow">−{off} %</span>}
      </div>
      <div className="flex min-w-0 flex-1 flex-col justify-center gap-1 p-4">
        <span className={`inline-flex w-fit items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-bold ${off ? "bg-error/10 text-error" : "bg-secondary-container/60 text-on-secondary-container"}`}>
          {off ? <Tag className="h-3 w-3" aria-hidden="true" /> : <Flame className="h-3 w-3" aria-hidden="true" />}
          {off ? "En oferta" : "Más vendido"}
        </span>
        <p className="line-clamp-2 font-display text-[16px] font-extrabold leading-tight text-on-surface">{product.name}</p>
        {product.vendor?.companyName && <p className="truncate text-[12px] text-on-surface-variant">{product.vendor.companyName}</p>}
        <p className="mt-0.5 flex flex-wrap items-baseline gap-x-2">
          <span className="text-[18px] font-extrabold text-on-surface">{formatPrice(product.price, product.currency)}</span>
          {off > 0 && <span className="text-[12px] text-outline line-through">{formatPrice(product.oldPrice, product.currency)}</span>}
          {!off && sold && <span className="text-[11.5px] text-outline">{product.salesCount} vendidos</span>}
        </p>
        <span className="mt-1.5 inline-flex min-h-9 w-fit items-center gap-1.5 rounded-full bg-primary px-4 text-[12.5px] font-bold text-on-primary transition-colors group-hover:bg-primary-container">
          Ver producto <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
        </span>
      </div>
    </Link>
  );
}

// Marco del panel: una franja de color con el nombre de la sección y un acceso a todo lo que está en oferta. Así se entiende de
// un vistazo qué es, aunque cambie lo que muestra por dentro (ofertas de la plataforma o productos).
function Frame({ title, icon: Icon, count, children }) {
  return (
    <section aria-label={title} className="overflow-hidden rounded-3xl border border-primary/15 bg-surface-container-lowest shadow-[0_10px_30px_-14px_rgba(14,26,40,0.35)]">
      <header className="flex items-center justify-between gap-3 bg-primary px-4 py-2.5">
        <span className="flex min-w-0 items-center gap-2 text-[12.5px] font-extrabold uppercase tracking-wide text-white">
          <span className="flex h-6 w-6 flex-shrink-0 items-center justify-center rounded-full bg-secondary-container text-on-secondary-container">
            <Icon className="h-3.5 w-3.5" aria-hidden="true" />
          </span>
          <span className="truncate">{title}</span>
          {count > 1 && <span className="flex-shrink-0 rounded-full bg-white/15 px-2 py-0.5 text-[11px] font-bold normal-case tracking-normal text-white/85">{count}</span>}
        </span>
        <Link to="/catalogo?discount=true" className="inline-flex min-h-9 flex-shrink-0 items-center gap-1 text-[12px] font-bold text-secondary-container hover:underline">
          Ver todas <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
        </Link>
      </header>
      <div className="p-2.5">{children}</div>
    </section>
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
  if (offers?.length) {
    return (
      <Frame title="Ofertas de Baznova" icon={Sparkles} count={offers.length}>
        <OffersSlider offers={offers} single />
      </Frame>
    );
  }
  if (!products?.length) return null;
  return (
    <Frame title="En oferta y más vendidos" icon={Flame} count={products.length}>
      {products.length === 1 ? (
        <div className="aspect-[12/5]">
          <ProductSlide product={products[0]} />
        </div>
      ) : (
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
      )}
    </Frame>
  );
}
