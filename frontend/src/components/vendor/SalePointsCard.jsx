import { useEffect, useId, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { MapPin, Pencil, Trash2, X } from "lucide-react";
import toast from "../../lib/toast.jsx";
import { api } from "../../lib/api.js";
import ToggleSwitch from "../admin/ToggleSwitch.jsx";
import { Input } from "../ui/Input.jsx";
import { Select } from "../ui/Select.jsx";
import { Button } from "../ui/Button.jsx";
import { ListSkeleton } from "../ui/Skeleton.jsx";
import { ConfirmModal } from "../ConfirmModal.jsx";
import { UnsavedChangesModal } from "../UnsavedChangesModal.jsx";
import { useDirtyModal } from "../../lib/useDirtyModal.js";
import { lockPageScroll } from "../../lib/scrollLock.js";
import { SALE_POINTS_KEY } from "../../lib/salePoints.js";
import { currencyCodesFor, currencyLabel } from "../../lib/catalog.js";

// Puntos de venta (Bloque 162), en Configuración > Cobertura: los lugares desde donde vende la tienda. Su ubicación y sus
// zonas de entrega se eligen entre las zonas de cobertura de arriba.

const zoneLabel = (z) => (z.countryName && z.countryName !== z.name ? `${z.name} (${z.countryName})` : z.name);
const errorText = (err, fallback) => err.response?.data?.error ?? fallback;

function draftFrom(point, zones) {
  if (point) {
    return {
      name: point.name,
      zoneKey: point.outOfZone ? "" : point.zoneKey,
      municipalityId: point.municipalityId ?? "",
      address: point.address ?? "",
      whatsapp: point.whatsapp ?? "",
      pickupEnabled: point.pickupEnabled,
      deliveryEnabled: point.deliveryEnabled,
      deliveryZoneKeys: point.zones.map((z) => z.key).filter((k) => zones.some((zone) => zone.key === k)),
      isActive: point.isActive,
      shippingMode: point.shippingMode ?? "",
      shippingLocal: point.shippingLocal != null ? String(Number(point.shippingLocal)) : "",
      shippingOther: point.shippingOther != null ? String(Number(point.shippingOther)) : "",
      shippingCurrency: point.shippingCurrency ?? "CUP",
    };
  }
  return { name: "", zoneKey: "", municipalityId: "", address: "", whatsapp: "", pickupEnabled: true, deliveryEnabled: true, deliveryZoneKeys: [], isActive: true, shippingMode: "", shippingLocal: "", shippingOther: "", shippingCurrency: "CUP" };
}

function SwitchRow({ label, hint, checked, onToggle }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <span className="min-w-0">
        <span className="block text-body-md font-semibold text-on-surface">{label}</span>
        {hint && <span className="block text-label-sm text-outline">{hint}</span>}
      </span>
      <ToggleSwitch isActive={checked} onToggle={onToggle} label={label} />
    </div>
  );
}

function PointModal({ point, zones, main, onClose }) {
  const queryClient = useQueryClient();
  const titleId = useId();
  const initial = useRef(draftFrom(point, zones));
  const [form, setForm] = useState(initial.current);
  const zone = zones.find((z) => z.key === form.zoneKey);
  const isDirty = JSON.stringify(form) !== JSON.stringify(initial.current);

  // Municipios o ciudades donde puede estar el punto: los que la tienda eligió, o todos los de la provincia.
  const needsAll = !!zone?.provinceId && zone.wholeProvince;
  const { data: allMunicipalities } = useQuery({
    queryKey: ["municipalities-for-province", zone?.provinceId],
    queryFn: async () => (await api.get(`/locations/provinces/${zone.provinceId}/municipalities`)).data.municipalities,
    enabled: needsAll,
  });
  const municipalities = needsAll ? allMunicipalities ?? [] : zone?.municipalities ?? [];

  const save = useMutation({
    mutationFn: async () => {
      const body = {
        ...form,
        municipalityId: form.municipalityId || null,
        address: form.address || null,
        whatsapp: form.whatsapp || null,
        deliveryZoneKeys: form.deliveryEnabled ? form.deliveryZoneKeys : [],
        // Vacío = el envío de siempre (el de la tienda o el de cada producto).
        shippingMode: form.deliveryEnabled && form.shippingMode ? form.shippingMode : null,
        shippingLocal: form.shippingMode === "FIXED" && form.shippingLocal !== "" ? Number(form.shippingLocal) : null,
        shippingOther: form.shippingMode === "FIXED" && form.shippingOther !== "" ? Number(form.shippingOther) : null,
        shippingCurrency: form.shippingMode === "FIXED" ? form.shippingCurrency : null,
      };
      return (await (point ? api.patch(`/vendors/me/sale-points/${point.id}`, body) : api.post("/vendors/me/sale-points", body))).data;
    },
    onSuccess: (data) => {
      queryClient.setQueryData(SALE_POINTS_KEY, data);
      toast.success(point ? "Punto actualizado." : "Punto creado.");
      if (!point) onClose();
    },
    onError: (err) => toast.error(errorText(err, "No se pudo guardar el punto.")),
  });

  const valid = form.name.trim().length >= 2 && !!form.zoneKey && (form.pickupEnabled || form.deliveryEnabled);
  const dirty = useDirtyModal({ isDirty, onClose, onSave: valid ? () => save.mutateAsync() : undefined });
  const closeRef = useRef(dirty.requestClose);
  closeRef.current = dirty.requestClose;

  useEffect(() => lockPageScroll(), []);
  useEffect(() => {
    const onKey = (e) => e.key === "Escape" && closeRef.current();
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);

  // Al elegir el lugar por primera vez, se entrega ahí por defecto.
  const chooseZone = (key) =>
    setForm((f) => ({
      ...f,
      zoneKey: key,
      municipalityId: "",
      deliveryZoneKeys: !point && key ? [key] : f.deliveryZoneKeys,
      name: !point && !f.name ? zones.find((z) => z.key === key)?.name ?? "" : f.name,
    }));
  const toggleDeliveryZone = (key) =>
    setForm((f) => ({ ...f, deliveryZoneKeys: f.deliveryZoneKeys.includes(key) ? f.deliveryZoneKeys.filter((k) => k !== key) : [...f.deliveryZoneKeys, key] }));

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4" onClick={dirty.handleBackdropClick}>
      <form
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="flex max-h-[90dvh] w-full max-w-md flex-col rounded-2xl bg-surface-container-lowest shadow-2xl motion-safe:animate-modal-pop"
        onSubmit={async (e) => {
          e.preventDefault();
          if (!valid) return;
          await save.mutateAsync().then(() => point && onClose()).catch(() => {});
        }}
      >
        <div className="flex items-center justify-between gap-3 border-b border-surface-container-high px-5 py-3">
          <h2 id={titleId} className="text-[16px] font-bold text-on-surface">{point ? "Editar punto de venta" : "Nuevo punto de venta"}</h2>
          <button type="button" onClick={dirty.requestClose} aria-label="Cerrar" className="flex h-11 w-11 items-center justify-center rounded-full text-outline hover:bg-surface-container">
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-3.5 overflow-y-auto px-5 py-4">
          <Select label="Dónde está" required value={form.zoneKey} onChange={(e) => chooseZone(e.target.value)}>
            <option value="">Elige una de tus zonas de cobertura</option>
            {zones.map((z) => (
              <option key={z.key} value={z.key}>{zoneLabel(z)}</option>
            ))}
          </Select>
          {zone && municipalities.length > 0 && (
            <Select label={zone.isState ? "Ciudad (opcional)" : "Municipio (opcional)"} value={form.municipalityId} onChange={(e) => setForm({ ...form, municipalityId: e.target.value })}>
              <option value="">Sin especificar</option>
              {municipalities.map((m) => (
                <option key={m.id} value={m.id}>{m.name}</option>
              ))}
            </Select>
          )}
          {!point && zone && zone.key !== (main?.zoneKey ?? null) && (!main || main.zones.some((z) => z.key === zone.key)) && (
            <p className="rounded-lg bg-surface-container px-3 py-2 text-[12.5px] text-on-surface-variant">
              El punto principal dejará de entregar en {zone.name}, para no ofrecer allí lo que solo tienes en el principal. Si también entregas desde él, márcalo al editarlo.
            </p>
          )}
          <Input label="Nombre del punto" required maxLength={60} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="Ej: La Habana, Vedado" />
          <Input label="Dirección (opcional)" maxLength={200} value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} />
          <Input label="WhatsApp de este punto (opcional)" inputMode="tel" maxLength={30} value={form.whatsapp} onChange={(e) => setForm({ ...form, whatsapp: e.target.value })} placeholder="Vacío: el de la tienda" />

          <div className="space-y-2 border-t border-surface-container-high pt-3">
            <SwitchRow label="Recogida en el punto" hint="El cliente va a buscar su pedido." checked={form.pickupEnabled} onToggle={() => setForm({ ...form, pickupEnabled: !form.pickupEnabled })} />
            <SwitchRow label="Entrega a domicilio" checked={form.deliveryEnabled} onToggle={() => setForm({ ...form, deliveryEnabled: !form.deliveryEnabled })} />
            {!form.pickupEnabled && !form.deliveryEnabled && <p role="alert" className="text-label-sm text-error">Enciende al menos una de las dos.</p>}
          </div>

          {form.deliveryEnabled && (
            <fieldset>
              <legend className="mb-1 text-label-md text-on-surface-variant">Entrega a domicilio en</legend>
              <div className="grid gap-x-3 sm:grid-cols-2">
                {zones.map((z) => (
                  <label key={z.key} className="flex min-h-11 items-center gap-2.5 text-body-md text-on-surface">
                    <input type="checkbox" className="h-4 w-4" checked={form.deliveryZoneKeys.includes(z.key)} onChange={() => toggleDeliveryZone(z.key)} />
                    <span className="min-w-0 break-words">{zoneLabel(z)}</span>
                  </label>
                ))}
              </div>
              {form.deliveryZoneKeys.length === 0 && <p className="text-label-sm text-outline">Sin marcar ninguna, solo entrega donde está el punto.</p>}
            </fieldset>
          )}

          {form.deliveryEnabled && (
            <div className="space-y-3 border-t border-surface-container-high pt-3">
              <Select label="Envío desde este punto" value={form.shippingMode} onChange={(e) => setForm({ ...form, shippingMode: e.target.value })}>
                <option value="">Igual que ahora (el de la tienda o el de cada producto)</option>
                <option value="FREE">Gratis</option>
                <option value="FIXED">Precio fijo</option>
                <option value="COORDINATE">A coordinar con el cliente</option>
              </Select>
              {form.shippingMode === "FIXED" && (
                <>
                  <div className="grid grid-cols-2 gap-3">
                    <Input label="Dentro de su provincia" type="number" min={0} step="any" required value={form.shippingLocal} onChange={(e) => setForm({ ...form, shippingLocal: e.target.value })} />
                    <Input label="Fuera de su provincia" type="number" min={0} step="any" required value={form.shippingOther} onChange={(e) => setForm({ ...form, shippingOther: e.target.value })} />
                  </div>
                  <Select label="Moneda del envío" value={form.shippingCurrency} onChange={(e) => setForm({ ...form, shippingCurrency: e.target.value })}>
                    {currencyCodesFor(form.shippingCurrency).map((c) => (
                      <option key={c} value={c}>{currencyLabel(c)}</option>
                    ))}
                  </Select>
                </>
              )}
            </div>
          )}

          {point && !point.isMain && (
            <div className="border-t border-surface-container-high pt-3">
              <SwitchRow label="Punto activo" hint="Apagado, los clientes no lo ven. No se borra nada." checked={form.isActive} onToggle={() => setForm({ ...form, isActive: !form.isActive })} />
            </div>
          )}
        </div>

        <div className="flex flex-col gap-2 border-t border-surface-container-high px-5 py-3 sm:flex-row sm:justify-end">
          <Button type="button" variant="outline" onClick={dirty.requestClose}>Cancelar</Button>
          <Button type="submit" disabled={!valid || save.isPending}>{save.isPending ? "Guardando..." : point ? "Guardar punto" : "Crear punto"}</Button>
        </div>
      </form>
      <UnsavedChangesModal open={dirty.confirming} saving={dirty.saving} onSave={valid ? dirty.handleSaveAndClose : undefined} onDiscard={dirty.handleDiscard} onCancel={dirty.handleKeepEditing} />
    </div>
  );
}

function PointRow({ point, zones, onEdit, onDelete }) {
  const place = [point.municipality?.name, point.province?.name ?? point.stateOther, point.country?.name].filter(Boolean).filter((x, i, a) => a.indexOf(x) === i).join(", ");
  const delivers = point.zones.map((z) => zones.find((zone) => zone.key === z.key)?.name).filter(Boolean);
  const ways = [
    point.pickupEnabled ? "Recogida" : null,
    point.deliveryEnabled ? `Entrega en ${delivers.length ? delivers.join(", ") : point.province?.name ?? point.stateOther ?? "su zona"}` : null,
  ].filter(Boolean).join(". ");
  const state = point.paused ? "En pausa por tu plan" : point.outOfZone ? "Fuera de tus zonas" : !point.isActive ? "Apagado" : null;

  return (
    <li className="flex flex-col gap-2 border-t border-surface-container-high py-3 first:border-t-0 sm:flex-row sm:items-start sm:gap-4">
      <div className="min-w-0 flex-1">
        <p className="flex flex-wrap items-center gap-2">
          <span className="break-words text-[14px] font-bold text-on-surface">{point.name}</span>
          {point.isMain && <span className="whitespace-nowrap rounded-full bg-surface-container px-2 py-0.5 text-[11px] font-bold text-on-surface-variant">Principal</span>}
          {state && <span className="whitespace-nowrap rounded-full bg-[#fff1d6] px-2 py-0.5 text-[11px] font-bold text-[#6b4500]">{state}</span>}
        </p>
        <p className="break-words text-[12.5px] text-on-surface-variant">{[place, point.address].filter(Boolean).join(". ")}</p>
        <p className="break-words text-[12.5px] text-on-surface-variant">{ways}</p>
        <p className="text-[12px] text-outline">
          {point.productCount} {point.productCount === 1 ? "producto" : "productos"}, {point.units} {point.units === 1 ? "unidad" : "unidades"}
        </p>
      </div>
      <div className="flex flex-shrink-0 gap-2">
        <button type="button" onClick={onEdit} className="flex min-h-11 items-center gap-1.5 rounded-lg border border-outline-variant px-3 text-[12.5px] font-semibold text-on-surface hover:bg-surface-container">
          <Pencil className="h-3.5 w-3.5" aria-hidden="true" /> Editar
        </button>
        {!point.isMain && (
          <button type="button" onClick={onDelete} aria-label={`Borrar ${point.name}`} className="flex min-h-11 items-center gap-1.5 rounded-lg border border-outline-variant px-3 text-[12.5px] font-semibold text-error hover:bg-error/5">
            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" /> Borrar
          </button>
        )}
      </div>
    </li>
  );
}

export function SalePointsCard() {
  const queryClient = useQueryClient();
  const [editing, setEditing] = useState(null); // null | "new" | punto
  const [removing, setRemoving] = useState(null);
  const [moveTo, setMoveTo] = useState("");
  const { data, isLoading, isError, refetch } = useQuery({ queryKey: SALE_POINTS_KEY, queryFn: async () => (await api.get("/vendors/me/sale-points")).data });

  const remove = useMutation({
    mutationFn: async ({ id, target }) => (await api.delete(`/vendors/me/sale-points/${id}`, { params: target ? { moveStockTo: target } : {} })).data,
    onSuccess: (result) => {
      queryClient.setQueryData(SALE_POINTS_KEY, result);
      queryClient.invalidateQueries({ queryKey: ["my-products"] });
      toast.success("Punto borrado.");
      setRemoving(null);
    },
    onError: (err) => toast.error(errorText(err, "No se pudo borrar el punto.")),
  });

  const points = data?.points ?? [];
  const zones = data?.zones ?? [];
  const limit = data?.limit ?? null;
  // Sin filas, la tienda tiene un punto: ella misma.
  const used = Math.max(1, points.length);
  const full = limit !== null && used >= limit;
  const hasStock = removing && (removing.units > 0 || removing.productCount > 0);
  const targets = removing ? points.filter((p) => p.id !== removing.id) : [];

  return (
    <section aria-labelledby="puntos-de-venta" className="mb-5 rounded-2xl border border-surface-container-high bg-surface-container-lowest p-6 shadow-sm">
      <div className="mb-3 flex flex-wrap items-start justify-between gap-2 border-b border-surface-container-high pb-4">
        <div className="min-w-0">
          <h2 id="puntos-de-venta" className="flex items-center gap-2 text-[17px] font-bold leading-snug text-on-surface sm:text-title-lg">
            <MapPin className="h-5 w-5 text-tertiary-accent" aria-hidden="true" /> Puntos de venta
          </h2>
          <p className="mt-0.5 text-[12.5px] text-outline">Los lugares desde donde vendes. Cada uno lleva sus existencias y, si quieres, sus precios.</p>
        </div>
        {data && (
          <span className="rounded-full bg-surface-container px-3 py-1 text-[11.5px] font-bold text-on-surface-variant">Puntos: {used}/{limit ?? "∞"}</span>
        )}
      </div>

      {isLoading && <ListSkeleton />}
      {isError && (
        <div className="flex flex-col items-start gap-2">
          <p className="text-body-md text-error">No se pudieron cargar tus puntos de venta.</p>
          <button type="button" onClick={() => refetch()} className="min-h-11 rounded-lg border border-outline-variant px-3 text-[13px] font-semibold">Reintentar</button>
        </div>
      )}

      {data && (
        <>
          {points.length === 0 ? (
            <p className="mb-3 text-body-md text-on-surface-variant">
              Hoy tu tienda vende desde un solo lugar. Agrega otro punto si guardas mercancía en más de una provincia o país.
            </p>
          ) : (
            <ul className="mb-2">
              {points.map((p) => (
                <PointRow key={p.id} point={p} zones={zones} onEdit={() => setEditing(p)} onDelete={() => { setRemoving(p); setMoveTo(points.find((x) => x.isMain)?.id ?? ""); }} />
              ))}
            </ul>
          )}

          {full ? (
            <p className="text-[12.5px] text-on-surface-variant">
              Tu plan {data.planName} permite {limit <= 1 ? "un solo punto de venta" : `hasta ${limit} puntos de venta`}.{" "}
              <Link to="/vendedor/verificacion" className="font-bold text-tertiary-accent underline">Ver planes</Link>
            </p>
          ) : zones.length === 0 ? (
            <p className="text-[12.5px] text-on-surface-variant">Primero agrega arriba las provincias o estados donde vendes.</p>
          ) : (
            <>
              <Button type="button" variant="outline" onClick={() => setEditing("new")}>Agregar punto de venta</Button>
              {points.length === 0 && zones.length === 1 && (
                <p className="mt-2 text-[12px] text-outline">Si el otro punto está en otra provincia, agrégala antes en tus zonas de cobertura.</p>
              )}
            </>
          )}
        </>
      )}

      {editing && (
        <PointModal key={editing === "new" ? "new" : editing.id} point={editing === "new" ? null : editing} zones={zones} main={points.find((p) => p.isMain)} onClose={() => setEditing(null)} />
      )}

      <ConfirmModal
        open={!!removing}
        danger
        title={`¿Borrar el punto "${removing?.name}"?`}
        message={hasStock ? "Las existencias de este punto pasan al punto que elijas." : "No tiene productos asignados."}
        confirmLabel={remove.isPending ? "Borrando..." : "Sí, borrar"}
        confirmDisabled={remove.isPending || (hasStock && !moveTo)}
        onConfirm={() => remove.mutate({ id: removing.id, target: hasStock ? moveTo : null })}
        onCancel={() => setRemoving(null)}
      >
        {hasStock && (
          <Select label="Pasar las existencias a" value={moveTo} onChange={(e) => setMoveTo(e.target.value)}>
            {targets.map((p) => (
              <option key={p.id} value={p.id}>{p.name}{p.isMain ? " (principal)" : ""}</option>
            ))}
          </Select>
        )}
      </ConfirmModal>
    </section>
  );
}
