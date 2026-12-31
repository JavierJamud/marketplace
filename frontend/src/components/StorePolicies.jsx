import { ChevronDown, ShieldCheck, Truck, Undo2 } from "lucide-react";
import { deliveryText, hasStorePolicy, returnDetails, returnText, warrantyText } from "../lib/storePolicy.js";
import { usePlatformSettings } from "../lib/usePlatformSettings.js";

// Condiciones que define cada tienda: entrega, devoluciones y garantía. `policy` es la tienda (lo vigente) o la copia guardada
// con el pedido. Lo que la tienda no indicó se dice, no se supone.
function PolicyRow({ Icon, title, text, extra, terms, termsLabel }) {
  return (
    <li className="flex items-start gap-3">
      <Icon className="mt-0.5 h-[18px] w-[18px] flex-shrink-0 text-tertiary-accent" aria-hidden="true" />
      <div className="min-w-0 flex-1 text-[13.5px] leading-5">
        <p className="font-bold text-on-surface">{title}</p>
        <p className="text-on-surface-variant">{[text ?? "La tienda no lo indicó. Pregúntale antes de comprar.", ...(extra ?? [])].join(" ")}</p>
        {terms && (
          <details>
            <summary className="flex min-h-11 cursor-pointer items-center text-[13px] font-semibold text-tertiary-accent underline-offset-2 hover:underline">{termsLabel}</summary>
            <p className="whitespace-pre-line break-words pb-2 text-[13px] text-on-surface-variant">{terms}</p>
          </details>
        )}
      </div>
    </li>
  );
}

export function StorePolicyList({ policy, storeName }) {
  const { siteName } = usePlatformSettings();
  return (
    <>
      {hasStorePolicy(policy) ? (
        <ul className="flex flex-col gap-3.5">
          <PolicyRow Icon={Truck} title="Entrega" text={deliveryText(policy)} />
          <PolicyRow Icon={Undo2} title="Devoluciones y reembolsos" text={returnText(policy)} extra={returnDetails(policy)} terms={policy.returnTerms} termsLabel="Leer las condiciones de devolución" />
          <PolicyRow Icon={ShieldCheck} title="Garantía" text={warrantyText(policy)} terms={policy.warrantyTerms} termsLabel="Leer las condiciones de garantía" />
        </ul>
      ) : (
        <p className="text-[13.5px] leading-5 text-on-surface-variant">{storeName} no ha indicado sus plazos de entrega, devoluciones ni garantía. Pregúntale antes de comprar.</p>
      )}
      <p className="mt-3.5 text-[12.5px] leading-5 text-outline">
        Estas condiciones las define y las cumple {storeName}. {siteName || "Baznova"} no vende ni entrega los productos. Los derechos que te da la ley se mantienen siempre.
      </p>
    </>
  );
}

// Plegado, para el carrito de compra y los pedidos: se abre solo si la persona quiere leerlo.
export function StorePolicyDetails({ policy, storeName, label, className = "" }) {
  return (
    <details className={`group/cond rounded-xl border border-surface-container-high bg-surface-container-lowest px-4 ${className}`}>
      <summary className="flex min-h-11 cursor-pointer items-center justify-between gap-3 py-2.5 text-[13px] font-semibold leading-[18px] text-on-surface">
        {label}
        <ChevronDown className="h-4 w-4 flex-shrink-0 text-outline transition-transform group-open/cond:rotate-180 motion-reduce:transition-none" aria-hidden="true" />
      </summary>
      <div className="pb-4 pt-1">
        <StorePolicyList policy={policy} storeName={storeName} />
      </div>
    </details>
  );
}
