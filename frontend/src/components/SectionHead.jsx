import { Link } from "react-router-dom";

// Título de una sección de la portada: más chico en celular para que no se parta en dos líneas, enlace con área táctil de
// 44px y la flecha solo en "Ver todo" (ir a otra página con sentido), no en cada botón.
export function SectionHead({ title, subtitle, to, cta = "Ver todo →" }) {
  return (
    <div className="mb-4 flex items-center justify-between gap-3 md:mb-6">
      <div className="min-w-0">
        <h2 className="font-display text-[20px] font-bold leading-7 text-on-surface md:text-headline-lg">{title}</h2>
        {subtitle && <p className="mt-0.5 text-label-sm text-on-surface-variant">{subtitle}</p>}
      </div>
      {to && (
        <Link to={to} className="flex min-h-11 flex-shrink-0 items-center text-label-md font-semibold text-tertiary-accent hover:underline">
          {cta}
        </Link>
      )}
    </div>
  );
}
