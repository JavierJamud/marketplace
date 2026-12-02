import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../../lib/api.js";
import toast from "../../lib/toast.jsx";
import { Button } from "../ui/Button.jsx";
import { Chip, ChipRow } from "../ui/Chip.jsx";
import { Select } from "../ui/Select.jsx";
import ToggleSwitch from "../admin/ToggleSwitch.jsx";

const GROUPS = [
  { id: "all", label: "Todo" },
  { id: "orders", label: "Pedidos" },
  { id: "products", label: "Productos" },
  { id: "invoices", label: "Facturas" },
  { id: "money", label: "Dinero e inventario" },
  { id: "access", label: "Accesos" },
];

const when = (iso) => new Date(iso).toLocaleString("es-CU", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });

// Todo lo que hace el equipo, de todos juntos, para que el dueño supervise: quién, qué y cuándo. Nada se borra. El interruptor
// decide si lo que mueve dinero o inventario además llega como aviso (el registro se guarda igual).
export function TeamActivityPanel({ staffList }) {
  const queryClient = useQueryClient();
  const [group, setGroup] = useState("all");
  const [staffId, setStaffId] = useState("");
  const [pages, setPages] = useState([]); // páginas extra (más viejas) ya cargadas
  const [loadingMore, setLoadingMore] = useState(false);

  const { data, isLoading } = useQuery({
    queryKey: ["team-activity", group, staffId],
    queryFn: async () => (await api.get("/vendor-staff/activity", { params: { group, staffId: staffId || undefined } })).data,
    refetchInterval: 20000,
  });
  const { data: supervision } = useQuery({ queryKey: ["team-supervision"], queryFn: async () => (await api.get("/vendor-staff/supervision")).data });
  const alerts = useMutation({
    mutationFn: async (value) => (await api.patch("/vendor-staff/supervision", { alerts: value })).data,
    onSuccess: (d) => {
      queryClient.setQueryData(["team-supervision"], d);
      toast.success(d.alerts ? "Te avisaremos de lo que haga tu equipo con dinero e inventario." : "Apagaste los avisos. Todo se sigue registrando aquí.");
    },
    onError: (err) => toast.error(err.response?.data?.error ?? "No se pudo cambiar."),
  });

  const events = [...(data?.events ?? []), ...pages.flatMap((p) => p.events)];
  const hasMore = pages.length ? pages[pages.length - 1].hasMore : !!data?.hasMore;

  async function more() {
    const last = events[events.length - 1];
    if (!last) return;
    setLoadingMore(true);
    try {
      const next = (await api.get("/vendor-staff/activity", { params: { group, staffId: staffId || undefined, before: last.at } })).data;
      setPages((p) => [...p, next]);
    } catch {
      toast.error("No se pudo cargar más.");
    } finally {
      setLoadingMore(false);
    }
  }
  const pick = (patch) => {
    setPages([]);
    if (patch.group !== undefined) setGroup(patch.group);
    if (patch.staffId !== undefined) setStaffId(patch.staffId);
  };

  return (
    <section className="mt-8" aria-label="Actividad del equipo">
      <h2 className="mb-1 text-[18px] font-bold text-on-surface">Actividad del equipo</h2>
      <p className="mb-3 text-[13px] text-outline">Todo lo que hacen tus usuarios queda registrado a su nombre: pedidos, productos, facturas, dinero y accesos.</p>

      <div className="mb-3 flex items-start justify-between gap-3 rounded-xl border border-surface-container-high bg-surface-container-lowest px-3.5 py-3">
        <span className="min-w-0">
          <span className="block text-[13.5px] font-semibold text-on-surface">Avisarme de lo que mueve dinero o inventario</span>
          <span className="block text-[12px] text-outline">Pedidos entregados o anulados, productos, facturas y ventas manuales. Llega a tu campana y a tu teléfono; tu equipo no los ve.</span>
        </span>
        <ToggleSwitch isActive={supervision?.alerts ?? true} disabled={!supervision || alerts.isPending} onToggle={() => alerts.mutate(!(supervision?.alerts ?? true))} label="Avisarme de lo que hace mi equipo" />
      </div>

      <ChipRow className="mb-2.5">
        {GROUPS.map((g) => (
          <Chip key={g.id} active={group === g.id} onClick={() => pick({ group: g.id })}>
            {g.label}
          </Chip>
        ))}
      </ChipRow>
      {staffList.length > 1 && (
        <div className="mb-3 max-w-xs">
          <Select aria-label="Filtrar por usuario" value={staffId} onChange={(e) => pick({ staffId: e.target.value })}>
            <option value="">Todos los usuarios</option>
            {staffList.map((s) => (
              <option key={s.id} value={s.id}>
                {s.fullName}
              </option>
            ))}
          </Select>
        </div>
      )}

      {isLoading ? (
        <p className="text-[13px] text-on-surface-variant">Cargando...</p>
      ) : events.length === 0 ? (
        <p className="rounded-xl border border-dashed border-outline-variant p-5 text-center text-[13px] text-on-surface-variant">Todavía no hay movimientos de tu equipo con ese filtro.</p>
      ) : (
        <ul className="flex flex-col gap-1.5">
          {events.map((e) => (
            <li key={e.id} className="rounded-lg border border-surface-container-high bg-surface-container-lowest px-3.5 py-2.5">
              <p className="text-[13.5px] text-on-surface">
                <span className="font-bold">{e.staffName}</span> · {e.description}
              </p>
              <p className="text-[11.5px] text-outline">{when(e.at)}</p>
            </li>
          ))}
        </ul>
      )}
      {hasMore && (
        <div className="mt-3">
          <Button variant="outline" size="sm" disabled={loadingMore} onClick={more}>
            {loadingMore ? "Cargando..." : "Ver movimientos anteriores"}
          </Button>
        </div>
      )}
    </section>
  );
}
