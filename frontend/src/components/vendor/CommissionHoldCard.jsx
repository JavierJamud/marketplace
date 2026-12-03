import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Clock } from "lucide-react";
import { api } from "../../lib/api.js";
import toast from "../../lib/toast.jsx";
import { Button } from "../ui/Button.jsx";
import { Input } from "../ui/Input.jsx";

// Plazo para liberar las comisiones de tu equipo: cuántos días, desde la entrega, espera una comisión antes de poder pedirse (por si
// el cliente devuelve o reclama). Por defecto son los días de garantía de tu tienda; aquí puedes poner otro plazo.
export function CommissionHoldCard() {
  const queryClient = useQueryClient();
  const { data } = useQuery({ queryKey: ["commission-hold"], queryFn: async () => (await api.get("/vendor-staff/commission-hold")).data });
  const [mode, setMode] = useState("default");
  const [days, setDays] = useState("");

  useEffect(() => {
    if (!data) return;
    setMode(data.custom ? "custom" : "default");
    setDays(data.custom ? String(data.custom) : "");
  }, [data]);

  const save = useMutation({
    mutationFn: async () => (await api.patch("/vendor-staff/commission-hold", { days: mode === "custom" ? Number(days) : null })).data,
    onSuccess: (next) => {
      queryClient.setQueryData(["commission-hold"], next);
      queryClient.invalidateQueries({ queryKey: ["team-funds"] });
      toast.success("Plazo guardado.", "Vale para las comisiones de pedidos que se entreguen de ahora en adelante.");
    },
    onError: (err) => toast.error(err.response?.data?.error ?? "No se pudo guardar el plazo."),
  });

  if (!data) return null;
  const customValid = Number.isInteger(Number(days)) && Number(days) >= 1 && Number(days) <= data.max;
  const dirty = mode === "custom" ? Number(days) !== data.custom : data.custom !== null;
  const defaultText = data.warrantyDays ? `${data.warrantyDays} días (la garantía de tu tienda)` : "7 días (tu tienda no tiene garantía registrada)";

  return (
    <section className="mb-5 rounded-2xl border border-surface-container-high bg-surface-container-lowest p-4" aria-labelledby="hold-title">
      <h2 id="hold-title" className="mb-0.5 flex items-center gap-1.5 text-[15px] font-bold text-on-surface">
        <Clock className="h-4 w-4 text-tertiary-accent" aria-hidden="true" /> Plazo para liberar comisiones
      </h2>
      <p className="mb-3 text-[12.5px] text-outline">
        Una comisión se ve al instante pero se puede pedir solo cuando pasan estos días desde la entrega del pedido. Así, si el cliente devuelve el producto o reclama, no hay que quitarle dinero ya pagado a nadie.
      </p>
      <div role="radiogroup" aria-label="Plazo para liberar comisiones" className="flex flex-col gap-1.5">
        {[
          ["default", `Usar ${defaultText}`],
          ["custom", "Otro plazo"],
        ].map(([value, label]) => (
          <label key={value} className={`flex min-h-11 cursor-pointer items-center gap-2.5 rounded-lg border px-3 py-2 text-[13.5px] font-semibold ${mode === value ? "border-tertiary-accent bg-tertiary-accent/5 text-on-surface" : "border-outline-variant text-on-surface-variant"}`}>
            <input type="radio" name="hold-mode" checked={mode === value} onChange={() => setMode(value)} className="h-4 w-4 flex-shrink-0 accent-tertiary-accent" />
            <span className="min-w-0 break-words">{label}</span>
          </label>
        ))}
      </div>
      {mode === "custom" && (
        <div className="mt-2.5 max-w-[220px]">
          <Input label={`Días (1 a ${data.max})`} type="number" min="1" max={data.max} inputMode="numeric" value={days} onChange={(e) => setDays(e.target.value)} />
        </div>
      )}
      <p className="mt-2 text-[12.5px] text-on-surface-variant">
        Ahora mismo se esperan <strong className="text-on-surface">{data.effective} días</strong>, corridos (con sábados y domingos). Lo ya acreditado conserva el plazo que tenía.
      </p>
      <Button className="mt-3" size="sm" disabled={!dirty || (mode === "custom" && !customValid) || save.isPending} onClick={() => save.mutate()}>
        {save.isPending ? "Guardando..." : "Guardar plazo"}
      </Button>
    </section>
  );
}
