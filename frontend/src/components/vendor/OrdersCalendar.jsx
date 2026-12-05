import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { useQuery, keepPreviousData } from "@tanstack/react-query";
import { CalendarDays, ChevronLeft, ChevronRight } from "lucide-react";
import clsx from "clsx";
import { api } from "../../lib/api.js";
import { CARD, CardHeader } from "../dashboard/DashboardCard.jsx";
import { ORDER_COLORS, ORDER_COLOR_ORDER } from "../../lib/orderColors.js";

const WEEKDAYS = ["L", "M", "X", "J", "V", "S", "D"];
const pad = (n) => String(n).padStart(2, "0");
const keyOf = (y, m, d) => `${y}-${pad(m)}-${pad(d)}`;
const monthLabel = (y, m) => {
  const t = new Date(y, m - 1, 1).toLocaleDateString("es-CU", { month: "long", year: "numeric" });
  return t.charAt(0).toUpperCase() + t.slice(1);
};
const timeOf = (iso, tz) => new Date(iso).toLocaleTimeString("es-CU", { hour: "numeric", minute: "2-digit", timeZone: tz });

// Los pedidos del mes como un calendario: cada día muestra un punto del color de cada estado que tuvo, y al tocar un día se ven sus pedidos.
// Los colores son los mismos de las tarjetas de Pedidos (lib/orderColors.js), para que se aprendan una vez.
export function OrdersCalendar() {
  const now = new Date();
  const [cursor, setCursor] = useState({ y: now.getFullYear(), m: now.getMonth() + 1 });
  const monthKey = `${cursor.y}-${pad(cursor.m)}`;
  const todayKey = keyOf(now.getFullYear(), now.getMonth() + 1, now.getDate());
  const [picked, setPicked] = useState(todayKey);
  const [onlyStatus, setOnlyStatus] = useState(null);

  const { data, isLoading, isError } = useQuery({
    queryKey: ["orders-calendar", monthKey],
    queryFn: async () => (await api.get("/orders/me/calendar", { params: { month: monthKey } })).data,
    placeholderData: keepPreviousData,
    staleTime: 30 * 1000,
  });

  const days = data?.month === monthKey ? data.days : {};
  const cells = useMemo(() => {
    const lead = (new Date(cursor.y, cursor.m - 1, 1).getDay() + 6) % 7; // la semana empieza el lunes
    const count = new Date(cursor.y, cursor.m, 0).getDate();
    return [...Array(lead).fill(null), ...Array.from({ length: count }, (_, i) => i + 1)];
  }, [cursor]);

  const totals = useMemo(() => {
    const t = {};
    for (const d of Object.values(days)) for (const [k, n] of Object.entries(d.counts)) t[k] = (t[k] ?? 0) + n;
    return t;
  }, [days]);
  const total = Object.values(totals).reduce((a, b) => a + b, 0);

  function go(delta) {
    const d = new Date(cursor.y, cursor.m - 1 + delta, 1);
    const next = { y: d.getFullYear(), m: d.getMonth() + 1 };
    setCursor(next);
    setPicked(next.y === now.getFullYear() && next.m === now.getMonth() + 1 ? todayKey : null);
  }

  const dayData = picked ? days[picked] : null;
  const shown = (dayData?.orders ?? []).filter((o) => !onlyStatus || o.status === onlyStatus);

  return (
    <div className={`${CARD} mb-5 p-5`}>
      <CardHeader
        icon={CalendarDays}
        tone="blue"
        title="Calendario de pedidos"
        subtitle="Cada color es un estado. Toca un día para ver sus pedidos."
      />

      <div className="mt-3 flex items-center justify-between gap-2">
        <p className="min-w-0 text-[15px] font-extrabold text-on-surface" aria-live="polite">
          {monthLabel(cursor.y, cursor.m)}
          <span className="ml-2 text-[12.5px] font-semibold text-outline">{isLoading ? "cargando..." : `${total} ${total === 1 ? "pedido" : "pedidos"}`}</span>
        </p>
        <div className="flex flex-shrink-0 items-center gap-1">
          <button type="button" onClick={() => go(-1)} aria-label="Mes anterior" className="flex h-10 w-10 items-center justify-center rounded-full border border-surface-container-high text-on-surface-variant hover:bg-surface-container">
            <ChevronLeft className="h-4 w-4" aria-hidden="true" />
          </button>
          <button type="button" onClick={() => go(1)} aria-label="Mes siguiente" className="flex h-10 w-10 items-center justify-center rounded-full border border-surface-container-high text-on-surface-variant hover:bg-surface-container">
            <ChevronRight className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      </div>

      {/* Leyenda: también filtra. Tocar un estado deja en el día solo esos pedidos. */}
      <ul className="mt-2 flex flex-wrap gap-1.5" aria-label="Colores de los estados">
        {ORDER_COLOR_ORDER.map((k) => {
          const c = ORDER_COLORS[k];
          const on = onlyStatus === k;
          return (
            <li key={k}>
              <button
                type="button"
                aria-pressed={on}
                onClick={() => setOnlyStatus(on ? null : k)}
                title={c.hint}
                className={clsx("inline-flex h-9 items-center gap-1.5 rounded-full border px-3 text-[12px] font-bold transition-colors", on ? "border-transparent text-white" : "border-surface-container-high text-on-surface hover:bg-surface-container")}
                style={on ? { background: c.dot } : undefined}
              >
                <span className="h-2.5 w-2.5 rounded-full" style={{ background: on ? "#fff" : c.dot }} aria-hidden="true" />
                {c.label}
                {totals[k] ? <span className={clsx("tabular-nums", on ? "text-white/90" : "text-outline")}>{totals[k]}</span> : null}
              </button>
            </li>
          );
        })}
      </ul>

      {isError && <p className="mt-3 rounded-xl bg-error/10 px-3 py-2 text-[13px] font-semibold text-error">No se pudo cargar el calendario. Intenta de nuevo.</p>}

      <div className="mt-3 grid grid-cols-7 gap-1 text-center" role="grid" aria-label={`Pedidos de ${monthLabel(cursor.y, cursor.m)}`}>
        {WEEKDAYS.map((w) => (
          <div key={w} className="pb-1 text-[11px] font-bold uppercase text-outline" aria-hidden="true">
            {w}
          </div>
        ))}
        {cells.map((d, i) => {
          if (!d) return <div key={`b${i}`} aria-hidden="true" />;
          const k = keyOf(cursor.y, cursor.m, d);
          const info = days[k];
          const counts = info?.counts ?? {};
          const present = ORDER_COLOR_ORDER.filter((s) => counts[s] && (!onlyStatus || onlyStatus === s));
          const n = present.reduce((a, s) => a + counts[s], 0);
          const isPicked = picked === k;
          return (
            <button
              key={k}
              type="button"
              role="gridcell"
              onClick={() => setPicked(isPicked ? null : k)}
              aria-pressed={isPicked}
              aria-label={`${d} de ${monthLabel(cursor.y, cursor.m)}: ${n ? present.map((s) => `${counts[s]} ${ORDER_COLORS[s].label.toLowerCase()}`).join(", ") : "sin pedidos"}`}
              className={clsx(
                "flex min-h-[52px] flex-col items-center justify-start gap-1 rounded-xl border px-0.5 pb-1.5 pt-1.5 transition-colors",
                isPicked ? "border-primary bg-primary/5" : k === todayKey ? "border-tertiary-accent/60" : "border-transparent hover:bg-surface-container"
              )}
            >
              <span className={clsx("text-[12.5px] font-bold tabular-nums", k === todayKey ? "text-tertiary-accent" : n ? "text-on-surface" : "text-outline")}>{d}</span>
              <span className="flex min-h-[10px] flex-wrap items-center justify-center gap-[3px]">
                {present.map((s) => (
                  <span key={s} className="h-2 w-2 rounded-full" style={{ background: ORDER_COLORS[s].dot }} aria-hidden="true" />
                ))}
              </span>
              {n > 0 && <span className="text-[10.5px] font-semibold tabular-nums leading-none text-outline">{n}</span>}
            </button>
          );
        })}
      </div>

      {data?.truncated && <p className="mt-2 text-[12px] text-outline">Este mes tiene muchísimos pedidos: se muestran los más recientes.</p>}

      {picked && (
        <div className="mt-4 border-t border-surface-container-high pt-3">
          <p className="text-[13px] font-bold text-on-surface">
            {new Date(`${picked}T12:00:00`).toLocaleDateString("es-CU", { weekday: "long", day: "numeric", month: "long" })}
            <span className="ml-2 font-semibold text-outline">{shown.length} {shown.length === 1 ? "pedido" : "pedidos"}</span>
          </p>
          {shown.length === 0 ? (
            <p className="mt-2 rounded-xl bg-surface-container/50 px-3 py-4 text-center text-[13px] text-on-surface-variant">{onlyStatus ? "Ese día no hay pedidos con ese estado." : "Ese día no hubo pedidos."}</p>
          ) : (
            <ul className="mt-2 flex flex-col gap-1.5">
              {shown.map((o) => {
                const c = ORDER_COLORS[o.status];
                return (
                  <li key={o.id}>
                    <Link to={`/vendedor/pedidos?buscar=${encodeURIComponent(o.code)}`} className="flex min-h-12 items-center gap-2.5 rounded-xl border border-surface-container-high px-3 py-2 hover:bg-surface-container/60">
                      <span className="h-3 w-3 flex-shrink-0 rounded-full" style={{ background: c.dot }} aria-hidden="true" />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[13.5px] font-bold text-on-surface">{o.code}</span>
                        <span className="block truncate text-[12px] text-on-surface-variant">
                          {o.customer || "Cliente"} · {timeOf(o.at, data?.timezone)}
                        </span>
                      </span>
                      <span className="flex-shrink-0 rounded-full px-2.5 py-1 text-[11.5px] font-bold" style={{ background: `${c.dot}1f`, color: c.text }}>
                        {c.label}
                      </span>
                    </Link>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
