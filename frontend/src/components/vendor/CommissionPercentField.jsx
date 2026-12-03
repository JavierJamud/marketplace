import { Input } from "../ui/Input.jsx";

// Porcentaje que gana un usuario de lo que vende con su código. Lo define la tienda al crearlo (y lo puede cambiar): una persona que
// vende mucho puede ganar 4 % y otra que vende poco, 3 %. Se aplica a cada venta nueva; las que ya se hicieron conservan el que tenían.
export const percentValid = (v) => {
  const n = Number(String(v).replace(",", "."));
  return String(v).trim() !== "" && Number.isFinite(n) && n >= 0 && n <= 100;
};

export function CommissionPercentField({ value, onChange, legacy = false }) {
  const n = Number(String(value).replace(",", "."));
  return (
    <div className="rounded-xl border border-surface-container-high p-3">
      <Input
        label="Comisión de sus ventas (%)"
        required
        type="text"
        inputMode="decimal"
        maxLength={6}
        value={value}
        onChange={(e) => onChange(e.target.value.replace(/[^0-9.,]/g, ""))}
        placeholder="Ej.: 3"
        error={String(value).trim() !== "" && !percentValid(value) ? "Escribe un porcentaje entre 0 y 100." : undefined}
      />
      <p className="mt-1.5 text-[12px] leading-[17px] text-outline">
        {percentValid(value)
          ? n > 0
            ? `Gana el ${n} % del importe de cada venta hecha con su código, cuando el pedido se entrega. Se suma a su billetera.`
            : "No gana comisión por sus ventas."
          : "Cuánto gana de lo que vende con su código. Puedes darle más o menos que a otros usuarios."}
      </p>
      {legacy && (
        <p role="status" className="mt-1.5 rounded-lg bg-[#fff1d6] px-2.5 py-1.5 text-[12px] leading-[17px] text-[#4a3000]">
          Todavía no tiene un porcentaje: gana según la comisión que tenga cada producto (la forma anterior). Define el suyo para que gane lo mismo en todas sus ventas.
        </p>
      )}
    </div>
  );
}
