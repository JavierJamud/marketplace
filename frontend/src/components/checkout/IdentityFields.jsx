import { ShieldCheck } from "lucide-react";
import { ID_TYPES, idError } from "../../lib/idDocument.js";

// Documento de identidad de quien recibe el pedido (carné, pasaporte u otro). Lo usa el cliente que recibe él mismo y quien compra
// para otra persona: en los dos casos va a la factura, así que siempre es obligatorio. `who`: "tu" o "de quien recibe".
export function IdentityFields({ id, who, type, number, onChange }) {
  const error = idError(type, number);
  const mine = who === "tu";
  return (
    <div className="grid gap-2">
      <div role="radiogroup" aria-label={`Tipo de documento ${mine ? "tuyo" : "de quien recibe"}`} className="grid gap-1.5">
        {ID_TYPES.map((t) => (
          <label
            key={t.id}
            className={`flex min-h-11 cursor-pointer items-center gap-2.5 rounded border px-3 text-body-md ${type === t.id ? "border-tertiary-accent bg-tertiary-accent/5 font-semibold" : "border-outline-variant bg-surface-container-lowest"}`}
          >
            <input type="radio" name={`${id}-tipo`} value={t.id} checked={type === t.id} onChange={() => onChange({ type: t.id, number: "" })} className="h-4 w-4 accent-tertiary-accent" />
            {t.label}
          </label>
        ))}
      </div>
      <input
        id={id}
        aria-label={`Número de documento ${mine ? "tuyo" : "de quien recibe"}`}
        aria-invalid={!!error}
        inputMode={type === "CU_ID" ? "numeric" : "text"}
        maxLength={type === "CU_ID" ? 11 : 20}
        autoComplete="off"
        placeholder={type === "CU_ID" ? "Número de carné (11 dígitos) *" : type === "PASSPORT" ? "Número de pasaporte *" : "Número del documento *"}
        value={number}
        onChange={(e) => onChange({ type, number: e.target.value.replace(/[^A-Za-z0-9]/g, "") })}
        className={`h-11 w-full rounded border bg-surface-container-lowest px-3.5 text-body-md outline-none focus:border-tertiary-accent ${error ? "border-error" : "border-outline-variant"}`}
      />
      {error && <p role="alert" className="-mt-1 text-[12px] font-semibold leading-[17px] text-error">{error}</p>}
    </div>
  );
}

// Resumen de lo que se pide y por qué: la factura y la constancia legal de la compra salen con estos datos y se pueden verificar.
// `staff`: lo lee la tienda al registrar un pedido a nombre de un cliente (se habla del cliente, no de "tú").
export function InvoiceDataNotice({ forOther, staff = false }) {
  const items = forOther
    ? ["Nombre y apellidos completos de quien recibe", "Su teléfono", "Su carné de identidad o pasaporte"]
    : staff
      ? ["Nombre y apellidos completos del cliente", "Su teléfono", "Su carné de identidad o pasaporte"]
      : ["Tu nombre y apellidos completos", "Tu teléfono", "Tu carné de identidad o pasaporte"];
  return (
    <aside className="mb-3 rounded-xl border border-tertiary-accent/30 bg-tertiary-accent/[0.06] p-3" aria-label="Datos de la factura">
      <p className="flex items-center gap-1.5 text-[13px] font-bold text-on-surface">
        <ShieldCheck className="h-4 w-4 flex-shrink-0 text-tertiary-accent" aria-hidden="true" /> {staff ? "Datos de la factura" : "Datos de tu factura"}
      </p>
      <p className="mt-1 text-[12.5px] leading-[18px] text-on-surface-variant">
        {forOther ? "Como recibe otra persona, la factura sale a su nombre. Hacen falta:" : staff ? "La factura sale con estos datos del cliente. Hacen falta:" : "La tienda te hace la factura con estos datos. Hacen falta:"}
      </p>
      <ul className="mt-1 list-disc pl-5 text-[12.5px] leading-[18px] text-on-surface">
        {items.map((t) => (
          <li key={t}>{t}</li>
        ))}
      </ul>
      <p className="mt-1.5 text-[12.5px] font-semibold leading-[18px] text-on-surface">
        {forOther ? "Tienen que coincidir con el documento de identidad de esa persona. " : staff ? "Tienen que coincidir con el documento de identidad del cliente. " : "Tienen que coincidir con tu documento de identidad. "}
        <span className="font-normal text-on-surface-variant">
          Se usan en la factura y como constancia legal de que esos productos son de quien los recibe, en el punto de venta, la zona o el país donde se entreguen. Pueden ser verificados al entregar.
        </span>
      </p>
    </aside>
  );
}
