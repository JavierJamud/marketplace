import { useState } from "react";
import { Eye, EyeOff } from "lucide-react";
import { api } from "../../lib/api.js";

// Número de cuenta o tarjeta de origen de un pago en CUP. El listado trae solo el final; "Ver completo" pide el número entero y el
// servidor deja anotado quién lo vio. Se vuelve a ocultar con el mismo botón.
export default function PayerAccount({ value, masked, url }) {
  const [full, setFull] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  if (!value) return <>—</>;
  if (!masked || !url) return <>{value}</>;
  const toggle = async () => {
    if (full) return setFull(null);
    setBusy(true);
    setError("");
    try {
      setFull((await api.get(url)).data.payerAccountNumber);
    } catch (err) {
      setError(err?.response?.data?.message ?? "No se pudo mostrar el número.");
    } finally {
      setBusy(false);
    }
  };
  return (
    <span className="inline-flex flex-wrap items-center gap-1.5 align-middle">
      <span className="break-all">{full ?? value}</span>
      <button type="button" onClick={toggle} disabled={busy} className="inline-flex min-h-8 items-center gap-1 rounded border border-outline px-2 text-[11.5px] font-semibold text-on-surface hover:bg-surface-container disabled:opacity-60">
        {full ? <EyeOff className="h-3.5 w-3.5" aria-hidden="true" /> : <Eye className="h-3.5 w-3.5" aria-hidden="true" />}
        {full ? "Ocultar" : busy ? "Abriendo…" : "Ver completo"}
      </button>
      {error && <span role="alert" className="text-[11.5px] text-error">{error}</span>}
    </span>
  );
}
