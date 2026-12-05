import { useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import toast from "../../lib/toast.jsx";
import { Brain, RefreshCw, Plus, Trash2, Lightbulb, X } from "lucide-react";
import { IconCircle } from "../../components/dashboard/DashboardCard.jsx";
import { api } from "../../lib/api.js";
import { ListSkeleton } from "../../components/ui/Skeleton.jsx";
import { Chip, ChipRow } from "../../components/ui/Chip.jsx";
import ToggleSwitch from "../../components/admin/ToggleSwitch.jsx";

const IMPORTANCE = { 3: "Atender ya", 2: "Importante", 1: "Informativo" };
const EMPTY_NOTE = { area: "general", title: "", summary: "", recommendation: "", importance: 2 };

function when(iso) {
  if (!iso) return "nunca";
  return new Date(iso).toLocaleString("es-CU", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
}

export default function AdminKnowledge() {
  const queryClient = useQueryClient();
  const [area, setArea] = useState("all");
  const [note, setNote] = useState(null);
  const [query, setQuery] = useState("");

  const { data, isLoading } = useQuery({
    queryKey: ["admin-knowledge"],
    queryFn: async () => (await api.get("/admin/knowledge")).data,
  });
  const refresh = () => queryClient.invalidateQueries({ queryKey: ["admin-knowledge"] });
  const onError = (err) => toast.error(err.response?.data?.error ?? "No se pudo completar.");

  const learn = useMutation({
    mutationFn: async () => (await api.post("/admin/knowledge/learn")).data,
    onSuccess: (r) => {
      toast.success(r.failed?.length ? `Aprendí ${r.learned} temas; ${r.failed.length} fallaron.` : `Listo: aprendí ${r.learned} temas con los datos de hoy.`);
      refresh();
    },
    onError,
  });
  const save = useMutation({
    mutationFn: async (n) =>
      n.id
        ? (await api.patch(`/admin/knowledge/${n.id}`, n.kind === "AUTO" ? { title: n.title, summary: n.summary, recommendation: n.recommendation } : { area: n.area, title: n.title, summary: n.summary, recommendation: n.recommendation, importance: n.importance })).data
        : (await api.post("/admin/knowledge", n)).data,
    onSuccess: () => {
      toast.success("Nota guardada: el asistente ya la usa.");
      setNote(null);
      refresh();
    },
    onError,
  });
  const toggle = useMutation({
    mutationFn: async ({ id, ...patch }) => (await api.patch(`/admin/knowledge/${id}`, patch)).data,
    onSuccess: refresh,
    onError,
  });
  const remove = useMutation({
    mutationFn: async (id) => (await api.delete(`/admin/knowledge/${id}`)).data,
    onSuccess: refresh,
    onError,
  });

  const areas = data?.areas ?? {};
  const norm = (t) => String(t ?? "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  const words = norm(query).split(/\s+/).filter(Boolean);
  const entries = (data?.entries ?? []).filter((e) => (area === "all" || e.area === area) && words.every((w) => norm(`${e.title} ${e.summary} ${e.recommendation}`).includes(w)));

  return (
    <div className="max-w-[860px]">
      <div className="mb-1 flex items-center gap-3">
        <IconCircle icon={Brain} tone="orange" />
        <h1 className="font-display text-[22px] font-extrabold leading-tight tracking-tight text-on-surface sm:text-[26px]">Conocimiento del asistente</h1>
      </div>
      <p className="mb-4 text-[13.5px] text-outline">
        Lo que el asistente aprende de la plataforma con los datos reales: quién publica, cuándo se vende, qué buscan los clientes. Con esto da métricas y recomendaciones. Se actualiza solo cada madrugada.
      </p>

      <div className="mb-5 flex flex-wrap items-center gap-2.5">
        <button type="button" onClick={() => learn.mutate()} disabled={learn.isPending} className="inline-flex items-center gap-2 rounded-full bg-primary-container px-4 py-2.5 text-[13.5px] font-bold text-white disabled:opacity-60">
          <RefreshCw className={`h-4 w-4 ${learn.isPending ? "animate-spin" : ""}`} /> {learn.isPending ? "Aprendiendo..." : "Actualizar ahora"}
        </button>
        <button type="button" onClick={() => setNote({ ...EMPTY_NOTE })} className="inline-flex items-center gap-2 rounded-full border border-surface-container-high bg-surface-container-lowest px-4 py-2.5 text-[13.5px] font-bold text-on-surface">
          <Plus className="h-4 w-4" /> Enseñarle algo
        </button>
        <span className="text-[12px] text-outline">Última actualización: {when(data?.lastLearned)}</span>
      </div>

      <input value={query} onChange={(ev) => setQuery(ev.target.value)} placeholder="Buscar en el conocimiento (un error, una tienda, un tema)" className="mb-3 w-full rounded-xl border border-surface-container-high bg-white px-3.5 py-2.5 text-[14px]" />
      <ChipRow className="mb-[22px]">
        <Chip active={area === "all"} onClick={() => setArea("all")}>Todo</Chip>
        {Object.entries(areas).map(([id, label]) => (
          <Chip key={id} active={area === id} onClick={() => setArea(id)}>{label}</Chip>
        ))}
      </ChipRow>

      {isLoading && <ListSkeleton />}
      {!isLoading && entries.length === 0 && <p className="text-body-md text-on-surface-variant">Aún no hay nada aquí. Pulsa "Actualizar ahora" para que el asistente aprenda de la plataforma.</p>}

      <div className="flex flex-col gap-3.5">
        {entries.map((e) => (
          <div key={e.id} className="rounded-2xl border border-surface-container-high/70 bg-surface-container-lowest p-5 shadow-[0_1px_2px_rgba(15,23,42,0.04),0_12px_28px_-10px_rgba(15,23,42,0.12)]" style={{ opacity: e.active ? 1 : 0.55 }}>
            <div className="mb-2 flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="mb-1 flex flex-wrap items-center gap-2 text-[11px] font-bold uppercase tracking-wide text-outline">
                  <span>{areas[e.area] ?? e.area}</span>
                  <span className={`rounded-full px-2 py-0.5 normal-case tracking-normal ${e.importance === 3 ? "bg-error/10 text-error" : e.importance === 2 ? "bg-tertiary-accent/12 text-tertiary-accent" : "bg-surface-container text-on-surface-variant"}`}>{IMPORTANCE[e.importance]}</span>
                  <span className="rounded-full bg-surface-container px-2 py-0.5 normal-case tracking-normal text-on-surface-variant">{e.kind === "MANUAL" ? "Nota tuya" : e.pinned ? "Editado por ti" : "Aprendido"}</span>
                </div>
                <h2 className="text-[16px] font-extrabold text-on-surface">{e.title}</h2>
              </div>
              <ToggleSwitch isActive={e.active} onToggle={() => toggle.mutate({ id: e.id, active: !e.active })} label={e.active ? "El asistente lo usa" : "Oculto para el asistente"} />
            </div>
            <p className="text-[14px] leading-relaxed text-on-surface-variant">{e.summary}</p>
            {e.recommendation && (
              <div className="mt-3 flex gap-2.5 rounded-xl bg-primary-container/[0.06] p-3 text-[13.5px] text-on-surface">
                <Lightbulb className="mt-0.5 h-4 w-4 flex-shrink-0 text-tertiary-accent" />
                <span>{e.recommendation}</span>
              </div>
            )}
            <div className="mt-3 flex items-center justify-between text-[11.5px] text-outline">
              <span>{e.kind === "MANUAL" ? "Escrita" : "Aprendido"}: {when(e.kind === "MANUAL" ? e.updatedAt : e.learnedAt)}</span>
              <span className="flex items-center gap-3">
                <button type="button" onClick={() => setNote({ id: e.id, kind: e.kind, area: e.area, title: e.title, summary: e.summary, recommendation: e.recommendation ?? "", importance: e.importance })} className="font-bold text-tertiary-accent">Editar</button>
                {e.kind === "AUTO" && e.pinned && (
                  <button type="button" onClick={() => toggle.mutate({ id: e.id, pinned: false })} className="font-bold text-on-surface-variant">Volver a aprender</button>
                )}
                {e.kind === "MANUAL" && (
                  <button type="button" onClick={() => window.confirm("¿Borrar esta nota?") && remove.mutate(e.id)} className="flex items-center gap-1 font-bold text-error"><Trash2 className="h-3.5 w-3.5" /> Borrar</button>
                )}
              </span>
            </div>
          </div>
        ))}
      </div>

      {note && (
        <div className="fixed inset-0 z-[80] flex items-end justify-center bg-black/40 p-0 sm:items-center sm:p-4" onClick={() => setNote(null)}>
          <form
            onClick={(ev) => ev.stopPropagation()}
            onSubmit={(ev) => {
              ev.preventDefault();
              save.mutate(note);
            }}
            className="max-h-[92vh] w-full max-w-[520px] overflow-y-auto rounded-t-3xl bg-surface-container-lowest p-5 sm:rounded-3xl"
          >
            <div className="mb-3 flex items-center justify-between">
              <h2 className="text-[17px] font-extrabold text-on-surface">{note.id ? (note.kind === "AUTO" ? "Editar lo aprendido" : "Editar nota") : "Enseñarle algo al asistente"}</h2>
              <button type="button" onClick={() => setNote(null)} aria-label="Cerrar" className="flex h-11 w-11 items-center justify-center rounded-full text-outline hover:bg-surface-container"><X className="h-5 w-5" /></button>
            </div>
            {note.kind === "AUTO" && <p className="mb-3 rounded-lg bg-surface-container px-3 py-2 text-[12.5px] text-on-surface-variant">Al guardar, esta entrada queda fijada con tu texto y el asistente ya no la recalcula. Puedes soltarla con "Volver a aprender".</p>}
            <label className={`mb-1 ${note.kind === "AUTO" ? "hidden" : "block"} text-[12.5px] font-bold text-on-surface`}>Tema</label>
            <select hidden={note.kind === "AUTO"} value={note.area} onChange={(ev) => setNote({ ...note, area: ev.target.value })} className="mb-3 w-full rounded-xl border border-surface-container-high bg-white px-3 py-2.5 text-[14px]">
              {Object.entries(areas).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
            </select>
            <label className="mb-1 block text-[12.5px] font-bold text-on-surface">Título</label>
            <input value={note.title} maxLength={120} onChange={(ev) => setNote({ ...note, title: ev.target.value })} className="mb-3 w-full rounded-xl border border-surface-container-high bg-white px-3 py-2.5 text-[14px]" placeholder="Ej: Cómo se atienden los pedidos de fin de semana" />
            <label className="mb-1 block text-[12.5px] font-bold text-on-surface">Qué debe saber</label>
            <textarea value={note.summary} maxLength={4000} rows={6} onChange={(ev) => setNote({ ...note, summary: ev.target.value })} className="mb-3 w-full rounded-xl border border-surface-container-high bg-white px-3 py-2.5 text-[14px]" placeholder="Explícalo como se lo dirías a una persona nueva en el equipo." />
            <label className="mb-1 block text-[12.5px] font-bold text-on-surface">Qué recomendar (opcional)</label>
            <textarea value={note.recommendation} maxLength={1000} rows={2} onChange={(ev) => setNote({ ...note, recommendation: ev.target.value })} className="mb-3 w-full rounded-xl border border-surface-container-high bg-white px-3 py-2.5 text-[14px]" />
            <label className={`mb-1 ${note.kind === "AUTO" ? "hidden" : "block"} text-[12.5px] font-bold text-on-surface`}>Importancia</label>
            <div className={`mb-4 gap-2 ${note.kind === "AUTO" ? "hidden" : "flex"}`}>
              {[3, 2, 1].map((n) => (
                <Chip key={n} active={note.importance === n} onClick={() => setNote({ ...note, importance: n })}>{IMPORTANCE[n]}</Chip>
              ))}
            </div>
            <button type="submit" disabled={save.isPending} className="w-full rounded-full bg-primary-container px-4 py-3 text-[14px] font-bold text-white disabled:opacity-60">{save.isPending ? "Guardando..." : "Guardar nota"}</button>
          </form>
        </div>
      )}
    </div>
  );
}
