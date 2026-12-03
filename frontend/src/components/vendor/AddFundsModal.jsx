import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "../../lib/api.js";
import toast from "../../lib/toast.jsx";
import { currencyCodesFor, currencyLabel } from "../../lib/catalog.js";
import { Button } from "../ui/Button.jsx";
import { Input } from "../ui/Input.jsx";
import { Select } from "../ui/Select.jsx";
import { Modal } from "./invoices/Modal.jsx";

// Fondos manuales: la tienda le suma dinero a un usuario (un bono, un pago adelantado, una venta fuera del sistema). Queda disponible
// al instante, sin el plazo de reclamo, y en su historial con la nota. `staffList`: usuarios activos; `staffId`: el elegido de antes.
export function AddFundsModal({ staffList, staffId = "", defaultCurrency = "CUP", onClose }) {
  const queryClient = useQueryClient();
  const people = staffList.filter((s) => s.isActive);
  const [who, setWho] = useState(staffId || "");
  const [form, setForm] = useState({ currency: defaultCurrency, amount: "", note: "" });
  const add = useMutation({
    mutationFn: async () => (await api.post(`/vendor-staff/${who}/wallet/funds`, { currency: form.currency, amount: Number(form.amount), note: form.note.trim() })).data,
    onSuccess: () => {
      toast.success("Fondos agregados.", "Ya están disponibles en su billetera.");
      queryClient.invalidateQueries({ queryKey: ["team-funds"] });
      queryClient.invalidateQueries({ queryKey: ["staff-wallet", who] });
      onClose();
    },
    onError: (err) => toast.error(err.response?.data?.error ?? "No se pudieron agregar los fondos."),
  });
  const ready = !!who && !!form.currency && Number(form.amount) > 0 && form.note.trim().length >= 3;

  return (
    <Modal
      title="Agregar fondos"
      onClose={onClose}
      z="z-[60]"
      footer={
        <>
          <Button type="button" variant="outline" onClick={onClose}>Cancelar</Button>
          <Button type="button" disabled={!ready || add.isPending} onClick={() => add.mutate()}>{add.isPending ? "Agregando..." : "Agregar fondos"}</Button>
        </>
      }
    >
      <p className="mb-3 text-[13px] text-on-surface-variant">Le sumas dinero a su billetera. Queda disponible al instante y en su historial con tu nota.</p>
      <div className="flex flex-col gap-3">
        <Select label="Usuario" value={who} onChange={(e) => setWho(e.target.value)}>
          <option value="">Elige un usuario</option>
          {people.map((p) => (
            <option key={p.id} value={p.id}>{p.fullName}</option>
          ))}
        </Select>
        <div className="grid grid-cols-2 gap-3">
          <Select label="Moneda" value={form.currency} onChange={(e) => setForm({ ...form, currency: e.target.value })}>
            {currencyCodesFor(form.currency).map((c) => (
              <option key={c} value={c}>{currencyLabel(c)}</option>
            ))}
          </Select>
          <Input label="Monto" type="number" min="0" step="0.01" inputMode="decimal" value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} />
        </div>
        <label className="block">
          <span className="mb-1 block text-label-md text-on-surface-variant">Para qué son (obligatorio)</span>
          <textarea value={form.note} maxLength={300} rows={2} onChange={(e) => setForm({ ...form, note: e.target.value })} className="w-full rounded border border-outline-variant bg-surface-container-lowest px-3 py-2 text-[14px] outline-none focus:border-primary-container" />
        </label>
      </div>
    </Modal>
  );
}
