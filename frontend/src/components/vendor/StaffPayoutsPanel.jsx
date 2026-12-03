import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../../lib/api.js";
import toast from "../../lib/toast.jsx";
import { formatPrice } from "../../lib/format.js";
import { Button } from "../ui/Button.jsx";
import { Input } from "../ui/Input.jsx";
import { WalletHistory } from "./AgentWalletCard.jsx";

const day = (iso) => new Date(iso).toLocaleString("es-CU", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });

// Solicitudes de pago de comisiones de los usuarios del equipo. "Pagado" se marca cuando ya les entregaste el dinero: queda como
// un movimiento en su billetera. Rechazar pide un motivo, que la persona ve.
export function StaffPayoutsPanel() {
  const queryClient = useQueryClient();
  const { data } = useQuery({
    queryKey: ["staff-payouts"],
    queryFn: async () => (await api.get("/vendor-staff/payouts")).data,
    refetchInterval: 15000,
  });
  const [open, setOpen] = useState(null); // { request, action }
  const totalText = (r) => r.items.map((i) => formatPrice(i.amount, i.currency)).join(" + ");
  const [note, setNote] = useState("");

  const resolve = useMutation({
    mutationFn: async () => (await api.post(`/vendor-staff/payouts/${open.request.items[0].id}/resolve`, { action: open.action, note: note.trim() || undefined })).data,
    onSuccess: () => {
      toast.success(open.action === "pay" ? "Pago registrado. Se lo avisamos a la persona." : "Solicitud rechazada. Se lo avisamos a la persona.");
      setOpen(null);
      queryClient.invalidateQueries({ queryKey: ["staff-payouts"] });
      queryClient.invalidateQueries({ queryKey: ["staff-wallet"] });
    },
    onError: (err) => toast.error(err.response?.data?.error ?? "No se pudo responder la solicitud."),
  });

  const pending = (data?.requests ?? []).filter((r) => r.status === "PENDING");
  if (!pending.length) return null;

  return (
    <section className="mb-6 rounded-2xl border border-[#f1c46b] bg-[#fff8e8] p-4" aria-label="Solicitudes de pago">
      <h2 className="mb-0.5 text-[16px] font-bold text-[#4a3000]">{pending.length === 1 ? "Un usuario pide su pago" : `${pending.length} usuarios piden su pago`}</h2>
      <p className="mb-3 text-[12.5px] text-[#4a3000]">Entrégales el dinero y marca la solicitud como pagada: se paga todo junto.</p>
      <div className="flex flex-col gap-3">
        {pending.map((r) => (
          <article key={r.id} className="rounded-xl bg-surface-container-lowest p-3.5">
            <ul className="mb-0.5">
              {r.items.map((i) => (
                <li key={i.id} className="text-[15px] font-extrabold text-on-surface">{formatPrice(i.amount, i.currency)}</li>
              ))}
            </ul>
            <p className="text-[13px] text-on-surface-variant">
              {r.staffName}
              {r.staffPhone ? ` · ${r.staffPhone}` : ""} · {day(r.createdAt)}
            </p>
            <div className="mt-3 flex flex-wrap gap-2">
              <Button size="sm" onClick={() => { setNote(""); setOpen({ request: r, action: "pay" }); }}>
                Marcar como pagado
              </Button>
              <Button size="sm" variant="outline" onClick={() => { setNote(""); setOpen({ request: r, action: "reject" }); }}>
                Rechazar
              </Button>
            </div>
          </article>
        ))}
      </div>

      {open && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-inverse-surface/40 p-4" onClick={() => setOpen(null)}>
          <div className="modal-panel-6 w-full max-w-md rounded-lg bg-surface-container-lowest p-6" onClick={(e) => e.stopPropagation()}>
            <h3 className="mb-1 text-title-lg font-bold text-on-surface">{open.action === "pay" ? "Registrar el pago" : "Rechazar la solicitud"}</h3>
            <p className="mb-4 text-[13px] text-on-surface-variant">
              {open.request.staffName} pide todo su fondo: {totalText(open.request)}.
              {open.action === "pay" && " Al confirmar se descuenta de su billetera, en cada moneda."}
            </p>
            <label className="mb-4 block">
              <span className="mb-1 block text-label-md text-on-surface-variant">{open.action === "pay" ? "Cómo le pagaste (opcional)" : "Motivo (obligatorio, lo ve la persona)"}</span>
              <textarea value={note} maxLength={300} rows={2} onChange={(e) => setNote(e.target.value)} placeholder={open.action === "pay" ? "Ej: Efectivo, transferencia..." : ""} className="w-full rounded border border-outline-variant bg-surface-container-lowest px-3 py-2 text-[14px] outline-none focus:border-primary-container" />
            </label>
            <div className="flex gap-2">
              <Button className="flex-1" disabled={resolve.isPending || (open.action === "reject" && note.trim().length < 3)} onClick={() => resolve.mutate()}>
                {resolve.isPending ? "Guardando..." : open.action === "pay" ? "Confirmar pago" : "Rechazar solicitud"}
              </Button>
              <Button variant="ghost" onClick={() => setOpen(null)}>
                Cancelar
              </Button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}

// Billetera de un usuario dentro de su ficha (para la tienda): saldos por moneda, historial y ajustes.
export function StaffWalletSection({ staffId }) {
  const queryClient = useQueryClient();
  const { data } = useQuery({ queryKey: ["staff-wallet", staffId], queryFn: async () => (await api.get(`/vendor-staff/${staffId}/wallet`)).data });
  const [adjusting, setAdjusting] = useState(false);
  const [form, setForm] = useState({ currency: "", amount: "", note: "" });
  // Fondos manuales: dinero que la tienda le suma a la persona, disponible al instante.
  const [adding, setAdding] = useState(false);
  const [funds, setFunds] = useState({ currency: "", amount: "", note: "" });
  const addFunds = useMutation({
    mutationFn: async () => (await api.post(`/vendor-staff/${staffId}/wallet/funds`, { currency: funds.currency.trim().toUpperCase(), amount: Number(funds.amount), note: funds.note.trim() })).data,
    onSuccess: () => {
      toast.success("Fondos agregados.", "Ya están disponibles en su billetera.");
      setAdding(false);
      setFunds({ currency: "", amount: "", note: "" });
      queryClient.invalidateQueries({ queryKey: ["staff-wallet", staffId] });
      queryClient.invalidateQueries({ queryKey: ["team-funds"] });
    },
    onError: (err) => toast.error(err.response?.data?.error ?? "No se pudieron agregar los fondos."),
  });

  const adjust = useMutation({
    mutationFn: async () => (await api.post(`/vendor-staff/${staffId}/wallet/adjust`, { currency: form.currency.trim().toUpperCase(), amount: Number(form.amount), note: form.note.trim() })).data,
    onSuccess: () => {
      toast.success("Ajuste guardado.");
      setAdjusting(false);
      setForm({ currency: "", amount: "", note: "" });
      queryClient.invalidateQueries({ queryKey: ["staff-wallet", staffId] });
    },
    onError: (err) => toast.error(err.response?.data?.error ?? "No se pudo guardar el ajuste."),
  });

  if (!data) return null;
  return (
    <div className="mb-5">
      {data.integrity && !data.integrity.ok && (
        <p role="alert" className="mb-3 rounded-xl bg-error/10 px-3.5 py-2.5 text-[13px] font-semibold text-error">
          Se detectó una alteración en esta billetera (un movimiento no coincide con su firma). Los pagos y los ajustes están bloqueados hasta que la administración lo revise.
        </p>
      )}
      <div className="mb-2 flex items-center justify-between gap-2">
        <h4 className="text-[14px] font-bold text-on-surface">Billetera de comisiones</h4>
        <div className="flex flex-wrap items-center justify-end gap-x-3">
          <button type="button" onClick={() => { setAdding((v) => !v); setAdjusting(false); }} className="min-h-11 px-1 text-[12.5px] font-bold text-tertiary-accent">
            {adding ? "Cerrar" : "Agregar fondos"}
          </button>
          <button type="button" onClick={() => { setAdjusting((v) => !v); setAdding(false); }} className="min-h-11 px-1 text-[12.5px] font-bold text-tertiary-accent">
            {adjusting ? "Cerrar ajuste" : "Hacer un ajuste"}
          </button>
        </div>
      </div>
      {data.balances.length > 0 ? (
        <ul className="mb-3 flex flex-wrap gap-2">
          {data.balances.map((b) => (
            <li key={b.currency} className="rounded-xl bg-surface-container px-3 py-2">
              <p className="text-[16px] font-extrabold text-on-surface">{formatPrice(b.total, b.currency)}</p>
              <p className="text-[11.5px] text-outline">{b.reserved > 0 ? `${formatPrice(b.reserved, b.currency)} en solicitudes de pago` : "sin solicitudes de pago"}</p>
              {b.processing > 0 && (
                <p className="text-[11.5px] text-outline">
                  {formatPrice(b.processing, b.currency)} en proceso (aún no se puede pedir; se libera el {new Date(b.releaseAt).toLocaleDateString("es-CU", { day: "numeric", month: "short" })})
                </p>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <p className="mb-3 text-[13px] text-on-surface-variant">Todavía no ha ganado comisiones.</p>
      )}

      {adding && (
        <div className="mb-3 rounded-xl border border-surface-container-high p-3.5">
          <p className="mb-2 text-[12.5px] text-on-surface-variant">Suma dinero a su billetera. Queda disponible al instante, sin esperar el plazo de reclamo, y en su historial con tu nota.</p>
          <div className="grid grid-cols-2 gap-2.5">
            <Input label="Moneda" value={funds.currency} onChange={(e) => setFunds({ ...funds, currency: e.target.value })} placeholder="CUP, USD..." />
            <Input label="Monto" type="number" min="0" step="0.01" inputMode="decimal" value={funds.amount} onChange={(e) => setFunds({ ...funds, amount: e.target.value })} />
          </div>
          <label className="mt-2.5 block">
            <span className="mb-1 block text-label-md text-on-surface-variant">Para qué son (obligatorio)</span>
            <textarea value={funds.note} maxLength={300} rows={2} onChange={(e) => setFunds({ ...funds, note: e.target.value })} className="w-full rounded border border-outline-variant bg-surface-container-lowest px-3 py-2 text-[14px] outline-none focus:border-primary-container" />
          </label>
          <Button className="mt-3" size="sm" disabled={!funds.currency.trim() || !(Number(funds.amount) > 0) || funds.note.trim().length < 3 || addFunds.isPending} onClick={() => addFunds.mutate()}>
            {addFunds.isPending ? "Agregando..." : "Agregar fondos"}
          </Button>
        </div>
      )}

      {adjusting && (
        <div className="mb-3 rounded-xl border border-surface-container-high p-3.5">
          <p className="mb-2 text-[12.5px] text-on-surface-variant">Para corregir un error o registrar un pago hecho fuera del sistema. Queda en su historial con tu nota. Usa un monto negativo para descontar.</p>
          <div className="grid grid-cols-2 gap-2.5">
            <Input label="Moneda" value={form.currency} onChange={(e) => setForm({ ...form, currency: e.target.value })} placeholder="CUP, USD..." />
            <Input label="Monto (+ o −)" type="number" step="0.01" inputMode="decimal" value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} />
          </div>
          <label className="mt-2.5 block">
            <span className="mb-1 block text-label-md text-on-surface-variant">Motivo (obligatorio)</span>
            <textarea value={form.note} maxLength={300} rows={2} onChange={(e) => setForm({ ...form, note: e.target.value })} className="w-full rounded border border-outline-variant bg-surface-container-lowest px-3 py-2 text-[14px] outline-none focus:border-primary-container" />
          </label>
          <Button className="mt-3" size="sm" disabled={!form.currency.trim() || !Number(form.amount) || form.note.trim().length < 3 || adjust.isPending} onClick={() => adjust.mutate()}>
            {adjust.isPending ? "Guardando..." : "Guardar ajuste"}
          </Button>
        </div>
      )}

      <WalletHistory entries={data.entries.slice(0, 30)} />
      {data.entries.length > 30 && <p className="mt-1 text-[12px] text-outline">Se muestran los 30 movimientos más recientes.</p>}
    </div>
  );
}
