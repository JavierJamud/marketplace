import { useRef } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import clsx from "clsx";
import { ProductCard } from "./ProductCard.jsx";
import { SectionHead } from "./SectionHead.jsx";

// Fila horizontal de productos con título, al estilo de los grandes mercados: se desliza con el dedo (con "snap" en cada
// tarjeta) y en pantallas con ratón trae flechas a los lados. `band`: sobre la franja oscura de la marca (para "Rebajados").
// Las tarjetas son las mismas de todo el sitio; solo cambia cómo se acomodan.
export function ProductShelfRow({ title, subtitle, products, vendor, band = false, trackSource = "store" }) {
  const rowRef = useRef(null);
  const scroll = (dir) => {
    const row = rowRef.current;
    if (row) row.scrollBy({ left: dir * row.clientWidth * 0.85, behavior: "smooth" });
  };
  const arrow = "absolute top-1/2 z-10 hidden h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full bg-surface-container-lowest text-on-surface shadow-lg hover:bg-surface-container md:flex";
  return (
    <section aria-label={title}>
      <SectionHead title={title} subtitle={subtitle} />
      <div className={clsx("relative", band && "rounded-[26px] bg-primary-container p-3 sm:p-4")}>
        <button type="button" onClick={() => scroll(-1)} aria-label={`${title}: anteriores`} className={`${arrow} ${band ? "left-1" : "-left-3"}`}>
          <ChevronLeft className="h-5 w-5" aria-hidden="true" />
        </button>
        <div
          ref={rowRef}
          className="flex snap-x snap-proximity gap-3 overflow-x-auto pb-1 [scrollbar-width:none] sm:gap-4 [&::-webkit-scrollbar]:hidden"
        >
          {products.map((p) => (
            <div key={p.id} className="w-[46%] min-w-[150px] flex-shrink-0 snap-start sm:w-[31%] md:w-[23.5%] lg:w-[19%]">
              <ProductCard product={p} vendor={vendor} hideVendor trackSource={trackSource} />
            </div>
          ))}
        </div>
        <button type="button" onClick={() => scroll(1)} aria-label={`${title}: siguientes`} className={`${arrow} ${band ? "right-1" : "-right-3"}`}>
          <ChevronRight className="h-5 w-5" aria-hidden="true" />
        </button>
      </div>
    </section>
  );
}
