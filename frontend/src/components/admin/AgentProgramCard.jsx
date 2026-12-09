import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Briefcase } from "lucide-react";
import { api } from "../../lib/api.js";
import { Button } from "../ui/Button.jsx";
import { AgentChatLogs } from "../AgentChatLogs.jsx";

// Programa de agentes de ventas (Admin > Configuración > General): cuántos agentes y solicitudes hay, y las conversaciones de los agentes con la
// IA. No hay comisión mínima ni máxima: cada tienda decide cuánto gana cada agente al aprobarlo.
export function AgentProgramCard() {
  const { data, isError } = useQuery({ queryKey: ["admin-agent-program"], queryFn: async () => (await api.get("/admin/settings/agent-program")).data, staleTime: 30 * 1000 });
  const [showChats, setShowChats] = useState(false);
  const m = data?.memberships ?? {};
  return (
    <div className="rounded-2xl border border-surface-container-high bg-surface-container-lowest p-5">
      <h2 className="mb-1 flex items-center gap-2 text-[14px] font-bold text-on-surface">
        <Briefcase className="h-4 w-4 flex-shrink-0 text-tertiary-accent" aria-hidden="true" /> Agentes de ventas
      </h2>
      <p className="text-[12.5px] leading-[18px] text-outline">
        Personas con cuenta propia que venden para varias tiendas. Cada tienda aprueba a quien quiera y decide cuánto gana cada agente (sin mínimo ni máximo), cómo le paga y si puede crear o aprobar pedidos.
      </p>
      {isError && <p className="mt-3 text-[12.5px] text-error">No se pudo cargar. Recarga la página.</p>}
      {data && (
        <p className="mt-3 border-t border-surface-container-high pt-3 text-[12.5px] text-on-surface-variant">
          Agentes: <strong className="text-on-surface">{data.agents}</strong> ({data.verified} verificados) · Solicitudes esperando: <strong className="text-on-surface">{m.PENDING ?? 0}</strong> · Trabajando con tiendas: <strong className="text-on-surface">{m.APPROVED ?? 0}</strong> · En pausa: <strong className="text-on-surface">{m.PAUSED ?? 0}</strong>
        </p>
      )}
      <div className="mt-3 border-t border-surface-container-high pt-3">
        <Button size="sm" variant="outline" onClick={() => setShowChats((v) => !v)} aria-expanded={showChats}>{showChats ? "Ocultar conversaciones con la IA" : "Ver conversaciones de los agentes con la IA"}</Button>
        {showChats && <div className="mt-3"><AgentChatLogs base="/admin/agent-assistant/conversations" /></div>}
      </div>
    </div>
  );
}
