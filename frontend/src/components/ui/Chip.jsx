import { Children, isValidElement } from "react";
import clsx from "clsx";
import { ChevronDown } from "lucide-react";

// Botón de filtro con forma de píldora ("Todos (5)", "Pendientes", "Esta semana"). Uno solo para todo el sitio, así todos
// los filtros miden y se comportan igual. El texto nunca se parte en dos renglones: si no cabe, la píldora entera pasa a la
// línea de abajo (el contenedor debe llevar flex-wrap). Con la letra agrandada en el teléfono la píldora crece con el texto
// porque el alto es mínimo, no fijo.
export function Chip({ active = false, count, size = "md", className, children, ...props }) {
  return (
    <button
      type="button"
      aria-pressed={active}
      className={clsx(
        "inline-flex flex-shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-full border font-semibold leading-tight transition-colors",
        size === "sm" ? "min-h-9 px-3 py-1.5 text-[12px]" : "min-h-10 px-3.5 py-2 text-[13px]",
        active
          ? "border-primary-container bg-primary-container text-white"
          : "border-surface-container-high bg-surface-container-lowest text-on-surface-variant hover:bg-surface-container hover:text-on-surface",
        className
      )}
      {...props}
    >
      {children}
      {count != null && <span className={clsx("tabular-nums", active ? "text-white/80" : "text-outline")}>({count})</span>}
    </button>
  );
}

const textOf = (node) => (typeof node === "string" || typeof node === "number" ? String(node) : Array.isArray(node) ? node.map(textOf).join("") : node?.props?.children != null ? textOf(node.props.children) : "");

// Fila de Chips. Con tres o más opciones, en el celular se vuelve una lista desplegable (ocupa una sola línea sin importar
// cuántos filtros haya) y desde sm vuelve a ser una fila de píldoras que baja de renglón. Con menos opciones, en el celular son
// píldoras en una línea. `label` es el nombre de la lista para quien usa lector de pantalla ("Estado", "Forma de pago"...).
export function ChipRow({ className, children, label = "Filtrar" }) {
  const chips = Children.toArray(children).filter((c) => isValidElement(c) && typeof c.props.onClick === "function");
  const asList = chips.length >= 3;
  const activeIndex = chips.findIndex((c) => c.props.active);
  return (
    <>
      {asList && (
        <div className={clsx("relative sm:hidden", className)}>
          <select
            aria-label={label}
            value={activeIndex >= 0 ? String(activeIndex) : ""}
            onChange={(e) => chips[Number(e.target.value)]?.props.onClick?.(e)}
            className="min-h-11 w-full appearance-none rounded-xl border border-surface-container-high bg-surface-container-lowest py-2 pl-3.5 pr-10 text-[14px] font-semibold text-on-surface outline-none focus:border-primary-container"
          >
            {activeIndex < 0 && <option value="" disabled>{label}</option>}
            {chips.map((c, i) => (
              <option key={c.key ?? i} value={String(i)}>
                {textOf(c.props.children)}{c.props.count != null ? ` (${c.props.count})` : ""}
              </option>
            ))}
          </select>
          <ChevronDown className="pointer-events-none absolute right-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-outline" aria-hidden="true" />
        </div>
      )}
      <div
        className={clsx(
          asList ? "hidden sm:flex" : "flex",
          "-mx-1 snap-x snap-proximity gap-2 overflow-x-auto px-1 pb-1.5 [-ms-overflow-style:none] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden",
          "sm:mx-0 sm:flex-wrap sm:overflow-visible sm:px-0 sm:pb-0",
          "[&>*]:snap-start",
          className
        )}
        role="group"
        aria-label={label}
      >
        {children}
      </div>
    </>
  );
}
