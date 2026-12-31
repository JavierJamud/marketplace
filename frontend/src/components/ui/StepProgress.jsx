// Avance de un formulario por pasos. Mientras el servidor revisa el paso (`busy`), una línea recorre la barra y el texto dice
// qué se está revisando: así se entiende por qué todavía no se pasa al paso siguiente.
export function StepProgress({ step, total, busy = false, busyText = "Verificando tus datos...", note = "", className = "" }) {
  return (
    <div className={className}>
      <p className="mb-2 text-label-sm text-on-surface-variant" role="status">
        {busy ? busyText : `Paso ${step} de ${total}${note ? ` · ${note}` : ""}`}
      </p>
      <div className="relative h-1.5 w-full overflow-hidden rounded-full bg-surface-container" aria-hidden="true">
        <div className="h-full rounded-full bg-secondary-container transition-[width] duration-300 ease-out" style={{ width: `${(step / total) * 100}%` }} />
        {busy && <div className="absolute inset-y-0 left-0 w-1/3 animate-loading-line rounded-full bg-tertiary-accent" />}
      </div>
    </div>
  );
}
