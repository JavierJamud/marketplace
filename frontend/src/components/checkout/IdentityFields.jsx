import { ShieldCheck } from "lucide-react";
import { ID_TYPES, idError } from "../../lib/idDocument.js";

// Documento de identidad de quien recibe el pedido (carné, pasaporte u otro). Lo usa el cliente que recibe él mismo y quien compra
// para otra persona: en los dos casos va a la factura, así que siempre es obligatorio. `who`: "tu" o "de quien recibe".
export function IdentityFields({ id, who, type, number, onChange }) {
  const error = idError(type, number);
  const mine = who === "tu";
  return (
    <div className="grid gap-2">
      {/* El tipo se elige en una lista: son tres opciones y casi todos usan la primera. */}
      <select
        aria-label={`Tipo de documento ${mine ? "tuyo" : "de quien recibe"}`}
        value={type}
        onChange={(e) => onChange({ type: e.target.value, number: "" })}
        className="h-11 w-full rounded border border-outline-variant bg-surface-container-lowest px-2.5 text-body-md outline-none focus:border-tertiary-accent"
      >
        {ID_TYPES.map((t) => (
          <option key={t.id} value={t.id}>
            {t.label}
          </option>
        ))}
      </select>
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
  // Una línea a la vista; el detalle legal queda dentro de un desplegable para el que lo quiera leer.
  const short = forOther
    ? "La factura sale a nombre de quien recibe: sus datos deben coincidir con su documento."
    : staff
      ? "La factura sale con los datos del cliente: deben coincidir con su documento."
      : "La factura sale con estos datos: deben coincidir con tu documento de identidad.";
  return (
    <aside className="mb-3 rounded-xl border border-tertiary-accent/30 bg-tertiary-accent/[0.06] px-3 py-2.5" aria-label="Datos de la factura">
      <p className="flex items-start gap-1.5 text-[12.5px] leading-[18px] text-on-surface">
        <ShieldCheck className="mt-0.5 h-4 w-4 flex-shrink-0 text-tertiary-accent" aria-hidden="true" /> <span>{short}</span>
      </p>
      <details className="group mt-1 pl-[22px]">
        <summary className="inline-flex min-h-8 cursor-pointer list-none items-center text-[12.5px] font-semibold text-tertiary-accent hover:underline [&::-webkit-details-marker]:hidden">
          <span className="group-open:hidden">Ver qué se pide y por qué</span>
          <span className="hidden group-open:inline">Ocultar</span>
        </summary>
        <ul className="list-disc pl-5 text-[12.5px] leading-[18px] text-on-surface">
          {items.map((t) => (
            <li key={t}>{t}</li>
          ))}
        </ul>
        <p className="mt-1.5 text-[12.5px] leading-[18px] text-on-surface-variant">
          Se usan en la factura y como constancia legal de que esos productos son de quien los recibe, en el punto de venta, la zona o el país donde se entreguen. Pueden ser verificados al entregar.
        </p>
      </details>
    </aside>
  );
}
