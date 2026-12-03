import { useState } from "react";
import { Link } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import toast from "../../../lib/toast.jsx";
import { api } from "../../../lib/api.js";
import { Button } from "../../ui/Button.jsx";
import { Input } from "../../ui/Input.jsx";
import ToggleSwitch from "../../admin/ToggleSwitch.jsx";
import { ConfirmModal } from "../../ConfirmModal.jsx";
import { useUnsavedGuard } from "../../../lib/unsavedGuard.jsx";
import { SignatureModal } from "./SignatureModal.jsx";
import { INVOICE_SETTINGS_KEY, todayInCuba } from "../../../lib/invoices.js";

const ENTITY_TYPES = ["MIPYME", "TCP (trabajo por cuenta propia)", "Cooperativa no agropecuaria", "Empresa estatal", "Sociedad mercantil", "Persona natural"];
const FIELDS = ["legalName", "taxId", "entityType", "companyCode", "license", "contractNumber", "bankDetails", "paymentTerms", "notes", "prefix", "signerName", "signerRole"];
const draftFrom = (settings) => ({ ...Object.fromEntries(FIELDS.map((f) => [f, settings[f] ?? ""])), nextNumber: String(settings.nextNumber ?? 1) });
const card = "mb-4 rounded-2xl border border-surface-container-high bg-surface-container-lowest p-4 sm:p-5";
const area = "w-full rounded-xl border border-outline-variant bg-surface-container-lowest p-3 text-body-md text-on-surface outline-none focus:border-tertiary-accent";

// Firmas que los clientes dieron a la tienda: se usan en sus garantías y en sus próximas facturas. El dueño puede quitar la de un
// cliente que lo pida; las facturas ya emitidas no cambian.
function SavedClientSignatures() {
  const queryClient = useQueryClient();
  const [target, setTarget] = useState(null);
  const list = useQuery({
    queryKey: ["client-signatures"],
    queryFn: async () => (await api.get("/vendor-invoices/client-signatures")).data.signatures,
    staleTime: 10_000,
  });
  const remove = useMutation({
    mutationFn: async (idNumber) => (await api.delete("/vendor-invoices/client-signature", { params: { idNumber } })).data,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["client-signatures"] });
      queryClient.invalidateQueries({ queryKey: ["vendor-invoices"] });
      setTarget(null);
      toast.success("Firma borrada.", "Ya no se usará en nuevas facturas ni garantías.");
    },
    onError: (err) => toast.error(err.response?.data?.error ?? "No se pudo borrar la firma."),
  });
  const rows = list.data ?? [];
  return (
    <section className={card} aria-labelledby="inv-saved-sigs">
      <h2 id="inv-saved-sigs" className="mb-1 text-[16px] font-bold text-on-surface">Firmas guardadas de clientes</h2>
      <p className="mb-3 text-[12.5px] text-outline">
        Al firmar, el cliente autoriza que la tienda guarde su firma y la use en sus garantías y en sus próximas facturas. Si un cliente pide que la quites, bórrala aquí. Las facturas ya emitidas no cambian.
      </p>
      {list.isPending ? (
        <p className="text-[13px] text-on-surface-variant">Cargando...</p>
      ) : rows.length === 0 ? (
        <p className="rounded-xl border border-dashed border-outline-variant p-4 text-[13px] text-on-surface-variant">Todavía no hay firmas guardadas.</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {rows.map((r) => (
            <li key={r.idNumber} className="flex items-center gap-3 rounded-xl border border-surface-container-high p-2.5">
              <img src={r.image} alt={`Firma de ${r.name}`} className="h-12 w-20 flex-shrink-0 rounded bg-white object-contain" />
              <span className="min-w-0 flex-1">
                <span className="block break-words text-[13.5px] font-semibold text-on-surface">{r.name}</span>
                <span className="block text-[12px] text-outline">{r.idNumber} · firmó el {new Date(r.signedAt).toLocaleDateString("es-CU")}</span>
              </span>
              <Button type="button" variant="outline" className="!text-error" onClick={() => setTarget(r)}>Borrar</Button>
            </li>
          ))}
        </ul>
      )}
      <ConfirmModal
        open={!!target}
        danger
        title="¿Borrar la firma guardada?"
        message={target ? `Se borra la firma de ${target.name}. Sus facturas ya emitidas no cambian. La próxima vez tendrá que firmar de nuevo.` : ""}
        confirmLabel={remove.isPending ? "Borrando..." : "Sí, borrar"}
        confirmDisabled={remove.isPending}
        onConfirm={() => remove.mutate(target.idNumber)}
        onCancel={() => setTarget(null)}
      />
    </section>
  );
}

// Datos que salen en todas las facturas y la firma digital del dueño. Solo el dueño los cambia.
export function InvoiceSettingsForm({ data }) {
  const queryClient = useQueryClient();
  const { settings, store, permissions } = data;
  const owner = permissions.owner;
  const [form, setForm] = useState(() => draftFrom(settings));
  const [saved, setSaved] = useState(() => JSON.stringify(draftFrom(settings)));
  const [signing, setSigning] = useState(false);
  const [removing, setRemoving] = useState(false);
  const set = (field) => (e) => setForm((f) => ({ ...f, [field]: e.target.value }));
  const dirty = owner && JSON.stringify(form) !== saved;

  const apply = (next) => queryClient.setQueryData(INVOICE_SETTINGS_KEY, next);
  const fail = (fallback) => (err) => toast.error(err.response?.data?.error ?? fallback);

  const save = useMutation({
    mutationFn: async () => (await api.put("/vendor-invoices/settings", { ...form, prefix: form.prefix.trim() || "F", nextNumber: Number(form.nextNumber) || undefined })).data,
    onSuccess: (next) => {
      apply(next);
      setForm(draftFrom(next.settings));
      setSaved(JSON.stringify(draftFrom(next.settings)));
      toast.success("Datos de facturación guardados.");
    },
    onError: fail("No se pudieron guardar los datos."),
  });
  useUnsavedGuard(dirty, () => save.mutateAsync());

  // La firma se guarda al momento; el nombre y el cargo escritos en esa ventana, con ella.
  const sign = useMutation({
    mutationFn: async ({ data: image, signerName, signerRole }) => {
      await api.put("/vendor-invoices/settings/signature", { data: image });
      return (await api.put("/vendor-invoices/settings", { signerName, signerRole })).data;
    },
    onSuccess: (next) => {
      apply(next);
      const fields = { signerName: next.settings.signerName ?? "", signerRole: next.settings.signerRole ?? "" };
      setForm((f) => ({ ...f, ...fields }));
      setSaved((s) => JSON.stringify({ ...JSON.parse(s), ...fields }));
      setSigning(false);
      toast.success("Firma guardada.", "Saldrá en tus próximas facturas.");
    },
    onError: fail("No se pudo guardar la firma."),
  });
  const removeSignature = useMutation({
    mutationFn: async () => (await api.delete("/vendor-invoices/settings/signature")).data,
    onSuccess: (next) => {
      apply(next);
      setRemoving(false);
      toast.success("Firma borrada.");
    },
    onError: fail("No se pudo borrar la firma."),
  });
  const teamSignature = useMutation({
    mutationFn: async (value) => (await api.put("/vendor-invoices/settings", { staffCanUseSignature: value })).data,
    onSuccess: apply,
    onError: fail("No se pudo guardar."),
  });

  const ownerData = useMutation({
    mutationFn: async (value) => (await api.put("/vendor-invoices/settings", { showOwnerData: value })).data,
    onSuccess: apply,
    onError: fail("No se pudo guardar."),
  });

  const clientSignature = useMutation({
    mutationFn: async (value) => (await api.put("/vendor-invoices/settings", { requireClientSignature: value })).data,
    onSuccess: apply,
    onError: fail("No se pudo guardar."),
  });

  const example = `${(form.prefix.trim() || "F").toUpperCase()}-${todayInCuba().slice(0, 4)}-${String(Number(form.nextNumber) || 1).padStart(5, "0")}`;

  return (
    <div className="max-w-[820px]">
      {!owner && <p className="mb-4 rounded-lg bg-surface-container px-3.5 py-3 text-[13px] text-on-surface">Solo el dueño de la tienda cambia estos datos y la firma.</p>}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate();
        }}
      >
        <fieldset disabled={!owner} className="min-w-0">
          <section className={card} aria-labelledby="inv-company">
            <h2 id="inv-company" className="mb-1 text-[16px] font-bold text-on-surface">Datos de tu empresa en la factura</h2>
            <p className="mb-3 text-[12.5px] text-outline">
              De tu tienda salen el nombre comercial ({store.companyName}), el teléfono, el correo y la dirección{store.address ? `: ${store.address}` : ""}.{" "}
              <Link to="/vendedor/configuracion?tab=facturacion" className="font-semibold text-tertiary-accent underline">Cambiar la dirección</Link>
            </p>
            {!store.address && <p role="alert" className="mb-3 rounded-lg bg-[#fff1d6] px-3 py-2 text-[13px] text-[#4a3000]">Falta la dirección de la empresa: sin ella no puedes emitir facturas.</p>}
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <Input label="Razón social" maxLength={160} value={form.legalName} onChange={set("legalName")} placeholder={store.companyName} />
              <Input label="NIT o número de identificación de la empresa" maxLength={40} value={form.taxId} onChange={set("taxId")} placeholder={store.taxId ?? "NIT o número de entidad"} />
              <div>
                <Input label="Tipo de entidad" list="inv-entity-types" maxLength={60} value={form.entityType} onChange={set("entityType")} placeholder="MIPYME, TCP..." />
                <datalist id="inv-entity-types">{ENTITY_TYPES.map((t) => <option key={t} value={t} />)}</datalist>
              </div>
              <Input label="Número de contrato de la empresa" maxLength={60} value={form.contractNumber} onChange={set("contractNumber")} />
              <Input label="Código de la empresa" maxLength={60} value={form.companyCode} onChange={set("companyCode")} />
              <Input label="Licencia o registro comercial" maxLength={60} value={form.license} onChange={set("license")} />
            </div>
          </section>

          <section className={card} aria-labelledby="inv-pay">
            <h2 id="inv-pay" className="mb-3 text-[16px] font-bold text-on-surface">Pago y observaciones</h2>
            <div className="flex flex-col gap-3">
              {[
                ["bankDetails", "Información bancaria", "Banco, titular y número de cuenta", 3, 1000],
                ["paymentTerms", "Términos de pago", "Ej.: transferencia antes de recoger el producto", 2, 600],
                ["notes", "Observaciones", "Lo que quieras que salga en todas tus facturas", 2, 1000],
              ].map(([field, label, placeholder, rows, max]) => (
                <label key={field} className="block">
                  <span className="mb-1 block text-label-md text-on-surface-variant">{label}</span>
                  <textarea rows={rows} maxLength={max} className={area} placeholder={placeholder} value={form[field]} onChange={set(field)} />
                </label>
              ))}
              <p className="text-[12px] text-outline">Salen ya escritos en cada factura nueva y se pueden cambiar en ella.</p>
            </div>
          </section>

          <section className={card} aria-labelledby="inv-number">
            <h2 id="inv-number" className="mb-3 text-[16px] font-bold text-on-surface">Numeración</h2>
            <div className="grid grid-cols-2 gap-3">
              <Input label="Prefijo" maxLength={8} value={form.prefix} onChange={set("prefix")} />
              <Input label="Próximo número" type="number" min={settings.nextNumber ?? 1} step={1} value={form.nextNumber} onChange={set("nextNumber")} />
            </div>
            <p className="mt-2 text-[12.5px] text-on-surface-variant">La próxima factura será <strong className="text-on-surface">{example}</strong>.</p>
          </section>
        </fieldset>
        {owner && (
          <div className="mb-4 flex justify-end">
            <Button type="submit" disabled={!dirty || save.isPending}>{save.isPending ? "Guardando..." : "Guardar datos"}</Button>
          </div>
        )}
      </form>

      <section className={card} aria-labelledby="inv-sign">
        <h2 id="inv-sign" className="mb-1 text-[16px] font-bold text-on-surface">Firma digital</h2>
        <p className="mb-3 text-[12.5px] text-outline">Se pone sobre la línea "Emite" de tus facturas.</p>
        {data.signature ? (
          <div className="mb-3 rounded-xl border border-surface-container-high bg-white p-3">
            <img src={data.signature} alt="Tu firma guardada" className="mx-auto max-h-24 max-w-full" />
            {(settings.signerName || settings.signerRole) && <p className="mt-1 text-center text-[12.5px] text-[#44474c]">{[settings.signerName, settings.signerRole].filter(Boolean).join(", ")}</p>}
          </div>
        ) : (
          <p className="mb-3 text-body-md text-on-surface-variant">{data.hasSignature ? "Hay una firma guardada que solo el dueño puede ver y usar." : "Todavía no hay una firma guardada."}</p>
        )}
        {owner && (
          <>
            <div className="flex flex-wrap gap-2">
              <Button type="button" variant="outline" onClick={() => setSigning(true)}>{data.hasSignature ? "Cambiar firma" : "Crear mi firma"}</Button>
              {data.hasSignature && <Button type="button" variant="outline" className="!text-error" onClick={() => setRemoving(true)}>Borrar firma</Button>}
            </div>
            {data.hasSignature && (
              <div className="mt-3 flex items-center justify-between gap-3 border-t border-surface-container-high pt-3">
                <span className="min-w-0">
                  <span className="block text-[13.5px] font-semibold text-on-surface">Mi equipo puede usar mi firma</span>
                  <span className="block text-[12px] text-outline">Apagado, las facturas que haga o cambie tu equipo salen sin tu firma.</span>
                </span>
                <ToggleSwitch isActive={!!settings.staffCanUseSignature} disabled={teamSignature.isPending} onToggle={() => teamSignature.mutate(!settings.staffCanUseSignature)} label="Mi equipo puede usar mi firma" />
              </div>
            )}
          </>
        )}
      </section>

      {owner && (
        <section className={card} aria-labelledby="inv-owner-data">
          <div className="flex items-start justify-between gap-3">
            <span className="min-w-0">
              <h2 id="inv-owner-data" className="text-[16px] font-bold text-on-surface">Mis datos personales en la factura</h2>
              <span className="block text-[12.5px] text-outline">
                Encendido, la factura muestra el nombre y el carné del responsable de la tienda junto a los datos de la empresa. Apagado, solo muestra los de la empresa: nombre, dirección, número de identificación y tipo de entidad. También lo puedes cambiar en cada factura.
              </span>
            </span>
            <ToggleSwitch isActive={settings.showOwnerData !== false} disabled={ownerData.isPending} onToggle={() => ownerData.mutate(settings.showOwnerData === false)} label="Mostrar mis datos personales en las facturas" />
          </div>
        </section>
      )}

      {owner && (
        <section className="mb-5 rounded-2xl border border-surface-container-high bg-surface-container-lowest p-[22px]" aria-labelledby="inv-client-sign-setting">
          <div className="flex items-start justify-between gap-3">
            <span className="min-w-0">
              <h2 id="inv-client-sign-setting" className="text-[16px] font-bold text-on-surface">Firma del cliente al emitir</h2>
              <span className="block text-[12.5px] text-outline">
                Encendido, no se puede emitir una factura sin que el cliente firme en el teléfono. Esa firma es solo de esa factura: la próxima vez firma de nuevo, y si cambian los productos o los montos, también.
              </span>
            </span>
            <ToggleSwitch isActive={!!settings.requireClientSignature} disabled={clientSignature.isPending} onToggle={() => clientSignature.mutate(!settings.requireClientSignature)} label="Pedir la firma del cliente al emitir" />
          </div>
        </section>
      )}

      {owner && <SavedClientSignatures />}

      {signing && <SignatureModal title="Tu firma" signerName={settings.signerName} signerRole={settings.signerRole} useLabel="Guardar firma" busy={sign.isPending} onUse={(v) => sign.mutate(v)} onClose={() => setSigning(false)} />}
      <ConfirmModal
        open={removing}
        danger
        title="¿Borrar tu firma guardada?"
        message="Las facturas ya firmadas no cambian. Las nuevas saldrán sin firma hasta que crees otra."
        confirmLabel={removeSignature.isPending ? "Borrando..." : "Sí, borrar"}
        confirmDisabled={removeSignature.isPending}
        onConfirm={() => removeSignature.mutate()}
        onCancel={() => setRemoving(false)}
      />
    </div>
  );
}
