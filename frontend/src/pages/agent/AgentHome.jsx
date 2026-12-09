import { useState } from "react";
import { Link } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, Copy, Store } from "lucide-react";
import toast from "../../lib/toast.jsx";
import { api } from "../../lib/api.js";
import { AgentKycForm } from "../../components/agent/AgentKycForm.jsx";

// Resumen del agente de ventas. Mientras no envíe su verificación solo ve ese paso; después ve su código. Las tiendas, las
// comisiones y los productos para compartir se suman aquí cuando existan.
export default function AgentHome() {
  const queryClient = useQueryClient();
  const [copied, setCopied] = useState(false);
  const { data: agent, isLoading } = useQuery({ queryKey: ["sales-agent-me"], queryFn: async () => (await api.get("/sales-agents/me")).data.agent });
  const { data: memberships } = useQuery({ queryKey: ["sales-agent-memberships"], queryFn: async () => (await api.get("/sales-agents/me/memberships")).data.memberships, enabled: !!agent?.kycSubmitted });
  const count = (s) => (memberships ?? []).filter((m) => m.status === s).length;

  async function copyCode() {
    try {
      await navigator.clipboard.writeText(agent.code);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      toast.error("No se pudo copiar. Selecciona el código y cópialo.");
    }
  }

  if (isLoading || !agent) return <div className="h-40 animate-pulse rounded-2xl bg-surface-container-high" aria-hidden="true" />;

  if (!agent.kycSubmitted) {
    return (
      <div className="max-w-[760px]">
        <h1 className="font-display text-[26px] font-extrabold tracking-tight text-on-surface">Termina tu verificación</h1>
        <p className="mb-5 mt-1 text-[14.5px] text-on-surface-variant">Sin ella no puedes pedir trabajar con ninguna tienda.</p>
        <div className="rounded-2xl border border-surface-container-high bg-surface-container-lowest p-6">
          <AgentKycForm onSubmitted={() => queryClient.invalidateQueries({ queryKey: ["sales-agent-me"] })} />
        </div>
      </div>
    );
  }

  return (
    <div className="max-w-[760px]">
      <h1 className="font-display text-[26px] font-extrabold tracking-tight text-on-surface">Hola, {agent.fullName.split(" ")[0]}</h1>
      <p className="mb-5 mt-1 text-[14.5px] text-on-surface-variant">Tu cuenta de agente de ventas está lista.</p>

      <div className="rounded-2xl bg-primary p-6">
        <p className="text-[12.5px] font-bold uppercase tracking-wide text-on-primary-container">Tu código de agente</p>
        <div className="mt-2 flex flex-wrap items-center gap-3">
          <span className="font-display text-[34px] font-extrabold tracking-wide text-secondary-container">{agent.code}</span>
          <button type="button" onClick={copyCode} className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-white/10 px-4 text-[13.5px] font-bold text-white hover:bg-white/15">
            {copied ? <CheckCircle2 className="h-4 w-4" aria-hidden="true" /> : <Copy className="h-4 w-4" aria-hidden="true" />}
            {copied ? "Copiado" : "Copiar"}
          </button>
        </div>
        <p className="mt-3 max-w-[520px] text-[13.5px] leading-[21px] text-on-primary-container">
          Es el mismo para todas las tiendas. Tu cliente lo escribe en el carrito de una tienda que te haya aprobado y el pedido queda a tu nombre.
        </p>
      </div>

      <div className="mt-4 flex flex-wrap items-center gap-3 rounded-2xl border border-surface-container-high bg-surface-container-lowest p-4">
        <Store className="h-5 w-5 flex-shrink-0 text-tertiary-accent" aria-hidden="true" />
        <div className="min-w-0 flex-1">
          <p className="text-[14px] font-bold text-on-surface">
            {count("APPROVED") > 0 ? `Trabajas con ${count("APPROVED")} ${count("APPROVED") === 1 ? "tienda" : "tiendas"}` : "Pide trabajar con una tienda"}
          </p>
          <p className="mt-0.5 text-[12.5px] text-on-surface-variant">
            {count("PENDING") > 0 ? `${count("PENDING")} ${count("PENDING") === 1 ? "solicitud espera" : "solicitudes esperan"} respuesta. ` : ""}
            Cada tienda revisa tu verificación, fija tu comisión y te paga a su manera.
          </p>
        </div>
        <Link to="/agente/tiendas" className="inline-flex min-h-9 items-center justify-center rounded bg-secondary-container px-3.5 text-[12.5px] font-semibold text-on-secondary-container hover:brightness-95">
          Ver tiendas
        </Link>
      </div>
      <p className="mt-3 flex items-center gap-1.5 text-[12.5px] text-outline">
        <CheckCircle2 className="h-4 w-4 flex-shrink-0 text-verified" aria-hidden="true" /> Tu verificación está enviada.
      </p>
    </div>
  );
}
