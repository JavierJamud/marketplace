import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronDown, RefreshCw } from "lucide-react";
import toast from "../../lib/toast.jsx";
import { api } from "../../lib/api.js";
import ToggleSwitch from "./ToggleSwitch.jsx";

const QUERY_KEY = ["admin-zeudin"];

const STATUS = {
  connected: { label: "Conectada", className: "bg-verified/10 text-verified-dark" },
  invalid_key: { label: "Clave no válida", className: "bg-error/10 text-error" },
  no_response: { label: "Sin respuesta", className: "bg-error/10 text-error" },
  unchecked: { label: "Sin comprobar", className: "bg-surface-container text-on-surface-variant" },
  off: { label: "Apagada", className: "bg-surface-container text-on-surface-variant" },
  missing: { label: "Sin configurar", className: "bg-surface-container text-on-surface-variant" },
};

const HELP = {
  invalid_key: "ZeuDin IA rechazó la clave. Pega una nueva y guárdala.",
  no_response: "ZeuDin IA no responde. El chat del sitio queda oculto y vuelve solo cuando responda.",
};

const URL_LABEL = { "http://127.0.0.1:4020/api/ai/v1": "Mismo servidor", "https://www.zeudin.com/api/ai/v1": "Internet" };

function statusOf(z) {
  if (z.unreadable) return "invalid_key";
  if (!z.keyEnding) return "missing";
  if (!z.isActive) return "off";
  return z.status ?? "unchecked";
}

const formatDate = (iso) => new Date(iso).toLocaleString("es-CU", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });

// La única IA de la plataforma. ZeuDin elige el modelo: aquí solo se guarda la clave y se comprueba la conexión.
export default function ZeudinAiCard() {
  const queryClient = useQueryClient();
  const [draft, setDraft] = useState("");
  const [urlDraft, setUrlDraft] = useState(null);
  const [advanced, setAdvanced] = useState(false);

  const { data, isError } = useQuery({
    queryKey: QUERY_KEY,
    queryFn: async () => (await api.get("/admin/integrations/zeudin")).data.zeudin,
    refetchInterval: 60_000,
  });
  const store = (result) => queryClient.setQueryData(QUERY_KEY, result.zeudin);

  // El botón del asistente y su aviso miran la configuración del sitio, que se guarda varios minutos.
  const status = data ? statusOf(data) : null;
  useEffect(() => {
    if (status) queryClient.invalidateQueries({ queryKey: ["site-settings"] });
  }, [status, queryClient]);

  const save = useMutation({
    mutationFn: async (payload) => (await api.post("/admin/integrations/zeudin", payload)).data,
    onSuccess: (result) => {
      store(result);
      setDraft("");
      setUrlDraft(null);
      toast.success("Guardado.");
    },
    onError: (err) => !err.actionCodeCancelled && toast.error(err.response?.data?.error ?? "No se pudo guardar."),
  });

  const test = useMutation({
    mutationFn: async () => (await api.post("/admin/integrations/zeudin/test")).data,
    onSuccess: (result) => {
      store(result);
      if (result.ok) toast.success("ZeuDin IA respondió bien.");
      else toast.error(HELP[result.zeudin.status] ?? "ZeuDin IA no respondió.");
    },
    onError: (err) => toast.error(err.response?.data?.error ?? "No se pudo probar la conexión."),
  });

  const toggle = useMutation({
    mutationFn: async () => (await api.patch(`/admin/integrations/${data.id}`, { isActive: !data.isActive })).data,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: QUERY_KEY }),
    onError: (err) => !err.actionCodeCancelled && toast.error(err.response?.data?.error ?? "No se pudo cambiar."),
  });

  if (isError) return <p role="alert" className="rounded-2xl border border-surface-container-high bg-surface-container-lowest p-5 text-[13px] text-error">No se pudo cargar ZeuDin IA. Recarga la página.</p>;
  if (!data) return <div className="h-[190px] animate-pulse rounded-2xl bg-surface-container" aria-hidden="true" />;

  const url = urlDraft ?? data.baseUrl;
  const busy = save.isPending || test.isPending || toggle.isPending;
  const canSave = (draft.trim() || (data.id && url !== data.baseUrl)) && !busy;

  function handleSave(e) {
    e.preventDefault();
    if (!canSave) return;
    save.mutate({ apiKey: draft.trim() || undefined, baseUrl: url });
  }

  return (
    <form onSubmit={handleSave} className="rounded-2xl border border-surface-container-high bg-surface-container-lowest p-5">
      <div className="mb-3.5 flex items-center gap-3.5">
        <div className="flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-[11px] bg-primary text-[13px] font-extrabold text-white" aria-hidden="true">IA</div>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[15px] font-bold text-on-surface">ZeuDin IA</span>
            <span role="status" className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold ${STATUS[status].className}`}>{STATUS[status].label}</span>
          </div>
          <div className="mt-0.5 text-[12.5px] text-outline">Chats, textos, resúmenes y voz a texto de toda la plataforma</div>
          {data.checkedAt && <div className="mt-0.5 text-[12px] text-outline">Última comprobación: {formatDate(data.checkedAt)}</div>}
        </div>
        <ToggleSwitch isActive={data.isActive} disabled={!data.id || busy} onToggle={() => toggle.mutate()} label={`${data.isActive ? "Apagar" : "Encender"} ZeuDin IA`} />
      </div>

      {HELP[status] && (
        <p className="mb-3 rounded-lg bg-error/10 px-3 py-2 text-[12.5px] font-semibold text-error">
          {data.unreadable ? "La clave guardada no se puede leer en este servidor. Pégala de nuevo y guárdala." : HELP[status]}
        </p>
      )}

      <label htmlFor="zeudin-key" className="mb-1 block text-[12px] font-semibold text-on-surface-variant">Clave de la API</label>
      <div className="flex flex-wrap gap-2.5">
        <input
          id="zeudin-key"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          type="password"
          autoComplete="off"
          placeholder={data.keyEnding ? `Guardada, termina en ${data.keyEnding}` : "Empieza por zdn_"}
          className="h-11 min-w-0 flex-[1_1_240px] rounded-lg border border-outline-variant px-3.5 text-[13px]"
        />
        <button type="submit" disabled={!canSave} className="h-11 flex-1 rounded-lg bg-primary px-[18px] text-[13px] font-semibold text-white disabled:opacity-50 sm:flex-none">
          {save.isPending ? "Guardando..." : "Guardar"}
        </button>
        <button
          type="button"
          onClick={() => test.mutate()}
          disabled={!data.keyEnding || !data.isActive || busy}
          className="flex h-11 flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg border border-outline-variant px-4 text-[13px] font-semibold text-on-surface-variant disabled:opacity-50 sm:flex-none"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${test.isPending ? "animate-spin" : ""}`} aria-hidden="true" />
          {test.isPending ? "Probando..." : "Probar conexión"}
        </button>
      </div>

      {data.permissions.length > 0 && (
        <dl className="mt-4 grid grid-cols-2 gap-x-4 gap-y-2 sm:grid-cols-4">
          {data.permissions.map((p) => (
            <div key={p.id}>
              <dt className="text-[12px] text-outline">{p.label}</dt>
              <dd className={`text-[12.5px] font-semibold ${p.allowed ? "text-verified-dark" : "text-on-surface-variant"}`}>{p.allowed ? "Permitido" : p.allowed === false ? "Sin permiso" : "Se sabrá con el primer audio"}</dd>
            </div>
          ))}
        </dl>
      )}

      <button
        type="button"
        onClick={() => setAdvanced((v) => !v)}
        aria-expanded={advanced}
        aria-controls="zeudin-advanced"
        className="mt-2 flex h-11 items-center gap-1.5 text-[12.5px] font-semibold text-on-surface-variant"
      >
        <ChevronDown className={`h-4 w-4 transition-transform ${advanced ? "rotate-180" : ""}`} aria-hidden="true" /> Avanzado
      </button>
      {advanced && (
        <div id="zeudin-advanced">
          <label htmlFor="zeudin-url" className="mb-1 block text-[12px] font-semibold text-on-surface-variant">Dirección de la API</label>
          <select id="zeudin-url" value={url} onChange={(e) => setUrlDraft(e.target.value)} className="h-11 w-full min-w-0 rounded-lg border border-outline-variant bg-surface-container-lowest px-3 text-[13px]">
            {data.urls.map((u) => (
              <option key={u} value={u}>{`${URL_LABEL[u] ?? "ZeuDin"}: ${u}`}</option>
            ))}
          </select>
          <p className="mt-1 text-[12px] text-outline">Si cambias la dirección, pulsa Guardar.</p>
        </div>
      )}
    </form>
  );
}
