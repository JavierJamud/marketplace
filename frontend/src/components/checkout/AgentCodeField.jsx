import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { CheckCircle2, X } from "lucide-react";
import { api } from "../../lib/api.js";

// "¿Te atendió un agente de ventas?": el cliente escribe el código que el agente le dio. No da descuento: solo hace que la venta
// también aparezca en el panel de ese agente. Solo se muestra si la tienda tiene agentes. `onChange` recibe el código ya
// comprobado (o null si lo quita); un código que no existe no se manda con el pedido.
export function AgentCodeField({ vendorId, value, onChange, className = "" }) {
  const { data } = useQuery({
    queryKey: ["agent-code-status", vendorId],
    queryFn: async () => (await api.get("/orders/agent-code/status", { params: { vendorId } })).data,
    enabled: !!vendorId,
    staleTime: 5 * 60 * 1000,
  });
  const [text, setText] = useState("");
  const [error, setError] = useState("");

  const check = useMutation({
    mutationFn: async () => (await api.post("/orders/agent-code/check", { vendorId, code: text })).data,
    onSuccess: (res) => {
      if (res.valid) {
        setError("");
        onChange({ code: text.trim().toUpperCase(), agentName: res.agentName });
      } else {
        setError("Ese código no existe en esta tienda. Revísalo con quien te atendió.");
      }
    },
    onError: () => setError("No pudimos comprobar el código. Prueba de nuevo."),
  });

  if (!data?.enabled && !value) return null;

  if (value) {
    return (
      <div className={`flex items-center justify-between rounded-md bg-verified/10 px-3 py-2 text-[12.5px] font-semibold text-verified-dark ${className}`}>
        <span className="flex items-center gap-1.5">
          <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" /> Te atendió {value.agentName} ({value.code})
        </span>
        <button
          type="button"
          onClick={() => {
            onChange(null);
            setText("");
          }}
          aria-label="Quitar código de agente"
          className="-my-2 -mr-2 flex h-11 w-11 shrink-0 items-center justify-center rounded-full hover:bg-verified/15"
        >
          <X className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
      </div>
    );
  }

  return (
    <div className={className}>
      <label htmlFor="agent-code" className="mb-1 block text-[12.5px] font-semibold text-on-surface">
        ¿Te recomendó un agente de ventas?
      </label>
      <div className="flex gap-2">
        <input
          id="agent-code"
          value={text}
          onChange={(e) => {
            setText(e.target.value.toUpperCase());
            setError("");
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              if (text.trim()) check.mutate();
            }
          }}
          placeholder="Código del agente (AG-XXXXXX)"
          autoComplete="off"
          className="h-10 min-w-0 flex-1 rounded border border-outline-variant bg-surface-container-lowest px-3 text-[13px] outline-none focus:border-tertiary-accent"
        />
        <button
          type="button"
          onClick={() => check.mutate()}
          disabled={!text.trim() || check.isPending}
          className="min-h-11 shrink-0 rounded-full border border-outline-variant px-4 text-[13px] font-bold text-on-surface-variant hover:bg-surface-container disabled:opacity-50"
        >
          {check.isPending ? "..." : "Aplicar"}
        </button>
      </div>
      <p className="mt-1 text-[11.5px] text-outline">El código te lo da el agente. No es un descuento: solo dice quién te atendió.</p>
      {error && <p role="alert" className="mt-1 text-[12.5px] font-semibold text-error">{error}</p>}
    </div>
  );
}
