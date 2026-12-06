import { useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import toast from "../../lib/toast.jsx";
import { Headset, Pause, Play, Trash2, UserPlus } from "lucide-react";
import { api } from "../../lib/api.js";
import { IconCircle } from "../../components/dashboard/DashboardCard.jsx";
import { Input } from "../../components/ui/Input.jsx";
import { Button } from "../../components/ui/Button.jsx";
import { ConfirmModal } from "../../components/ConfirmModal.jsx";
import { ListSkeleton } from "../../components/ui/Skeleton.jsx";

const fmtDateTime = (iso) => new Date(iso).toLocaleString("es-CU", { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" });
const EMPTY = { fullName: "", email: "", phone: "", password: "" };

// Equipo de soporte: el administrador crea aquí las cuentas de los agentes. Un agente entra a este mismo panel, pero solo a las
// secciones de tiendas, pagos, verificaciones, pedidos, clientes y comentarios; no ve ajustes, planes, integraciones ni seguridad,
// y no puede eliminar para siempre, cambiar contraseñas ni devolver dinero. Cada cambio pide el código de acción del administrador.
export default function AdminSupportAgents() {
  const queryClient = useQueryClient();
  const [form, setForm] = useState(EMPTY);
  const [deleteTarget, setDeleteTarget] = useState(null);

  const { data: agents, isLoading } = useQuery({
    queryKey: ["admin-support-agents"],
    queryFn: async () => (await api.get("/admin/support-agents")).data.agents,
  });
  const refresh = () => queryClient.invalidateQueries({ queryKey: ["admin-support-agents"] });
  const create = useMutation({
    mutationFn: async () => (await api.post("/admin/support-agents", { ...form, phone: form.phone.trim() })).data,
    onSuccess: () => {
      toast.success("Cuenta creada", "Dale la contraseña inicial por un medio seguro: no viaja en el correo.");
      setForm(EMPTY);
      refresh();
    },
    onError: (err) => toast.error(err.response?.data?.error ?? "No se pudo crear la cuenta."),
  });
  const setSuspended = useMutation({
    mutationFn: async ({ id, isSuspended }) => (await api.patch(`/admin/support-agents/${id}`, { isSuspended })).data,
    onSuccess: (_d, v) => {
      toast.success(v.isSuspended ? "Cuenta suspendida: su sesión se cerró." : "Cuenta reactivada.");
      refresh();
    },
    onError: (err) => toast.error(err.response?.data?.error ?? "No se pudo cambiar la cuenta."),
  });
  const remove = useMutation({
    mutationFn: async (id) => (await api.delete(`/admin/support-agents/${id}`)).data,
    onSuccess: () => {
      toast.success("Cuenta eliminada.");
      setDeleteTarget(null);
      refresh();
    },
    onError: (err) => toast.error(err.response?.data?.error ?? "No se pudo eliminar la cuenta."),
  });

  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));
  const canCreate = form.fullName.trim().length >= 3 && form.email.includes("@") && form.password.length >= 10;

  return (
    <div className="max-w-[860px]">
      <div className="mb-1 flex items-center gap-3">
        <IconCircle icon={Headset} tone="teal" />
        <h1 className="font-display text-[22px] font-extrabold leading-tight tracking-tight text-on-surface sm:text-[26px]">Equipo de soporte</h1>
      </div>
      <p className="mb-5 text-[13.5px] text-outline">
        Crea cuentas para las personas que atienden a las tiendas. Reciben los avisos de pagos por revisar y pueden aprobar o rechazar pagos, revisar verificaciones, ver pedidos y atender a clientes y tiendas.
      </p>

      <section className="mb-6 rounded-2xl border border-surface-container-high/70 bg-surface-container-lowest p-5 shadow-[0_1px_2px_rgba(15,23,42,0.04),0_12px_28px_-10px_rgba(15,23,42,0.12)] sm:p-6">
        <h2 className="mb-3 flex items-center gap-2 text-[15px] font-bold text-on-surface">
          <UserPlus className="h-4.5 w-4.5 text-tertiary-accent" aria-hidden="true" /> Nueva cuenta de soporte
        </h2>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (canCreate) create.mutate();
          }}
          className="grid grid-cols-1 gap-3.5 sm:grid-cols-2"
        >
          <Input label="Nombre completo" autoComplete="off" required value={form.fullName} onChange={set("fullName")} />
          <Input label="Correo de ingreso" type="email" autoComplete="off" required value={form.email} onChange={set("email")} />
          <div>
            <Input label="WhatsApp para avisos (opcional)" type="tel" inputMode="tel" autoComplete="off" placeholder="+5355512345" value={form.phone} onChange={set("phone")} />
            <p className="mt-1 text-[11.5px] text-outline">Con código de país. Recibirá los avisos cuando lo confirme en Mi perfil.</p>
          </div>
          <div>
            <Input label="Contraseña inicial" type="text" autoComplete="off" required value={form.password} onChange={set("password")} />
            <p className="mt-1 text-[11.5px] text-outline">Al menos 10 caracteres, con letras y números. La cambia al entrar.</p>
          </div>
          <div className="sm:col-span-2">
            <Button type="submit" disabled={!canCreate || create.isPending} className="w-full sm:w-auto">
              {create.isPending ? "Creando..." : "Crear cuenta de soporte"}
            </Button>
          </div>
        </form>
      </section>

      <h2 className="mb-3 text-[15px] font-bold text-on-surface">Cuentas de soporte{agents ? ` (${agents.length})` : ""}</h2>
      {isLoading ? (
        <ListSkeleton rows={3} />
      ) : !agents?.length ? (
        <p className="rounded-2xl border border-surface-container-high/70 bg-surface-container-lowest p-6 text-[13.5px] text-on-surface-variant">Todavía no hay agentes de soporte. Crea el primero arriba.</p>
      ) : (
        <ul className="flex flex-col gap-3">
          {agents.map((a) => (
            <li key={a.id} className="flex flex-col gap-3 rounded-2xl border border-surface-container-high/70 bg-surface-container-lowest p-4 sm:flex-row sm:items-center">
              <div className="min-w-0 flex-1">
                <p className="flex flex-wrap items-center gap-2 text-[14.5px] font-bold text-on-surface">
                  <span className="truncate">{a.fullName}</span>
                  {a.isSuspended && <span className="rounded-full bg-error/10 px-2 py-0.5 text-[11px] font-bold text-error">Suspendida</span>}
                </p>
                <p className="truncate text-[12.5px] text-on-surface-variant">{a.email}{a.phone ? ` · ${a.phone}${a.whatsappConfirmed ? " (WhatsApp confirmado)" : " (sin confirmar)"}` : ""}</p>
                <p className="text-[11.5px] text-outline">{a.lastLoginAt ? `Último ingreso: ${fmtDateTime(a.lastLoginAt)}` : "Todavía no ha entrado"}</p>
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => setSuspended.mutate({ id: a.id, isSuspended: !a.isSuspended })}
                  disabled={setSuspended.isPending}
                  className="inline-flex min-h-11 items-center gap-1.5 rounded-md border border-outline-variant px-3 text-[12.5px] font-bold text-on-surface hover:bg-surface-container disabled:opacity-50"
                >
                  {a.isSuspended ? <Play className="h-4 w-4" aria-hidden="true" /> : <Pause className="h-4 w-4" aria-hidden="true" />}
                  {a.isSuspended ? "Reactivar" : "Suspender"}
                </button>
                <button type="button" onClick={() => setDeleteTarget(a)} className="inline-flex min-h-11 items-center gap-1.5 rounded-md border border-error/40 px-3 text-[12.5px] font-bold text-error hover:bg-error/5">
                  <Trash2 className="h-4 w-4" aria-hidden="true" /> Eliminar
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}

      <ConfirmModal
        open={!!deleteTarget}
        title="Eliminar la cuenta de soporte"
        message={`${deleteTarget?.fullName ?? "Esta persona"} perderá el acceso al panel ahora mismo. Lo que hizo queda en el registro de actividad.`}
        confirmLabel={remove.isPending ? "Eliminando..." : "Eliminar cuenta"}
        danger
        confirmDisabled={remove.isPending}
        onConfirm={() => remove.mutate(deleteTarget.id)}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
}
