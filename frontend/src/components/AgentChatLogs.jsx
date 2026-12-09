import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, MessageSquareText } from "lucide-react";
import { api } from "../lib/api.js";
import { ListSkeleton } from "./ui/Skeleton.jsx";

// Registro de las conversaciones de los agentes de ventas con el asistente de IA (solo lectura): lo que preguntan y lo que responde la
// IA, para mejorar el servicio y entrenarla. Lo usan la tienda (solo sus agentes) y la administración (todos).
const TOOL = { mi_cuenta: "Su cuenta", mis_tiendas: "Sus tiendas", mis_ganancias: "Sus ganancias", productos_de_una_tienda: "Productos de una tienda", tiendas_que_reciben_agentes: "Tiendas que reciben agentes", como_funciona_el_programa: "Reglas del programa", conversaciones_anteriores: "Chats anteriores" };
const when = (iso) => new Date(iso).toLocaleString("es-CU", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

export function AgentChatLogs({ base }) {
  const [openId, setOpenId] = useState(null);
  const list = useQuery({ queryKey: ["agent-chat-logs", base], queryFn: async () => (await api.get(base)).data.conversations });
  const one = useQuery({ queryKey: ["agent-chat-log", base, openId], queryFn: async () => (await api.get(`${base}/${openId}`)).data.conversation, enabled: !!openId });

  if (openId) {
    return (
      <div>
        <button type="button" onClick={() => setOpenId(null)} className="mb-2 inline-flex min-h-9 items-center gap-1.5 text-[12.5px] font-semibold text-tertiary-accent hover:underline">
          <ArrowLeft className="h-4 w-4" aria-hidden="true" /> Volver a la lista
        </button>
        {one.isLoading ? (
          <ListSkeleton rows={3} avatar={false} />
        ) : (
          <>
            <p className="mb-2 text-[14px] font-bold text-on-surface">{one.data?.title}</p>
            <ul className="space-y-2">
              {(one.data?.messages ?? []).map((m) => (
                <li key={m.id} className={`max-w-[92%] rounded-xl px-3 py-2 text-[13px] leading-[19px] ${m.role === "user" ? "ml-auto bg-primary-container text-white" : "bg-surface-container text-on-surface"}`}>
                  <p className="whitespace-pre-wrap break-words">{m.content}</p>
                  <p className={`mt-1 text-[11px] ${m.role === "user" ? "text-white/70" : "text-outline"}`}>
                    {m.role === "user" ? "Agente" : "Asistente"} · {when(m.createdAt)}
                    {m.toolsUsed?.length ? ` · consultó: ${m.toolsUsed.map((t) => TOOL[t] ?? t).join(", ")}` : ""}
                  </p>
                </li>
              ))}
            </ul>
          </>
        )}
      </div>
    );
  }

  if (list.isLoading) return <ListSkeleton rows={3} />;
  const rows = list.data ?? [];
  if (!rows.length) return <p className="rounded-xl border border-dashed border-surface-container-high p-6 text-center text-[13.5px] text-on-surface-variant">Todavía ningún agente ha usado el asistente.</p>;
  return (
    <ul className="space-y-1.5">
      {rows.map((c) => (
        <li key={c.id}>
          <button type="button" onClick={() => setOpenId(c.id)} className="flex min-h-11 w-full items-center gap-3 rounded-xl border border-surface-container-high bg-surface-container-lowest px-3 py-2 text-left hover:bg-surface-container">
            <MessageSquareText className="h-4 w-4 flex-shrink-0 text-tertiary-accent" aria-hidden="true" />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[13.5px] font-semibold text-on-surface">{c.title}</span>
              <span className="block truncate text-[12px] text-outline">{c.agent.name}{c.agent.code ? ` · ${c.agent.code}` : ""} · {c.messages} mensajes · {when(c.updatedAt)}</span>
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}
