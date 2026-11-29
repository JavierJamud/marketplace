import { useState } from "react";
import { Link } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronDown, MessageCircle } from "lucide-react";
import { api, getErrorMessage } from "../../lib/api.js";
import toast from "../../lib/toast.jsx";
import { Select } from "../ui/Select.jsx";
import ToggleSwitch from "../admin/ToggleSwitch.jsx";

// Avisos de mesas por WhatsApp (Bloque 171): quién los recibe y cada cuánto se recuerda una cuenta sin cobrar. Plegada, para
// que las mesas sigan arriba; el resumen dice cuántas personas los están recibiendo. Solo la ve el dueño.

const REMINDER_LABEL = { 0: "No recordar", 30: "A los 30 minutos", 45: "A los 45 minutos", 60: "A la hora" };

function staffState(s) {
  if (!s.enabled) return { text: "Apagado", on: false };
  if (!s.confirmed) return { text: "Falta confirmar", on: false };
  if (s.blocked === "plan") return { text: "Fuera de tu plan", on: false };
  if (s.blocked === "point") return { text: "En otro punto de venta", on: false };
  return { text: "Recibe", on: true };
}

export function TableWhatsappCard() {
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const { data, isError, refetch } = useQuery({
    queryKey: ["table-notices"],
    queryFn: async () => (await api.get("/tables/me/notices")).data,
  });

  const save = useMutation({
    mutationFn: (changes) => api.patch("/tables/me/notices", changes),
    onSuccess: () => {
      toast.success("Avisos de mesas actualizados.");
      queryClient.invalidateQueries({ queryKey: ["table-notices"] });
    },
    onError: async (err) => toast.error(await getErrorMessage(err, "No se pudo cambiar.")),
  });

  const receiving = data ? data.staff.filter((s) => staffState(s).on).length : 0;
  const storeReceives = Boolean(data?.toStore && data.storeReady);
  const summary = !data
    ? isError ? "No se pudo cargar." : "Cargando..."
    : receiving || storeReceives
      ? `Los ${receiving + (storeReceives ? 1 : 0) === 1 ? "recibe" : "reciben"} ${[
          receiving ? `${receiving} ${receiving === 1 ? "persona" : "personas"} del equipo` : null,
          storeReceives ? "el WhatsApp de la tienda" : null,
        ].filter(Boolean).join(" y ")}.`
      : "Todavía nadie los recibe.";

  return (
    <section className="mb-5 rounded-2xl border border-surface-container-high bg-surface-container-lowest" aria-label="Avisos de mesas por WhatsApp">
      <button type="button" onClick={() => setOpen((v) => !v)} aria-expanded={open} className="flex w-full items-center gap-3 p-4 text-left">
        <MessageCircle className="h-5 w-5 flex-shrink-0 text-tertiary-accent" aria-hidden="true" />
        <span className="min-w-0 flex-1">
          <span className="block text-[14.5px] font-bold text-on-surface">Avisos de mesas por WhatsApp</span>
          <span className="block text-[12.5px] text-on-surface-variant">{summary}</span>
        </span>
        <ChevronDown className={`h-4 w-4 flex-shrink-0 text-outline transition-transform ${open ? "rotate-180" : ""}`} aria-hidden="true" />
      </button>

      {open && (
        <div className="space-y-4 border-t border-surface-container-high p-4">
          {isError && (
            <button type="button" onClick={() => refetch()} className="min-h-11 text-[13px] font-bold text-tertiary-accent underline">
              Reintentar
            </button>
          )}
          {data && (
            <>
              <p className="text-[13px] leading-5 text-on-surface">
                Cada cuenta que se abre, lo que se le suma y las cuentas sin cobrar llegan con su detalle al WhatsApp de quienes elijas. El panel sigue avisando igual.
              </p>
              {!data.available && (
                <p className="rounded-lg bg-secondary/10 px-3 py-2 text-[12.5px] text-on-surface">
                  Ahora mismo no se están enviando mensajes por WhatsApp. Puedes dejarlo preparado y sigue atento al panel.
                </p>
              )}

              <div>
                <p className="mb-1.5 text-[12.5px] font-bold text-on-surface-variant">Tu equipo</p>
                {!data.staffInPlan ? (
                  <p className="text-[13px] text-on-surface-variant">Tu plan no incluye usuarios del equipo. Puedes recibir los avisos en el WhatsApp de la tienda.</p>
                ) : data.staff.length === 0 ? (
                  <p className="text-[13px] text-on-surface-variant">Todavía no creaste usuarios. Crea a tus meseros y confirma su WhatsApp.</p>
                ) : (
                  <ul className="divide-y divide-surface-container-high">
                    {data.staff.map((s) => {
                      const state = staffState(s);
                      return (
                        <li key={s.id} className="flex items-center justify-between gap-3 py-2">
                          <span className="min-w-0">
                            <span className="block truncate text-[13.5px] font-semibold text-on-surface">{s.fullName}</span>
                            <span className="block truncate text-[12px] text-outline">{s.phone || "Sin número"}</span>
                          </span>
                          <span className={`flex-shrink-0 rounded-full px-2.5 py-0.5 text-[11px] font-bold ${state.on ? "bg-verified/15 text-verified-dark" : "bg-surface-container text-on-surface-variant"}`}>
                            {state.text}
                          </span>
                        </li>
                      );
                    })}
                  </ul>
                )}
                {data.staffInPlan && (
                  <Link to="/vendedor/usuarios" className="inline-flex min-h-11 items-center text-[13px] font-bold text-tertiary-accent underline">
                    Elegir quién recibe en Usuarios
                  </Link>
                )}
              </div>

              <div>
                <div className="flex items-center justify-between gap-3">
                  <span className="text-[13.5px] font-semibold text-on-surface">También al WhatsApp de la tienda</span>
                  <ToggleSwitch
                    isActive={storeReceives}
                    disabled={save.isPending || (!data.storeReady && !data.toStore)}
                    label="Enviar los avisos de mesas también al WhatsApp de la tienda"
                    onToggle={() => save.mutate({ toStore: !storeReceives })}
                  />
                </div>
                {!data.storeReady && (
                  <p className="text-[12.5px] text-on-surface-variant">
                    Primero confirma el WhatsApp de la tienda en{" "}
                    <Link to="/vendedor/perfil" className="font-bold text-tertiary-accent underline">Mi perfil</Link>.
                  </p>
                )}
              </div>

              <div>
                <Select
                  label="Recordar una cuenta abierta sin actividad"
                  value={String(data.reminderMinutes)}
                  disabled={save.isPending}
                  onChange={(e) => save.mutate({ reminderMinutes: Number(e.target.value) })}
                >
                  {data.reminderOptions.map((n) => (
                    <option key={n} value={String(n)}>{REMINDER_LABEL[n] ?? `A los ${n} minutos`}</option>
                  ))}
                </Select>
                <p className="mt-1 text-[12px] text-outline">Se repite con el mismo plazo, como mucho 3 veces mientras nadie toque la cuenta.</p>
              </div>
            </>
          )}
        </div>
      )}
    </section>
  );
}
