import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { Flame } from "lucide-react";
import { api } from "../lib/api.js";
import { formatPrice } from "../lib/format.js";
import { Chip, ChipRow } from "./ui/Chip.jsx";
import { AddToCartControl } from "./AddToCartControl.jsx";
import { ProductCard, PRODUCT_GRID_CLASS } from "./ProductCard.jsx";

const FIRST_CHUNK = 4;
const CHUNK = 8;
const FEATURED_MIN_PRODUCTS = 6;

function imgUrl(path) {
  if (!path) return null;
  return /^https?:\/\//.test(path) ? path : `${api.defaults.baseURL}${path}`;
}

const onSale = (p) => Number(p.oldPrice) > Number(p.price);
const discountOf = (p) => (onSale(p) ? Math.round(100 - (Number(p.price) / Number(p.oldPrice)) * 100) : 0);
const time = (p) => new Date(p.createdAt ?? 0).getTime();

// Producto destacado de la semana: el más vendido, en grande, arriba de la cuadrícula.
function FeaturedProduct({ product: p, vendor }) {
  const discount = discountOf(p);
  return (
    <div className="mb-6">
      <p className="mb-2 text-[11px] font-bold uppercase tracking-wider text-secondary">Destacado de la semana</p>
      <div className="overflow-hidden rounded-3xl bg-surface-container-lowest shadow-[0_2px_8px_rgba(27,27,29,0.1)] sm:flex">
        <Link to={`/producto/${vendor.slug}/${p.slug}`} className="relative block aspect-[16/10] bg-surface-container sm:aspect-auto sm:w-1/2" onClick={() => api.post(`/products/${p.id}/track-click`, { source: "store" }).catch(() => {})}>
          {p.images?.[0] && <img src={imgUrl(p.images[0])} alt={p.name} className="h-full w-full object-cover" />}
          <span className="absolute left-3 top-3 flex items-center gap-1 rounded-full bg-primary px-3 py-1 text-[11px] font-bold text-white">
            <Flame className="h-3.5 w-3.5" aria-hidden="true" /> Más vendido
          </span>
          {discount > 0 && <span className="absolute right-3 top-3 rounded-full bg-error px-3 py-1 text-[11px] font-bold text-white">-{discount}%</span>}
        </Link>
        <div className="flex flex-1 items-center gap-3 p-4 sm:p-6">
          <Link to={`/producto/${vendor.slug}/${p.slug}`} className="min-w-0 flex-1">
            <h3 className="font-display text-[16px] font-bold leading-snug text-on-surface sm:text-[20px]">{p.name}</h3>
            <div className="mt-1.5 flex flex-wrap items-baseline gap-2">
              <span className="font-display text-[20px] font-extrabold text-on-surface">{formatPrice(p.price, p.currency)}</span>
              {onSale(p) && <span className="text-[12.5px] text-outline line-through">{formatPrice(p.oldPrice, p.currency)}</span>}
            </div>
          </Link>
          <div className="flex-shrink-0" onClick={(e) => e.stopPropagation()}>
            <AddToCartControl product={{ ...p, vendorId: vendor.id, vendor }} size="sm" variant="circle" />
          </div>
        </div>
      </div>
    </div>
  );
}

// Las ofertas de la tienda se reparten entre los productos: una, a ancho completo, o varias en una fila que se desliza (así
// diez ofertas ocupan lo mismo que una).
function OffersSlot({ offers, vendorName, OfferCoupon }) {
  if (!offers.length) return null;
  if (offers.length === 1) return <div className="my-4"><OfferCoupon offer={offers[0]} vendorName={vendorName} /></div>;
  return (
    <div className="my-4 flex snap-x snap-proximity gap-3 overflow-x-auto pb-2 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
      {offers.map((o) => (
        <div key={o.id} className="w-[min(88%,340px)] flex-shrink-0 snap-start">
          <OfferCoupon offer={o} vendorName={vendorName} />
        </div>
      ))}
    </div>
  );
}

// Catálogo vivo de la tienda: producto destacado, filtros (Para ti, Nuevos, Más vendidos, Ofertas) y ofertas mezcladas entre los
// productos. "Para ti" respeta el orden del servidor (que ya pone arriba lo nuevo y lo que más se vende).
export function StoreCatalogFeed({ products, vendor, offers = [], OfferCoupon }) {
  const [tab, setTab] = useState("foryou");
  const deals = useMemo(() => products.filter(onSale), [products]);
  const best = useMemo(() => products.filter((p) => p.isBestSeller), [products]);
  const featured = tab === "foryou" && products.length >= FEATURED_MIN_PRODUCTS ? best[0] ?? null : null;

  const list = useMemo(() => {
    if (tab === "new") return [...products].sort((a, b) => time(b) - time(a));
    if (tab === "best") return [...best, ...products.filter((p) => !p.isBestSeller)];
    if (tab === "deals") return deals;
    return featured ? products.filter((p) => p.id !== featured.id) : products;
  }, [tab, products, best, deals, featured]);

  const showOffers = offers.length > 0 && (tab === "foryou" || tab === "deals");
  // Cortes de la cuadrícula: después de 4 productos y luego cada 8. Con pocos productos, las ofertas van al final.
  const chunks = [];
  let from = 0;
  let size = FIRST_CHUNK;
  while (from < list.length) {
    chunks.push(list.slice(from, from + size));
    from += size;
    size = CHUNK;
  }
  if (!chunks.length) chunks.push([]);
  const slotCount = showOffers ? Math.min(offers.length, chunks.length) : 0;
  const slots = Array.from({ length: slotCount }, () => []);
  if (showOffers) offers.forEach((o, i) => slots[i % slotCount].push(o));

  return (
    <div>
      {featured && <FeaturedProduct product={featured} vendor={vendor} />}
      <ChipRow className="mb-4" label="Ordenar productos">
        <Chip active={tab === "foryou"} onClick={() => setTab("foryou")}>Para ti</Chip>
        <Chip active={tab === "new"} onClick={() => setTab("new")}>Nuevos</Chip>
        <Chip active={tab === "best"} count={best.length || undefined} onClick={() => setTab("best")}>Más vendidos</Chip>
        {(deals.length > 0 || offers.length > 0) && <Chip active={tab === "deals"} count={deals.length || undefined} onClick={() => setTab("deals")}>Ofertas</Chip>}
      </ChipRow>
      {!list.length && <p className="text-body-md text-on-surface-variant">No hay productos en esta lista.</p>}
      {chunks.map((chunk, i) => (
        <div key={i}>
          {chunk.length > 0 && (
            <div className={PRODUCT_GRID_CLASS}>
              {chunk.map((p) => (
                <ProductCard key={p.id} product={p} vendor={vendor} hideVendor trackSource="store" />
              ))}
            </div>
          )}
          {slots[i] && <OffersSlot offers={slots[i]} vendorName={vendor.companyName} OfferCoupon={OfferCoupon} />}
        </div>
      ))}
    </div>
  );
}
