import { useState } from "react";
import { Link } from "react-router-dom";
import { ProductCard, PRODUCT_GRID_CLASS } from "./ProductCard.jsx";
import { HighlightProductCard } from "./HighlightProductCard.jsx";
import { ProductShelf } from "./ProductShelf.jsx";
import { SectionHead } from "./SectionHead.jsx";
import { useMediaQuery } from "../lib/useMediaQuery.js";
import { showcaseRows, pickSale, pickRecent } from "../lib/showcaseRows.js";

// Productos de la portada, en bloques: (1) las primeras filas, con los destacados en horizontal; (2) "Rebajados";
// (3) "Recién publicados"; (4) "Más productos", con "Ver más productos", que agrega filas en la misma página. Cada producto
// sale en un solo bloque. Después de MAX_TAPS veces se invita al catálogo (sin carga infinita: las tiendas y el final de la
// página quedarían inalcanzables).
const MAX_TAPS = 3;
// Cuánto se había abierto cada lista, para no perder el lugar al volver de un producto.
const opened = new Map();

const SPAN = { 2: "col-span-2", 3: "col-span-3", 4: "col-span-4", 5: "col-span-5" };

const BUTTON = "flex min-h-12 w-full max-w-[320px] items-center justify-center rounded-xl bg-primary px-6 text-[14px] font-bold text-white hover:brightness-125 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-tertiary-accent";
const BLOCK = "mt-8 md:mt-11";

// Dentro de la página de una tienda (`vendor` + `scoped`): las tarjetas no repiten el nombre de la tienda, los enlaces "Ver todas" del
// catálogo general se quitan (no son de esta tienda) y `slots` deja intercalar contenido (las ofertas de la tienda) después del
// primer bloque (afterHead), de "Rebajados" (afterSale) y de "Recién publicados" (afterRecent).
export function ProductShowcase({ products, newest = [], total, stateKey, trackSource = "home", catalogHref = "/catalogo", vendor, scoped = false, slots = {} }) {
  const lg = useMediaQuery("(min-width: 1024px)");
  const md = useMediaQuery("(min-width: 768px)");
  const sm = useMediaQuery("(min-width: 640px)");
  const cols = lg ? 5 : md ? 4 : sm ? 3 : 2;
  const [taps, setTaps] = useState(() => opened.get(stateKey) ?? 0);

  // La franja puede completarse con rebajados que están entre los más nuevos y no entre los destacados.
  const known = new Set(products.map((p) => p.id));
  const sale = pickSale([...products, ...newest.filter((p) => !known.has(p.id))], cols);
  const taken = new Set([...products.filter((p) => p.highlight), ...sale].map((p) => p.id));
  const recent = pickRecent(newest, cols, taken);
  const apart = new Set([...sale, ...recent].map((p) => p.id));
  const rows = showcaseRows(products.filter((p) => !apart.has(p.id)), cols);
  // Primer bloque: hasta el primer destacado (dos filas y el destacado en celular; dos filas en pantallas mayores).
  const firstRows = cols === 2 ? 3 : 2;
  const [initial, step] = cols === 2 ? [5, 6] : [2, 2];
  const visible = firstRows + initial + taps * step;
  const head = rows.slice(0, firstRows).flat();
  const more = rows.slice(firstRows, visible).flat();
  // En la página de una tienda se muestran todos sus productos: sin tope de pulsaciones y, al abrir todas las filas, también los que
  // no completan la última fila.
  const allRowsVisible = visible >= rows.length;
  const used = new Set([...head, ...more].map((c) => c.product.id));
  const leftover = scoped && allRowsVisible ? products.filter((p) => !apart.has(p.id) && !used.has(p.id)) : [];
  const shown = head.length + sale.length + recent.length + more.length + leftover.length;
  // Los que llegan solo con los más nuevos (franja y recién publicados) también cuentan en el total.
  const all = Math.max(total ?? 0, products.length + [...sale, ...recent].filter((p) => !known.has(p.id)).length, shown);
  const canShowMore = (scoped || taps < MAX_TAPS) && visible < rows.length;
  const split = sale.length > 0 || recent.length > 0;

  const showMore = () => {
    opened.set(stateKey, taps + 1);
    setTaps(taps + 1);
  };

  const grid = (cells) => (
    <div className={PRODUCT_GRID_CLASS}>
      {cells.map(({ product, wide, flip, span }) =>
        wide ? (
          <div key={product.id} className={`${SPAN[span]} [container-type:inline-size]`}>
            <HighlightProductCard product={product} flip={flip} trackSource={trackSource} />
          </div>
        ) : (
          <ProductCard key={product.id} product={product} trackSource={trackSource} vendor={vendor} hideVendor={scoped} />
        )
      )}
    </div>
  );

  return (
    <>
      {head.length > 0 && grid(head)}
      {slots.afterHead}
      {sale.length > 0 && (
        <div className={head.length ? BLOCK : undefined}>
          <ProductShelf band title="Rebajados" subtitle="Bajaron de precio" products={sale} cols={cols} to={scoped ? undefined : "/catalogo?discount=true"} cta="Ver todas →" allLabel="Ver todas las rebajas" trackSource={trackSource} vendor={vendor} hideVendor={scoped} />
        </div>
      )}
      {slots.afterSale}
      {recent.length > 0 && (
        <div className={BLOCK}>
          <ProductShelf title="Recién publicados" subtitle={scoped ? "Lo último que subió la tienda" : "Lo último que subieron las tiendas"} products={recent} cols={cols} to={scoped ? undefined : "/catalogo?sort=newest"} allLabel="Ver todo lo nuevo" trackSource={trackSource} vendor={vendor} hideVendor={scoped} />
        </div>
      )}
      {slots.afterRecent}
      {more.length > 0 && (
        <div className={split ? BLOCK : "mt-4 sm:mt-5"}>
          {split && <SectionHead title="Más productos" />}
          {grid(more)}
        </div>
      )}
      {leftover.length > 0 && <div className="mt-4 sm:mt-5">{grid(leftover.map((product) => ({ product })))}</div>}
      <div className="mt-6 flex flex-col items-center gap-1 px-2 text-center">
        {canShowMore && (
          <button type="button" onClick={showMore} className={BUTTON}>
            Ver más productos
          </button>
        )}
        {!canShowMore && all > shown && !scoped && (
          <Link to={catalogHref} className={BUTTON}>
            Ver todo el catálogo
          </Link>
        )}
        {all > shown && (
          <p className="mt-1 text-[13px] text-on-surface-variant" aria-live="polite">
            Mostrando {shown} de {all} productos
          </p>
        )}
        {!scoped && (canShowMore || all <= shown) && (
          <Link to={catalogHref} className="flex min-h-11 items-center text-label-md font-semibold text-tertiary-accent hover:underline">
            Ver todo el catálogo →
          </Link>
        )}
      </div>
    </>
  );
}
