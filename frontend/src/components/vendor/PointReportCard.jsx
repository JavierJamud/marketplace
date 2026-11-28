import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { api } from "../../lib/api.js";
import { formatPrice } from "../../lib/format.js";
import { Button } from "../ui/Button.jsx";
import { ListSkeleton } from "../ui/Skeleton.jsx";

// Ventas y existencias de cada punto de venta. Solo aparece en tiendas con dos o más puntos.
const PERIODS = [7, 30, 90];
const plural = (n, one, many) => `${n.toLocaleString("es-CU")} ${n === 1 ? one : many}`;

export function PointReportCard({ className = "" }) {
  const [days, setDays] = useState(30);
  const { data, isLoading, isError, refetch, isFetching } = useQuery({
    queryKey: ["point-report", days],
    queryFn: async () => (await api.get("/vendors/me/point-report", { params: { days } })).data,
    placeholderData: (previous) => previous,
  });
  if (data && !data.points.length) return null;
  if (isLoading) return <ListSkeleton />;

  return (
    <section aria-labelledby="ventas-por-punto" className={`rounded-2xl border border-surface-container-high bg-surface-container-lowest p-4 sm:p-6 ${className}`}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="ventas-por-punto" className="text-title-md font-bold text-on-surface">Ventas por punto</h2>
        <div role="group" aria-label="Período" className="flex gap-1.5">
          {PERIODS.map((p) => (
            <button
              key={p}
              type="button"
              aria-pressed={days === p}
              onClick={() => setDays(p)}
              className={`min-h-11 rounded-full border px-3.5 text-[12.5px] font-bold ${days === p ? "border-primary bg-primary text-on-primary" : "border-outline-variant text-on-surface hover:bg-surface-container"}`}
            >
              {p} días
            </button>
          ))}
        </div>
      </div>
      {isError && !data ? (
        <div role="alert" className="mt-3 flex flex-col items-start gap-2">
          <p className="text-body-md text-error">No se pudo cargar el reporte.</p>
          <Button variant="outline" disabled={isFetching} onClick={() => refetch()}>Reintentar</Button>
        </div>
      ) : (
        <ul className={`mt-3 grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3 ${isFetching ? "opacity-60" : ""}`}>
          {(data?.points ?? []).map((p) => (
            <li key={p.pointId} className="min-w-0 rounded-xl border border-surface-container-high p-4">
              <h3 className="break-words text-[14px] font-bold text-on-surface">{p.name}</h3>
              <p className="mt-1 break-words font-display text-[22px] font-extrabold leading-tight text-on-surface">
                {p.sales.length ? p.sales.map((s) => formatPrice(s.amount, s.currency)).join(" + ") : "Sin ventas"}
              </p>
              <p className="text-[12.5px] text-on-surface-variant">
                {plural(p.orders, "pedido vendido", "pedidos vendidos")}, {plural(p.units, "unidad", "unidades")}
                {p.pending > 0 ? `. ${plural(p.pending, "pedido por atender", "pedidos por atender")}` : ""}
              </p>
              {p.pointId !== "borrados" && (
                <p className="mt-2 text-[12.5px] text-on-surface-variant">
                  En existencia: {plural(p.stockUnits, "unidad", "unidades")}
                  {p.low > 0 && <span className="font-semibold text-secondary">. Poco stock en {plural(p.low, "producto", "productos")}</span>}
                </p>
              )}
              {p.top.length > 0 && (
                <>
                  <p className="mt-3 text-[12px] font-bold text-on-surface">Lo más vendido</p>
                  <ol className="mt-1 space-y-0.5 text-[12.5px] text-on-surface-variant">
                    {p.top.map((item) => (
                      <li key={item.name} className="flex justify-between gap-3">
                        <span className="min-w-0 truncate">{item.name}</span>
                        <span className="flex-shrink-0 font-semibold">{item.units}</span>
                      </li>
                    ))}
                  </ol>
                </>
              )}
            </li>
          ))}
        </ul>
      )}
      <p className="mt-3 text-[12px] text-on-surface-variant">Cuenta los pedidos confirmados de la web, la caja y las mesas hechos en esos días; los anulados no entran.</p>
    </section>
  );
}
