import { useMemo, useState } from "react";
import { PRODUCT_GRID_CLASS, ProductCard } from "./ProductCard.jsx";
import { ProductShelfRow } from "./ProductShelfRow.jsx";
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

const onSale = (p) => Number(p.oldPrice) > Number(p.price);
const time = (p) => new Date(p.createdAt ?? 0).getTime();
const RECENT_DAYS = 90;
const SHELF_MAX = 10;
const FIRST_GRID = 8;
const SORTS = [
  { id: "recommended", label: "Recomendados" },
  { id: "newest", label: "Más nuevos" },
  { id: "priceAsc", label: "Precio: de menor a mayor" },
  { id: "priceDesc", label: "Precio: de mayor a menor" },
];

// Catálogo de la tienda, ordenado como en los grandes mercados: arriba lo que más conviene ver (las ofertas de productos, los
// destacados, lo rebajado y lo nuevo, cada uno en una fila que se desliza) y debajo "Todos los productos", completo, con su
// conteo y con orden. Una fila nunca reemplaza al listado: los productos siguen todos en la cuadrícula de abajo. Las ofertas de
// toda la tienda se intercalan entre una cosa y otra; la de un producto va pegada a ese producto.
export function StoreCatalogFeed({ products, vendor, offers = [], OfferCoupon, OfferTag }) {
  const [sort, setSort] = useState("recommended");
  const { offered, general } = useMemo(() => {
    const byId = new Map(products.map((p) => [p.id, p]));
    const offeredItems = [];
    const general = [];
    for (const offer of offers) {
      const product = offer.productOnly && offer.product ? byId.get(offer.product.id) : null;
      if (product && !offeredItems.some((x) => x.product.id === product.id)) offeredItems.push({ product, offer });
      else general.push(offer);
    }
    return { offered: offeredItems, general };
  }, [products, offers]);

  const shelves = useMemo(() => {
    // Con pocos productos las filas solo repetirían la cuadrícula: no se muestran.
    if (products.length < 9) return [];
    const now = Date.now();
    const list = [];
    list.push({ key: "top", title: "Destacados", subtitle: "Lo que más interesa a los clientes", items: products.slice(0, SHELF_MAX), band: false });
    const sale = products.filter(onSale).slice(0, SHELF_MAX);
    if (sale.length >= 2) list.push({ key: "sale", title: "Rebajados", subtitle: "Bajaron de precio", items: sale, band: true });
    const topIds = new Set(products.slice(0, SHELF_MAX).map((p) => p.id));
    const recent = [...products].filter((p) => !topIds.has(p.id) && now - time(p) <= RECENT_DAYS * 86_400_000).sort((a, b) => time(b) - time(a)).slice(0, SHELF_MAX);
    if (recent.length >= 2) list.push({ key: "new", title: "Recién publicados", subtitle: "Lo último que subió la tienda", items: recent, band: false });
    return list;
  }, [products]);

  const oneCurrency = new Set(products.map((p) => p.currency)).size === 1;
  const sorted = useMemo(() => {
    if (sort === "newest") return [...products].sort((a, b) => time(b) - time(a));
    if (sort === "priceAsc") return [...products].sort((a, b) => Number(a.price) - Number(b.price));
    if (sort === "priceDesc") return [...products].sort((a, b) => Number(b.price) - Number(a.price));
    return products;
  }, [products, sort]);

  // Ofertas de toda la tienda: una antes de la lista y otra dentro de ella, después de los primeros productos.
  const before = general.filter((_, i) => i % 2 === 0);
  const inside = general.filter((_, i) => i % 2 === 1);
  const firstGrid = sorted.slice(0, FIRST_GRID);
  const restGrid = sorted.slice(FIRST_GRID);
  const grid = (list) => (
    <div className={PRODUCT_GRID_CLASS}>
      {list.map((p) => (
        <ProductCard key={p.id} product={p} vendor={vendor} hideVendor trackSource="store" />
      ))}
    </div>
  );

  return (
    <div>
      {offered.length > 0 && <OfferedProducts items={offered} vendor={vendor} OfferTag={OfferTag} />}
      {shelves.map((shelf, i) => (
        <div key={shelf.key} className={BLOCK}>
          <ProductShelfRow title={shelf.title} subtitle={shelf.subtitle} products={shelf.items} vendor={vendor} band={shelf.band} />
          {i === 0 && <OffersSlot offers={before} vendorName={vendor.companyName} OfferCoupon={OfferCoupon} />}
        </div>
      ))}
      {!shelves.length && <OffersSlot offers={before} vendorName={vendor.companyName} OfferCoupon={OfferCoupon} />}

      <section className={BLOCK} aria-label="Todos los productos">
        <div className="mb-4 flex flex-wrap items-end justify-between gap-3 md:mb-6">
          <div className="min-w-0">
            <h2 className="font-display text-[20px] font-bold leading-7 text-on-surface md:text-headline-lg">Todos los productos</h2>
            <p className="mt-0.5 text-label-sm text-on-surface-variant">{products.length} {products.length === 1 ? "producto" : "productos"} de {vendor.companyName}</p>
          </div>
          {products.length > 1 && (
            <label className="flex items-center gap-2 text-[13px] font-semibold text-on-surface-variant">
              <span className="flex-shrink-0">Ordenar</span>
              <select
                value={sort}
                onChange={(e) => setSort(e.target.value)}
                className="min-h-11 rounded-xl border border-outline-variant bg-surface-container-lowest px-3 text-[13.5px] font-semibold text-on-surface outline-none focus:border-primary-container"
              >
                {SORTS.filter((o) => oneCurrency || !o.id.startsWith("price")).map((o) => (
                  <option key={o.id} value={o.id}>{o.label}</option>
                ))}
              </select>
            </label>
          )}
        </div>
        {grid(firstGrid)}
        {restGrid.length > 0 && inside.length > 0 && <OffersSlot offers={inside} vendorName={vendor.companyName} OfferCoupon={OfferCoupon} />}
        {restGrid.length > 0 && <div className={inside.length ? "" : "mt-4 sm:mt-5"}>{grid(restGrid)}</div>}
        {restGrid.length === 0 && inside.length > 0 && <OffersSlot offers={inside} vendorName={vendor.companyName} OfferCoupon={OfferCoupon} />}
      </section>
    </div>
  );
}
