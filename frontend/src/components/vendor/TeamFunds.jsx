import { useQuery } from "@tanstack/react-query";
import { Wallet } from "lucide-react";
import { api } from "../../lib/api.js";
import { formatPrice } from "../../lib/format.js";

const dayLabel = (iso) => new Date(iso).toLocaleDateString("es-CU", { day: "numeric", month: "short" });

// Cuánto lleva acumulado cada usuario del equipo que gana comisiones: disponible, en proceso (dentro del plazo de reclamo) y ya
// pedido. Lo ve el dueño en su panel y la administración en la ficha de la tienda (`url` cambia, el resto es igual).
export function TeamFunds({ url, queryKey, title = "Fondos del equipo" }) {
  const { data, isPending } = useQuery({ queryKey, queryFn: async () => (await api.get(url)).data.team, refetchInterval: 30000 });
  const rows = (data ?? []).filter((r) => r.isActive || r.balances.some((b) => b.total > 0));
  if (isPending || rows.length === 0) return null;

  return (
    <section className="mb-5 rounded-2xl border border-surface-container-high bg-surface-container-lowest p-4" aria-label={title}>
      <h2 className="mb-0.5 flex items-center gap-1.5 text-[15px] font-bold text-on-surface">
        <Wallet className="h-4 w-4 text-tertiary-accent" aria-hidden="true" /> {title}
      </h2>
      <p className="mb-3 text-[12.5px] text-outline">Lo que lleva ganado cada persona. Lo "en proceso" se libera solo al terminar el plazo de reclamo.</p>
      <ul className="flex flex-col divide-y divide-surface-container-high">
        {rows.map((r) => (
          <li key={r.staffId} className="py-2.5 first:pt-0 last:pb-0">
            <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
              <span className="min-w-0 break-words text-[14px] font-bold text-on-surface">
                {r.name}
                {!r.isActive && <span className="ml-1.5 text-[11.5px] font-semibold text-outline">(desactivado)</span>}
              </span>
              <span className="text-[12px] text-outline">
                {r.commissionPercent != null ? `${r.commissionPercent} % de sus ventas` : "sin porcentaje definido"}
                {r.agentCode ? ` · ${r.agentCode}` : ""}
              </span>
            </div>
            {r.balances.length === 0 ? (
              <p className="text-[12.5px] text-on-surface-variant">Todavía no ha ganado nada.</p>
            ) : (
              <ul className="mt-1 flex flex-col gap-0.5">
                {r.balances.map((b) => (
                  <li key={b.currency} className="flex flex-wrap items-baseline justify-between gap-x-3 text-[13px]">
                    <span className="font-extrabold text-on-surface">{formatPrice(b.total, b.currency)} acumulado</span>
                    <span className="text-[12px] text-on-surface-variant">
                      {formatPrice(b.available, b.currency)} disponible
                      {b.processing > 0 && ` · ${formatPrice(b.processing, b.currency)} en proceso (se libera el ${dayLabel(b.releaseAt)})`}
                      {b.reserved > 0 && ` · ${formatPrice(b.reserved, b.currency)} ya pedido`}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
