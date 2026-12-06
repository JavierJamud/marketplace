import { HelpCircle } from "lucide-react";

// "¿Qué es …?" para pantallas vacías: un texto corto que se abre al tocarlo y explica para qué sirve la sección y cómo se empieza.
// <details> nativo: se abre con teclado y lector de pantalla sin código extra.
export function EmptyHelp({ title, children, className = "" }) {
  return (
    <details className={`group mx-auto w-full max-w-md rounded-2xl border border-surface-container-high bg-surface-container-lowest text-left ${className}`}>
      <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 px-4 py-2 text-[13px] font-semibold text-tertiary-accent [&::-webkit-details-marker]:hidden">
        <HelpCircle className="h-4 w-4 flex-shrink-0" aria-hidden="true" />
        {title}
      </summary>
      <div className="border-t border-surface-container-high px-4 py-3 text-[13px] leading-[19px] text-on-surface-variant">{children}</div>
    </details>
  );
}
