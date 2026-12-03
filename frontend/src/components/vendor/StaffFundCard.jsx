import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { Wallet } from "lucide-react";
import { api } from "../../lib/api.js";
import { formatPrice } from "../../lib/format.js";

// "Mi fondo": lo que el usuario del equipo lleva ganado en comisiones, siempre a la vista en el menú. Muestra lo disponible por
// moneda; si hay una solicitud de pago esperando, lo dice. Es solo lectura: pedir el pago se hace en "Mis ventas y código".
export function StaffFundCard() {
  const { data } = useQuery({
    queryKey: ["my-wallet-summary"],
    queryFn: async () => (await api.get("/vendor-staff/me/wallet/summary")).data,
    refetchInterval: 30000,
    refetchOnMount: "always",
  });
  if (!data) return null;
  const rows = data.balances.filter((b) => b.total > 0 || b.reserved > 0);
  const shown = rows.slice(0, 3);

  return (
    <Link
      to="/vendedor/mis-ventas"
      aria-label="Ver mi fondo y mis ventas"
      className="mb-3 flex flex-shrink-0 flex-col gap-1.5 rounded-lg border border-white/10 bg-white/5 px-3.5 py-3 text-white hover:bg-white/10"
    >
      <span className="flex items-center gap-1.5 text-[11.5px] font-bold uppercase tracking-wide text-white/60">
        <Wallet className="h-3.5 w-3.5" aria-hidden="true" /> Mi fondo
      </span>
      {shown.length === 0 ? (
        <span className="text-[13px] text-white/70">Aún sin comisiones</span>
      ) : (
        shown.map((b) => (
          <span key={b.currency} className="flex flex-col">
            <span className="text-[17px] font-extrabold leading-tight">{formatPrice(b.available + b.reserved, b.currency)}</span>
            {b.processing > 0 && <span className="text-[11.5px] text-white/60">+ {formatPrice(b.processing, b.currency)} en proceso</span>}
          </span>
        ))
      )}
      {rows.length > shown.length && <span className="text-[11.5px] text-white/60">y {rows.length - shown.length} moneda(s) más</span>}
      {data.hasPendingRequest && <span className="w-fit rounded-full bg-secondary-container/90 px-2 py-0.5 text-[10.5px] font-bold text-primary">Pago solicitado</span>}
    </Link>
  );
}
