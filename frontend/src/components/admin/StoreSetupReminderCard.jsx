import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { UserPlus } from "lucide-react";
import toast from "../../lib/toast.jsx";
import { api } from "../../lib/api.js";
import { usePlatformSettings } from "../../lib/usePlatformSettings.js";
import ToggleSwitch from "./ToggleSwitch.jsx";

const KEY = ["admin-store-setup-reminder"];
const SHOWN = 5;

// Registros sin terminar (Admin > Configuración > General): quienes confirmaron su correo para vender y no crearon la
// tienda, y el interruptor de los recordatorios automáticos (ese, y cómo entrar a las tiendas nuevas que no vuelven).
export function StoreSetupReminderCard() {
  const queryClient = useQueryClient();
  const { siteName } = usePlatformSettings();
  const [all, setAll] = useState(false);
  const { data, isLoading, isError } = useQuery({
    queryKey: KEY,
    queryFn: async () => (await api.get("/admin/settings/store-setup-reminder")).data,
    staleTime: 30 * 1000,
  });

  const save = useMutation({
    mutationFn: async (enabled) => (await api.patch("/admin/settings/store-setup-reminder", { enabled })).data,
    onSuccess: (r) => {
      queryClient.invalidateQueries({ queryKey: KEY });
      toast.success(r.enabled ? "Recordatorios encendidos." : "Recordatorios apagados.");
    },
    onError: (err) => toast.error(err.response?.data?.error ?? "No se pudo guardar."),
  });

  const enabled = data?.enabled !== false;
  const people = data?.people ?? [];
  const write = (p) => {
    const digits = String(p.phone ?? "").replace(/\D/g, "");
    return digits.length >= 8 ? `https://wa.me/${digits}?text=${encodeURIComponent(`Hola, te escribo de ${siteName}. Vi que empezaste a crear tu tienda. ¿Te ayudo a terminarla?`)}` : null;
  };

  return (
    <div className="rounded-2xl border border-surface-container-high bg-surface-container-lowest p-5">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="mb-1 flex items-center gap-2 text-[14px] font-bold text-on-surface">
            <UserPlus className="h-4 w-4 flex-shrink-0 text-tertiary-accent" aria-hidden="true" /> Registros sin terminar
          </h2>
          <p className="text-[12.5px] leading-[18px] text-outline">
            Confirmaron su correo para vender y no crearon la tienda. Con los recordatorios encendidos reciben un solo correo, entre 1 y 7 días después de registrarse. Las tiendas nuevas a las que nadie vuelve reciben cómo entrar al día 1 y al día 4.
          </p>
        </div>
        <ToggleSwitch isActive={enabled} label="Recordatorios de registro y de acceso" disabled={isLoading || isError || save.isPending} onToggle={() => save.mutate(!enabled)} />
      </div>
      {isError && <p className="mt-3 text-[12.5px] text-error">No se pudo cargar. Recarga la página.</p>}
      {data && (
        <div className="mt-3 border-t border-surface-container-high pt-3">
          <p className="text-[12.5px] text-on-surface-variant">
            Sin terminar: <strong className="text-on-surface">{data.total}</strong> · Recordatorios enviados (30 días): <strong className="text-on-surface">{data.sent30d}</strong> · Cómo entrar a la tienda (30 días): <strong className="text-on-surface">{data.accessSent30d}</strong>
          </p>
          {people.length > 0 && (
            <ul className="mt-2 divide-y divide-surface-container-high">
              {(all ? people : people.slice(0, SHOWN)).map((p) => (
                <li key={p.id} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 py-2">
                  <span className="min-w-0 flex-1 basis-[200px]">
                    <span className="block break-words text-[13px] font-semibold text-on-surface">{p.fullName || "Sin nombre"}</span>
                    <span className="block break-all text-[12px] text-on-surface-variant">{p.email}</span>
                    <span className="block text-[12px] text-outline">
                      Hace {p.days} {p.days === 1 ? "día" : "días"}{p.storeSetupReminderAt ? " · recordatorio enviado" : ""}
                    </span>
                  </span>
                  {write(p) && (
                    <a href={write(p)} target="_blank" rel="noopener noreferrer" className="flex min-h-11 flex-shrink-0 items-center rounded-lg border border-outline-variant px-3 text-[12.5px] font-semibold text-on-surface hover:bg-surface-container">
                      Escribir por WhatsApp
                    </a>
                  )}
                </li>
              ))}
            </ul>
          )}
          {people.length > SHOWN && (
            <button type="button" onClick={() => setAll((v) => !v)} className="min-h-11 text-[12.5px] font-semibold text-tertiary-accent underline">
              {all ? "Ver menos" : `Ver ${people.length - SHOWN} más`}
            </button>
          )}
          {data.total > people.length && <p className="text-[12px] text-outline">Se listan los {people.length} más recientes.</p>}
        </div>
      )}
    </div>
  );
}
