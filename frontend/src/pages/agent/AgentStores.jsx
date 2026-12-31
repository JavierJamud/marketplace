import { useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Store, MessageCircle, Clock, CheckCircle2, PauseCircle, XCircle, ExternalLink } from "lucide-react";
import toast from "../../lib/toast.jsx";
import { api } from "../../lib/api.js";
import { Button } from "../../components/ui/Button.jsx";
import { Select } from "../../components/ui/Select.jsx";
import ToggleSwitch from "../../components/admin/ToggleSwitch.jsx";
import { ShareButton } from "../../components/agent/ShareButton.jsx";
import { Input } from "../../components/ui/Input.jsx";
import { ListSkeleton } from "../../components/ui/Skeleton.jsx";

// Tiendas del programa: las que ya respondieron (con las condiciones que fijó cada una) y las que reciben agentes, donde el
// agente pide trabajar. Cada tienda decide por su cuenta y paga lo suyo.
const STATUS = {
  PENDING: { label: "Esperando respuesta", icon: Clock, tone: "bg-[#fff1d6] text-[#4a3000]" },
  APPROVED: { label: "Trabajas con ella", icon: CheckCircle2, tone: "bg-verified/10 text-verified" },
  PAUSED: { label: "En pausa", icon: PauseCircle, tone: "bg-surface-container text-on-surface-variant" },
  REJECTED: { label: "No aprobada", icon: XCircle, tone: "bg-error/10 text-error" },
};

function logoUrl(path) {
  if (!path) return null;
  return /^https?:\/\//.test(path) ? path : `${api.defaults.baseURL}${path}`;
}

function StoreLogo({ store }) {
  const src = logoUrl(store.logoUrl);
  return src ? (
    <img src={src} alt="" className="h-10 w-10 flex-shrink-0 rounded-lg border border-surface-container-high object-cover" />
  ) : (
    <div className="flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-lg bg-surface-container text-on-surface-variant">
      <Store className="h-5 w-5" aria-hidden="true" />
    </div>
  );
}

function StatusPill({ status }) {
  const s = STATUS[status];
  if (!s) return null;
  const Icon = s.icon;
  return (
    <span className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11.5px] font-bold ${s.tone}`}>
      <Icon className="h-3.5 w-3.5" aria-hidden="true" /> {s.label}
    </span>
  );
}

function wa(phone, text) {
  const digits = String(phone ?? "").replace(/\D/g, "");
  return digits.length >= 8 ? `https://wa.me/${digits}?text=${encodeURIComponent(text)}` : null;
}

export default function AgentStores() {
  const queryClient = useQueryClient();
  const [params] = useSearchParams();
  const [q, setQ] = useState("");
  const [openId, setOpenId] = useState(null);
  const [message, setMessage] = useState("");
  const [category, setCategory] = useState("");
  const [consent, setConsent] = useState(false);
  const wanted = (params.get("tienda") ?? "").toLowerCase();

  const mine = useQuery({ queryKey: ["sales-agent-memberships"], queryFn: async () => (await api.get("/sales-agents/me/memberships")).data.memberships });
  const stores = useQuery({ queryKey: ["sales-agent-stores", q, category], queryFn: async () => (await api.get("/sales-agents/stores", { params: { q: q.trim() || undefined, category: category || undefined } })).data, placeholderData: (prev) => prev });

  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: ["sales-agent-memberships"] });
    queryClient.invalidateQueries({ queryKey: ["sales-agent-stores"] });
  };
  const request = useMutation({
    mutationFn: async (vendorId) => (await api.post("/sales-agents/memberships", { vendorId, message: message.trim() || undefined, acceptDataSharing: true })).data,
    onSuccess: () => {
      toast.success("Solicitud enviada. La tienda recibe un aviso y te responde.");
      setOpenId(null);
      setMessage("");
      setConsent(false);
      refresh();
    },
    onError: (err) => toast.error(err.response?.data?.error ?? "No se pudo enviar la solicitud."),
  });
  const cancel = useMutation({
    mutationFn: async (id) => api.post(`/sales-agents/memberships/${id}/cancel`),
    onSuccess: () => {
      toast.success("Solicitud retirada.");
      refresh();
    },
    onError: (err) => toast.error(err.response?.data?.error ?? "No se pudo retirar."),
  });

  const memberships = mine.data ?? [];
  const list = stores.data?.stores ?? [];
  const kycOk = stores.data?.kycSubmitted !== false;
  const agentCode = stores.data?.agentCode;
  const origin = typeof window !== "undefined" ? window.location.origin : "";

  return (
    <div className="max-w-[760px] space-y-6">
      <div>
        <h1 className="font-display text-[22px] font-extrabold tracking-tight text-on-surface">Tiendas</h1>
        <p className="mt-0.5 text-[13.5px] text-on-surface-variant">Pide trabajar con las tiendas que quieras. Cada una decide, fija tu comisión y te paga a su manera.</p>
      </div>

      {!kycOk && (
        <p role="status" className="rounded-xl bg-[#fff1d6] p-3 text-[13px] text-[#4a3000]">
          Antes de pedir trabajar con una tienda tienes que terminar tu verificación. <Link to="/agente" className="font-bold underline">Terminarla</Link>
        </p>
      )}

      {memberships.length > 0 && (
        <section>
          <h2 className="mb-2 text-[14px] font-bold text-on-surface">Mis solicitudes</h2>
          <ul className="space-y-2">
            {memberships.map((m) => {
              const chat = wa(m.contactWhatsapp, `Hola, soy agente de ventas en tu tienda ${m.store.name}. Quería ponerme de acuerdo contigo sobre el pago.`);
              return (
                <li key={m.id} className="rounded-xl border border-surface-container-high bg-surface-container-lowest p-3">
                  <div className="flex items-center gap-3">
                    <StoreLogo store={m.store} />
                    <div className="min-w-0 flex-1">
                      <p className="line-clamp-2 break-words text-[14px] font-bold leading-tight text-on-surface">{m.store.name}</p>
                      <StatusPill status={m.status} />
                    </div>
                    <div className="flex flex-shrink-0 items-center gap-1.5">
                      {m.status === "PENDING" && (
                        <Button size="sm" variant="outline" disabled={cancel.isPending} onClick={() => cancel.mutate(m.id)}>
                          Retirar
                        </Button>
                      )}
                      {chat && (
                        <a href={chat} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-9 items-center gap-1.5 rounded border border-outline px-3 text-[12.5px] font-semibold text-on-surface hover:bg-surface-container">
                          <MessageCircle className="h-4 w-4" aria-hidden="true" /> Contactar
                        </a>
                      )}
                    </div>
                  </div>
                  {m.terms?.text && (
                    <p className="mt-2 rounded-lg bg-surface-container px-3 py-2 text-[12.5px] leading-[18px] text-on-surface-variant">
                      <strong className="text-on-surface">Tus condiciones:</strong> {m.terms.text}
                      {m.terms.payoutNote ? ` · ${m.terms.payoutNote}` : ""}
                    </p>
                  )}
                  {m.reviewNote && <p className="mt-2 text-[12.5px] text-on-surface-variant">Mensaje de la tienda: {m.reviewNote}</p>}
                </li>
              );
            })}
          </ul>
        </section>
      )}

      <section>
        <div className="mb-2 flex flex-wrap items-end justify-between gap-2">
          <h2 className="text-[14px] font-bold text-on-surface">Tiendas que reciben agentes</h2>
          <div className="grid w-full gap-2 sm:w-auto sm:grid-cols-[200px_200px]">
            <Input label="Buscar por nombre" value={q} onChange={(e) => setQ(e.target.value)} />
            <Select label="Categoría" value={category} onChange={(e) => setCategory(e.target.value)}>
              <option value="">Todas</option>
              {(stores.data?.categories ?? []).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </Select>
          </div>
        </div>
        {stores.isLoading ? (
          <ListSkeleton rows={4} />
        ) : list.length === 0 ? (
          <p className="rounded-xl border border-dashed border-surface-container-high p-6 text-center text-[13.5px] text-on-surface-variant">
            {q || category ? "Ninguna tienda coincide con tu búsqueda." : "Por ahora ninguna tienda está recibiendo agentes. Vuelve pronto."}
          </p>
        ) : (
          <ul className="space-y-2">
            {list.map((s) => {
              const highlighted = wanted && s.slug === wanted;
              return (
                <li key={s.id} className={`rounded-xl border bg-surface-container-lowest p-3 ${highlighted ? "border-tertiary-accent" : "border-surface-container-high"}`}>
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                    <StoreLogo store={s} />
                    <div className="min-w-0 flex-1 basis-40">
                      <p className="line-clamp-2 break-words text-[14px] font-bold leading-tight text-on-surface">{s.name}</p>
                      <p className="truncate text-[12px] text-outline">{[s.category, s.isRestaurant ? "Restaurante" : null].filter(Boolean).join(" · ") || "Tienda"} · {s.productCount} {s.productCount === 1 ? "producto" : "productos"}</p>
                    </div>
                    <div className="flex w-full flex-shrink-0 items-center gap-1.5 sm:w-auto">
                    <a href={`/tienda/${s.slug}`} target="_blank" rel="noopener noreferrer" className="inline-flex h-9 w-9 flex-shrink-0 items-center justify-center rounded text-on-surface-variant hover:bg-surface-container" aria-label={`Ver la tienda ${s.name}`} title="Ver la tienda">
                      <ExternalLink className="h-4 w-4" aria-hidden="true" />
                    </a>
                    {agentCode && (
                      <ShareButton url={`${origin}/tienda/${s.slug}?agente=${agentCode}`} text={`${s.name}: mira sus productos`} label="Enlace" />
                    )}
                    {s.status && s.status !== "REJECTED" ? (
                      <StatusPill status={s.status} />
                    ) : (
                      <Button size="sm" disabled={!kycOk} onClick={() => { setOpenId(openId === s.id ? null : s.id); setMessage(""); setConsent(false); }}>
                        {s.status === "REJECTED" ? "Pedir otra vez" : "Pedir trabajar"}
                      </Button>
                    )}
                    </div>
                  </div>
                  {openId === s.id && (
                    <form
                      className="mt-3 space-y-2 border-t border-surface-container-high pt-3"
                      onSubmit={(e) => {
                        e.preventDefault();
                        request.mutate(s.id);
                      }}
                    >
                      <label className="block text-[12.5px] font-semibold text-on-surface" htmlFor={`msg-${s.id}`}>Mensaje para la tienda (opcional)</label>
                      <textarea
                        id={`msg-${s.id}`}
                        value={message}
                        onChange={(e) => setMessage(e.target.value)}
                        maxLength={400}
                        rows={3}
                        placeholder="Cuéntale cómo piensas vender sus productos."
                        className="w-full rounded-lg border border-outline-variant bg-surface-container-lowest p-2.5 text-[13.5px] text-on-surface placeholder:text-outline focus:border-primary-container focus:outline-none"
                      />
                      <div className="flex items-center justify-between gap-3 rounded-lg bg-surface-container px-3 py-2">
                        <span className="text-[12.5px] leading-[17px] text-on-surface">Acepto que mis datos y mi verificación de identidad se compartan con esta tienda para revisar mi solicitud.</span>
                        <ToggleSwitch isActive={consent} label="Acepto compartir mis datos con la tienda" onToggle={() => setConsent((v) => !v)} />
                      </div>
                      <div className="flex items-center justify-end gap-2">
                        <Button type="button" size="sm" variant="ghost" onClick={() => setOpenId(null)}>Cancelar</Button>
                        <Button type="submit" size="sm" disabled={request.isPending || !consent}>{request.isPending ? "Enviando..." : "Enviar solicitud"}</Button>
                      </div>
                    </form>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}
