import { lazy, Suspense, useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Eye, LogIn } from "lucide-react";
import { api } from "../../lib/api.js";
import toast from "../../lib/toast.jsx";
import { exactDateTime } from "../../lib/relativeTime.js";
import { enterSupportMode } from "../../lib/supportSession.js";
import { Button } from "../ui/Button.jsx";
import { SupportHistory } from "../vendor/SupportAccess.jsx";

// La reproducción de la pantalla pesa: solo se baja cuando se abre.
const SupportScreenViewer = lazy(() => import("./SupportScreenViewer.jsx").then((m) => ({ default: m.SupportScreenViewer })));
const SCREEN_TEXT = { live: "La tienda está mostrando su pantalla.", hidden: "La tienda está en una pantalla privada.", stopped: "La tienda dejó de mostrar su pantalla.", empty: "Todavía no hay pantalla: la tienda no ha abierto su panel desde que dio el permiso." };

const STATUS_TEXT = { PENDING: "Esperando a la tienda", ACTIVE: "Con acceso", REJECTED: "La tienda no lo permitió", REVOKED: "La tienda lo quitó", CLOSED: "Lo terminaste", EXPIRED: "Venció" };

// Gestionar tienda, pestaña Soporte: pedir permiso, entrar al panel mientras dure y ver lo que se hizo.
export function AdminSupportAccess({ vendorId }) {
  const queryClient = useQueryClient();
  const [reason, setReason] = useState("");
  const [viewing, setViewing] = useState(false);
  const [params, setParams] = useSearchParams();
  const key = ["admin-support-access", vendorId];
  const base = `/admin/vendors/${vendorId}/support-access`;
  const { data, isError } = useQuery({ queryKey: key, queryFn: async () => (await api.get(base)).data, refetchInterval: 15_000, refetchOnMount: "always" });

  // Al volver porque el permiso terminó mientras se estaba dentro.
  useEffect(() => {
    if (params.get("acceso") !== "terminado") return;
    toast.info("El acceso de soporte terminó.");
    const next = new URLSearchParams(params);
    next.delete("acceso");
    setParams(next, { replace: true });
  }, [params, setParams]);

  const fail = (err) => {
    if (err.actionCodeCancelled) return;
    toast.error(err.response?.data?.error ?? "No se pudo completar.");
    queryClient.invalidateQueries({ queryKey: key });
  };
  const request = useMutation({
    mutationFn: async () => (await api.post(base, { reason })).data,
    onSuccess: (d) => {
      queryClient.setQueryData(key, d);
      setReason("");
      toast.success("Solicitud enviada. La tienda recibe el aviso en su panel y por correo.");
    },
    onError: fail,
  });
  const close = useMutation({
    mutationFn: async (id) => (await api.post(`${base}/${id}/close`)).data,
    onSuccess: (d) => queryClient.setQueryData(key, d),
    onError: fail,
  });
  const enter = useMutation({
    mutationFn: async ({ id, path }) => ({ ...(await api.post(`${base}/${id}/session`)).data, path }),
    onSuccess: ({ path, ...session }) => enterSupportMode(session, path),
    onError: fail,
  });

  if (isError) return <p className="text-[13px] font-semibold text-error">No se pudo cargar el acceso de soporte.</p>;
  if (!data) return <p className="text-[13px] text-on-surface-variant">Cargando...</p>;
  const open = data.open;

  return (
    <div>
      {open?.status === "ACTIVE" && (
        <>
          <p className="mb-3 text-[13.5px] text-on-surface">
            La tienda te dio acceso hasta el <strong>{exactDateTime(open.expiresAt)}</strong>.
          </p>
          <p className="mb-3 text-[12.5px] text-on-surface-variant">
            {SCREEN_TEXT[open.screen?.state ?? "empty"] ?? SCREEN_TEXT.empty}
            {open.screen?.updatedAt ? ` Última actualización: ${exactDateTime(new Date(open.screen.updatedAt).toISOString())}.` : ""}
          </p>
          <div className="flex flex-col gap-2.5 sm:flex-row">
            <Button type="button" disabled={enter.isPending} onClick={() => enter.mutate({ id: open.id })}>
              <LogIn className="h-4 w-4" aria-hidden="true" /> Entrar al panel de la tienda
            </Button>
            <Button type="button" variant="outline" onClick={() => setViewing(true)}>
              <Eye className="h-4 w-4" aria-hidden="true" /> Ver su pantalla
            </Button>
            <Button type="button" variant="outline" disabled={close.isPending} onClick={() => close.mutate(open.id)}>
              Terminar acceso
            </Button>
          </div>
        </>
      )}
      {open?.status === "PENDING" && (
        <>
          <p className="text-[13.5px] text-on-surface">Esperando que la tienda apruebe tu solicitud.</p>
          <p className="mb-3 break-words text-[12.5px] text-on-surface-variant">Motivo enviado: {open.reason}</p>
          <Button type="button" variant="outline" disabled={close.isPending} onClick={() => close.mutate(open.id)}>
            Cancelar solicitud
          </Button>
        </>
      )}
      {!open && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            request.mutate();
          }}
        >
          <label className="block">
            <span className="mb-1 block text-[13px] font-bold text-on-surface">Motivo (la tienda lo lee antes de aprobar)</span>
            <textarea
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              maxLength={300}
              rows={2}
              placeholder="Ejemplo: revisar por qué no puedes crear el sexto producto."
              className="w-full rounded border border-outline-variant bg-surface-container-lowest px-3.5 py-2.5 text-[14px] text-on-surface outline-none focus:border-primary-container focus:ring-1 focus:ring-primary-container"
            />
          </label>
          <p className="mb-2.5 mt-1 text-[12.5px] text-on-surface-variant">
            Si la tienda aprueba, tienes {data.grantHours} horas para ver su panel y corregir productos y ajustes.
          </p>
          <Button type="submit" disabled={request.isPending || reason.trim().length < 5}>
            {request.isPending ? "Enviando..." : "Pedir acceso"}
          </Button>
        </form>
      )}
      <SupportHistory history={data.history} statusText={STATUS_TEXT} />
      {viewing && open?.status === "ACTIVE" && (
        <Suspense fallback={null}>
          <SupportScreenViewer vendorId={vendorId} accessId={open.id} onClose={() => setViewing(false)} onEnterPanel={(path) => enter.mutate({ id: open.id, path })} />
        </Suspense>
      )}
    </div>
  );
}
