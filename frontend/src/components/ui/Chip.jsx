import clsx from "clsx";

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

// Fila de Chips. En el celular es una sola línea que se desliza de lado (con un borde que se desvanece para mostrar que hay más):
// antes bajaba de renglón y tres filtros juntos ocupaban media pantalla. Desde sm vuelve a bajar de renglón.
export function ChipRow({ className, children }) {
  return (
    <div
      className={clsx(
        "-mx-1 flex snap-x snap-proximity gap-2 overflow-x-auto px-1 pb-1.5 [-ms-overflow-style:none] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden",
        "sm:mx-0 sm:flex-wrap sm:overflow-visible sm:px-0 sm:pb-0",
        "[&>*]:snap-start",
        className
      )}
      role="group"
    >
      {children}
    </div>
  );
}
