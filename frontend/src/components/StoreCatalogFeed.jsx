import { useMemo, useState } from "react";
import { PRODUCT_GRID_CLASS, ProductCard } from "./ProductCard.jsx";
import { ProductShowcase } from "./ProductShowcase.jsx";
import { SectionHead } from "./SectionHead.jsx";

const OFFERED_FIRST = 6;
const BLOCK = "mt-8 md:mt-11";

// Las ofertas de la tienda que no son de un producto (o cuyo producto no está a la vista) se reparten en la cuadrícula: una a
// ancho completo, o varias en una fila que se desliza (diez ofertas ocupan lo mismo que una).
function OffersSlot({ offers, vendorName, OfferCoupon }) {
  if (!offers?.length) return null;
  if (offers.length === 1) return <div className="my-5"><OfferCoupon offer={offers[0]} vendorName={vendorName} /></div>;
  return (
    <div className="my-5 flex snap-x snap-proximity gap-3 overflow-x-auto pb-2 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
      {offers.map((o) => (
        <div key={o.id} className="w-[min(88%,340px)] flex-shrink-0 snap-start">
          <OfferCoupon offer={o} vendorName={vendorName} />
        </div>
      ))}
    </div>
  );
}

// Productos con oferta propia: cada uno sale con su tarjeta de siempre y, pegada debajo, su oferta (descuento y código). Nunca
// quedan sueltos entre los demás. Con muchos se muestran los primeros y un botón abre el resto.
function OfferedProducts({ items, vendor, OfferTag }) {
  const [all, setAll] = useState(false);
  const shown = all ? items : items.slice(0, OFFERED_FIRST);
  const few = items.length < 4;
  return (
    <section className={BLOCK} aria-label="Ofertas en productos">
      <SectionHead title="Ofertas en productos" subtitle={`Descuentos de ${vendor.companyName}: aplica el código en el carrito`} />
      {/* Con pocas ofertas (menos de 4) la franja ocupa lo que ocupan sus tarjetas, no toda la pantalla (medianas y grandes). */}
      <div
        className={`rounded-[26px] bg-primary-container p-3 sm:p-4 ${few ? "md:[max-width:var(--band-md)] lg:[max-width:var(--band-lg)]" : ""}`}
        style={few ? { "--band-md": `${items.length * 25 + 2}%`, "--band-lg": `${items.length * 20 + 2}%` } : undefined}
      >
        <div className={few ? "grid grid-cols-2 gap-4 sm:grid-cols-3 sm:gap-5 md:[grid-template-columns:repeat(var(--n),minmax(0,1fr))]" : PRODUCT_GRID_CLASS} style={few ? { "--n": items.length } : undefined}>
          {shown.map(({ product, offer }) => (
            <div key={offer.id} className="flex flex-col gap-2">
              <ProductCard product={product} vendor={vendor} hideVendor trackSource="store" />
              <OfferTag offer={offer} />
            </div>
          ))}
        </div>
        {items.length > OFFERED_FIRST && (
          <button
            type="button"
            onClick={() => setAll((v) => !v)}
            className="mx-auto mt-3 flex min-h-11 items-center rounded-xl border-[1.5px] border-white/30 px-5 text-[13.5px] font-bold text-white hover:bg-white/10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
          >
            {all ? "Ver menos" : `Ver las ${items.length} ofertas`}
          </button>
        )}
      </div>
    </section>
  );
}

// Catálogo de la tienda con el mismo diseño de la portada del sitio (ProductShowcase: filas, "Rebajados", "Recién publicados" y
// "Más productos"). Las ofertas van en dos lugares según de qué son: la de un producto, pegada a ese producto en "Ofertas en
// productos"; la de toda la tienda, intercalada entre los bloques donde más se ve.
export function StoreCatalogFeed({ products, vendor, offers = [], OfferCoupon, OfferTag, visitSeed }) {
  const { offered, rest, general } = useMemo(() => {
    const byId = new Map(products.map((p) => [p.id, p]));
    const offeredItems = [];
    const general = [];
    for (const offer of offers) {
      const product = offer.productOnly && offer.product ? byId.get(offer.product.id) : null;
      if (product && !offeredItems.some((x) => x.product.id === product.id)) offeredItems.push({ product, offer });
      else general.push(offer);
    }
    const taken = new Set(offeredItems.map((x) => x.product.id));
    return { offered: offeredItems, rest: products.filter((p) => !taken.has(p.id)), general };
  }, [products, offers]);

  const newest = useMemo(() => [...rest].sort((a, b) => new Date(b.createdAt ?? 0) - new Date(a.createdAt ?? 0)), [rest]);
  const slotKeys = ["afterHead", "afterRecent", "afterSale"];
  const slots = {};
  slotKeys.forEach((key, i) => {
    const mine = general.filter((_, n) => n % slotKeys.length === i);
    if (mine.length) slots[key] = <OffersSlot offers={mine} vendorName={vendor.companyName} OfferCoupon={OfferCoupon} />;
  });

  return (
    <div>
      {offered.length > 0 && <OfferedProducts items={offered} vendor={vendor} OfferTag={OfferTag} />}
      <div className={offered.length ? BLOCK : undefined}>
        {offered.length > 0 && <SectionHead title="Todos los productos" />}
        <ProductShowcase
          products={rest}
          newest={newest}
          total={Math.max(0, (vendor.productCount ?? products.length) - offered.length)}
          stateKey={`${vendor.slug}|${visitSeed}`}
          trackSource="store"
          vendor={vendor}
          scoped
          slots={slots}
        />
      </div>
    </div>
  );
}
