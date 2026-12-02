import { Link } from "react-router-dom";
import { ProductCard } from "./ProductCard.jsx";
import { SectionHead } from "./SectionHead.jsx";

const COLS = { 2: "grid-cols-2", 3: "grid-cols-3", 4: "grid-cols-4", 5: "grid-cols-5" };
const SPAN = { 1: "col-span-1", 2: "col-span-2", 3: "col-span-3" };

// Una fila de la portada con su título ("Rebajados", "Recién publicados"); los productos los elige lib/showcaseRows.js.
// `band`: sobre una franja oscura. Si no alcanzan para llenar la fila, el hueco lo ocupa el enlace a ver todos (y entonces
// no se repite arriba).
export function ProductShelf({ title, subtitle, products, cols, to, cta = "Ver todos →", allLabel, band = false, trackSource, vendor, hideVendor = false }) {
  const free = Math.max(0, cols - products.length);
  return (
    <div>
      <SectionHead title={title} subtitle={subtitle} to={free ? undefined : to} cta={cta} />
      <div className={`grid gap-3 sm:gap-4 ${COLS[cols]} ${band ? "rounded-[26px] bg-primary-container p-3 sm:p-4" : "sm:gap-5"}`}>
        {products.map((p) => (
          <ProductCard key={p.id} product={p} trackSource={trackSource} vendor={vendor} hideVendor={hideVendor} />
        ))}
        {free > 0 && to && (
          <Link
            to={to}
            className={`${SPAN[free]} flex min-h-24 items-center justify-center rounded-[22px] border-[1.5px] p-4 text-center text-[14px] font-bold focus-visible:outline-2 focus-visible:outline-offset-2 ${
              band ? "border-white/30 text-white hover:bg-white/10 focus-visible:outline-white" : "border-outline-variant text-tertiary-accent hover:bg-surface-container focus-visible:outline-tertiary-accent"
            }`}
          >
            {allLabel}
          </Link>
        )}
      </div>
    </div>
  );
}
