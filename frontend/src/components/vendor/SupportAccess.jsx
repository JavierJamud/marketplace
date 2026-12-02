import { useEffect, useRef, useSyncExternalStore } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { LifeBuoy, LogOut, Menu } from "lucide-react";
import { api } from "../../lib/api.js";
import toast from "../../lib/toast.jsx";
import { exactDateTime } from "../../lib/relativeTime.js";
import { leaveSupportMode, supportSession } from "../../lib/supportSession.js";
import { Button } from "../ui/Button.jsx";

const KEY = ["my-support-access"];
// Lo mismo que hace cumplir el servidor (backend/src/lib/supportAccess.js), dicho antes de autorizar.
const SCOPE =
  "Soporte podrá ver tu pantalla en vivo, incluidas las secciones privadas (cuenta, documentos, equipo, clientes y mensajes), porque ahí también pueden pasar errores; las contraseñas que escribas siempre se tapan y el visor le recuerda respetar tus datos. Podrá abrir tu panel (productos, pedidos con los datos de quien compra, ofertas, caja, mesas, facturas y reseñas) y corregir tus productos y ajustes. No abre por su cuenta tus documentos de identidad, mensajes ni la sección Clientes. No cambia tu plan, tus pagos, tu equipo ni tus datos de contacto, y no puede borrar tus productos ni tu tienda. Puedes dejar de mostrar tu pantalla o quitar el acceso cuando quieras.";

// "Decidir más tarde" en la ventana de la solicitud: se recuerda mientras dure esta pestaña, y la solicitud sigue en el aviso
// de arriba del panel.
const laterIds = new Set();
const laterListeners = new Set();
function decideLater(id) {
  laterIds.add(id);
  laterListeners.forEach((l) => l());
}
function useDecidedLater(id) {
  return useSyncExternalStore(
    (cb) => {
      laterListeners.add(cb);
      return () => laterListeners.delete(cb);
    },
    () => !!id && laterIds.has(id)
  );
}

export function useMySupportAccess(enabled = true) {
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: KEY,
    queryFn: async () => (await api.get("/vendors/me/support-access")).data,
    enabled,
    refetchInterval: 15_000,
    refetchOnMount: "always",
  });
  const act = useMutation({
    mutationFn: async ({ id, action }) => (await api.post(id ? `/vendors/me/support-access/${id}/${action}` : "/vendors/me/support-access")).data,
    onSuccess: (data, { action }) => {
      queryClient.setQueryData(KEY, data);
      toast.success(action === "end" ? "Listo: soporte no tiene acceso a tu panel." : `Soporte puede entrar durante ${data.grantHours} horas.`);
    },
    onError: (err) => {
      toast.error(err.response?.data?.error ?? "No se pudo guardar.");
      queryClient.invalidateQueries({ queryKey: KEY });
    },
  });
  return { ...query, act };
}

// Arriba del panel del dueño: una solicitud esperando respuesta, o el aviso de que soporte tiene acceso.
export function SupportAccessBanner() {
  const { data, act } = useMySupportAccess();
  const open = data?.open;
  const later = useDecidedLater(open?.id);
  if (!open) return null;
  // Mientras la ventana de la solicitud está a la vista, el aviso de arriba no se repite.
  if (open.status === "PENDING" && !later) return null;
  if (open.status === "ACTIVE") {
    return (
      <div className="mb-5 flex flex-wrap items-center gap-3 rounded-2xl border border-tertiary-accent/40 bg-surface-container-lowest p-4">
        <LifeBuoy className="h-5 w-5 flex-shrink-0 text-tertiary-accent" aria-hidden="true" />
        <p className="min-w-0 flex-1 basis-52 text-[13.5px] text-on-surface">
          Soporte tiene acceso a tu panel hasta el <strong>{exactDateTime(open.expiresAt)}</strong> y puede ver tu pantalla (el ojo de arriba la oculta). Lo que cambie queda anotado en Configuración, pestaña Seguridad.
        </p>
        <Button type="button" variant="outline" className="w-full sm:w-auto" disabled={act.isPending} onClick={() => act.mutate({ id: open.id, action: "end" })}>
          Quitar acceso
        </Button>
      </div>
    );
  }
  return (
    <section aria-labelledby="support-request-title" className="mb-5 rounded-2xl border-2 border-secondary bg-surface-container-lowest p-4 sm:p-5">
      <h2 id="support-request-title" className="flex items-center gap-2 text-[15.5px] font-bold text-on-surface">
        <LifeBuoy className="h-5 w-5 flex-shrink-0 text-tertiary-accent" aria-hidden="true" /> Soporte pide entrar a tu panel
      </h2>
      <p className="mt-2 break-words text-[14px] text-on-surface">Motivo: {open.reason}</p>
      <p className="mt-2 text-[13px] leading-relaxed text-on-surface-variant">{SCOPE}</p>
      <div className="mt-3.5 flex flex-col gap-2.5 sm:flex-row">
        <Button type="button" disabled={act.isPending} onClick={() => act.mutate({ id: open.id, action: "approve" })}>
          Permitir {data.grantHours} horas
        </Button>
        <Button type="button" variant="outline" disabled={act.isPending} onClick={() => act.mutate({ id: open.id, action: "end" })}>
          No permitir
        </Button>
      </div>
    </section>
  );
}

// La ventana que sale al abrir el panel cuando soporte pidió entrar: se decide ahí mismo, sin buscar el aviso.
export function SupportRequestPopup() {
  const { data, act } = useMySupportAccess();
  const open = data?.open;
  const later = useDecidedLater(open?.id);
  const allowRef = useRef(null);
  const show = open?.status === "PENDING" && !later;
  useEffect(() => {
    if (show) allowRef.current?.focus();
  }, [show]);
  if (!show) return null;
  return (
    <div className="fixed inset-0 z-[170] flex items-center justify-center bg-inverse-surface/60 p-4" onKeyDown={(e) => e.key === "Escape" && decideLater(open.id)}>
      <div role="dialog" aria-modal="true" aria-labelledby="support-popup-title" className="modal-panel-6 max-h-[calc(100dvh-2rem)] w-full max-w-md overflow-y-auto rounded-2xl bg-surface-container-lowest p-5 shadow-2xl sm:p-6">
        <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-tertiary-accent/10">
          <LifeBuoy className="h-6 w-6 text-tertiary-accent" aria-hidden="true" />
        </div>
        <h2 id="support-popup-title" className="text-[18px] font-bold text-on-surface">
          Soporte pide entrar a tu panel
        </h2>
        <p className="mt-2 break-words text-[14px] text-on-surface">Motivo: {open.reason}</p>
        <p className="mt-3 text-[13px] font-bold text-on-surface">Si lo permites, soporte podrá:</p>
        <ul className="mt-1 list-disc space-y-1 pl-5 text-[13px] leading-snug text-on-surface-variant">
          <li>Ver tu panel y tu pantalla en vivo, justo como la tienes ahora.</li>
          <li>Corregir tus productos y los ajustes de tu tienda.</li>
        </ul>
        <p className="mt-3 text-[13px] font-bold text-on-surface">Nunca podrá:</p>
        <ul className="mt-1 list-disc space-y-1 pl-5 text-[13px] leading-snug text-on-surface-variant">
          <li>Ver tu contraseña, tus documentos, tus clientes ni tus mensajes.</li>
          <li>Cambiar tu plan, tus pagos, tu equipo ni tus datos de contacto, ni borrar tu tienda.</li>
        </ul>
        <p className="mt-3 text-[13px] leading-snug text-on-surface-variant">
          Si estás en la pantalla donde te falla, déjala abierta: soporte la verá tal como está. El permiso dura {data.grantHours} horas y puedes dejar de mostrar tu pantalla o quitarlo cuando quieras.
        </p>
        <div className="mt-4 flex flex-col gap-2.5">
          <Button ref={allowRef} type="button" disabled={act.isPending} onClick={() => act.mutate({ id: open.id, action: "approve" })}>
            Permitir {data.grantHours} horas
          </Button>
          <Button type="button" variant="outline" disabled={act.isPending} onClick={() => act.mutate({ id: open.id, action: "end" })}>
            No permitir
          </Button>
          <button type="button" onClick={() => decideLater(open.id)} className="min-h-11 rounded text-[13px] font-semibold text-on-surface-variant underline underline-offset-2">
            Decidir más tarde
          </button>
        </div>
      </div>
    </div>
  );
}

const STATUS_TEXT = { PENDING: "Esperando tu respuesta", ACTIVE: "Con acceso", REJECTED: "No lo permitiste", REVOKED: "Lo quitaste", CLOSED: "Terminado por soporte", EXPIRED: "Venció" };

// Historial de accesos con lo que se hizo en cada uno (lo usan la tienda y el admin).
export function SupportHistory({ history, statusText = STATUS_TEXT }) {
  if (!history?.length) return null;
  return (
    <ul className="mt-4 divide-y divide-surface-container-high border-t border-surface-container-high">
      {history.map((a) => (
        <li key={a.id} className="py-3">
          <p className="text-[13px] font-bold text-on-surface">
            {statusText[a.status]} <span className="font-normal text-on-surface-variant">· {exactDateTime(a.grantedAt ?? a.requestedAt)}{a.grantedVia === "WHATSAPP" ? " · por WhatsApp" : ""}</span>
          </p>
          {a.reason && <p className="break-words text-[12.5px] text-on-surface-variant">Motivo: {a.reason}</p>}
          {a.actions.length > 0 && (
            <ul className="mt-1.5 space-y-1">
              {a.actions.map((x) => (
                <li key={x.id} className="flex flex-wrap gap-x-2 text-[12.5px] text-on-surface">
                  <span>{x.ok || x.label.startsWith("Intentó") ? x.label : "Un cambio que no se guardó"}</span>
                  <span className="text-on-surface-variant">{exactDateTime(x.createdAt)}</span>
                </li>
              ))}
            </ul>
          )}
        </li>
      ))}
    </ul>
  );
}

// En Configuración, pestaña Seguridad: dar acceso sin esperar una solicitud, quitarlo y ver qué se hizo.
export function SupportAccessCard() {
  const { data, isError, act } = useMySupportAccess();
  const open = data?.open;
  return (
    <section className="mb-5 max-w-[640px] rounded-2xl border border-surface-container-high bg-surface-container-lowest p-4 sm:p-5">
      <h2 className="flex items-center gap-2 text-[15px] font-bold text-on-surface">
        <LifeBuoy className="h-5 w-5 flex-shrink-0 text-tertiary-accent" aria-hidden="true" /> Soporte en tu panel
      </h2>
      <p className="mt-2 text-[13px] leading-relaxed text-on-surface-variant">
        Si algo no te funciona, puedes dejar que el equipo entre a revisarlo. {SCOPE}
      </p>
      {isError && <p className="mt-3 text-[13px] font-semibold text-error">No se pudo cargar. Vuelve a intentarlo en un momento.</p>}
      {data && (
        <div className="mt-3.5">
          {open?.status === "ACTIVE" ? (
            <>
              <p className="mb-2.5 text-[13.5px] text-on-surface">
                Soporte tiene acceso hasta el <strong>{exactDateTime(open.expiresAt)}</strong>.
              </p>
              <Button type="button" variant="outline" disabled={act.isPending} onClick={() => act.mutate({ id: open.id, action: "end" })}>
                Quitar acceso
              </Button>
            </>
          ) : (
            <Button type="button" disabled={act.isPending} onClick={() => act.mutate(open ? { id: open.id, action: "approve" } : {})}>
              Permitir {data.grantHours} horas
            </Button>
          )}
          <SupportHistory history={data.history} />
        </div>
      )}
    </section>
  );
}

// En modo soporte reemplaza la barra de arriba del panel: queda siempre a la vista en la tienda de quién se está.
export function SupportModeBar({ vendorName, onOpenMenu, menuRef, menuOpen }) {
  return (
    <div data-toast-anchor className="sticky top-2 z-30 mb-5 flex items-center gap-3 rounded-2xl border border-secondary bg-secondary-container px-4 py-2.5 text-primary lg:top-4 lg:px-5">
      <button
        ref={menuRef}
        type="button"
        onClick={onOpenMenu}
        className="-m-1 flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-md hover:bg-black/10 lg:hidden"
        aria-label="Abrir menú"
        aria-controls="vendor-sidebar"
        aria-expanded={menuOpen}
      >
        <Menu className="h-5 w-5" aria-hidden="true" />
      </button>
      <p className="min-w-0 flex-1 text-[13px] leading-snug">
        <strong className="block break-words">Modo soporte: {vendorName}</strong>
        <span>Los cambios quedan anotados. Termina el {exactDateTime(supportSession.expiresAt)}.</span>
      </p>
      <button type="button" onClick={() => leaveSupportMode()} className="flex min-h-11 flex-shrink-0 items-center gap-1.5 rounded-xl bg-primary px-3.5 text-[13px] font-bold text-white">
        <LogOut className="h-4 w-4" aria-hidden="true" /> Salir
      </button>
    </div>
  );
}
