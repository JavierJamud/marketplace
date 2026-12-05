import { useMemo, useState } from "react";
import { useInfiniteQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Check, ScanBarcode, Trash2, Info, X } from "lucide-react";
import { ScanIcon } from "../ui/ScanIcon.jsx";
import { Spinner } from "../ui/Spinner.jsx";
import { unlockScanSound } from "../../lib/scanSound.js";
import clsx from "clsx";
import { api } from "../../lib/api.js";
import toast from "../../lib/toast.jsx";
import { parseSerials } from "../../lib/serials.js";
import { Button } from "../ui/Button.jsx";
import { Chip, ChipRow } from "../ui/Chip.jsx";
import { SearchBox } from "../ui/SearchBox.jsx";
import { CameraScanner } from "../pos/CameraScanner.jsx";
import { ConfirmModal } from "../ConfirmModal.jsx";
import ToggleSwitch from "../admin/ToggleSwitch.jsx";

const BOX = "rounded-xl border border-surface-container-high bg-surface-container/30 p-4";
const STATUS = {
  AVAILABLE: { text: "Disponible", cls: "bg-verified/10 text-verified-dark" },
  RESERVED: { text: "En un pedido", cls: "bg-secondary-container/25 text-on-surface" },
  SOLD: { text: "Vendida", cls: "bg-surface-container-high text-on-surface-variant" },
};

function Stat({ label, value, tone }) {
  return (
    <div className="rounded-lg bg-surface-container-lowest px-2.5 py-2 text-center">
      <p className={clsx("text-[20px] font-extrabold leading-none tabular-nums", tone)}>{value}</p>
      <p className="mt-1 text-[11.5px] leading-tight text-on-surface-variant">{label}</p>
    </div>
  );
}

// Lista de series ya registradas: buscar, filtrar por estado y quitar las que siguen disponibles.
function UnitsList({ productId, counts }) {
  const queryClient = useQueryClient();
  const [status, setStatus] = useState("");
  const [q, setQ] = useState("");
  const list = useInfiniteQuery({
    queryKey: ["product-units", productId, status, q],
    initialPageParam: 1,
    queryFn: async ({ pageParam }) => (await api.get(`/products/me/${productId}/units`, { params: { page: pageParam, ...(status ? { status } : {}), ...(q.trim() ? { q: q.trim() } : {}) } })).data,
    getNextPageParam: (last) => (last.page < last.pages ? last.page + 1 : undefined),
    placeholderData: (prev) => prev,
  });
  const remove = useMutation({
    mutationFn: async (unitId) => (await api.delete(`/products/me/${productId}/units/${unitId}`)).data,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["product-units", productId] });
      queryClient.invalidateQueries({ queryKey: ["my-products"] });
    },
    onError: (err) => toast.error(err.response?.data?.error ?? "No se pudo quitar la serie."),
  });
  const rows = list.data?.pages.flatMap((p) => p.units) ?? [];
  const total = list.data?.pages[0]?.total ?? 0;
  return (
    <div className="mt-3">
      <SearchBox value={q} onChange={setQ} placeholder="Buscar una serie" label="Buscar una serie" />
      <ChipRow className="mt-2 flex flex-wrap gap-1.5" label="Estado">
        <Chip active={!status} onClick={() => setStatus("")} count={counts.available + counts.reserved + counts.sold}>Todas</Chip>
        <Chip active={status === "AVAILABLE"} onClick={() => setStatus("AVAILABLE")} count={counts.available}>Disponibles</Chip>
        <Chip active={status === "SOLD"} onClick={() => setStatus("SOLD")} count={counts.sold}>Vendidas</Chip>
      </ChipRow>
      {list.isLoading ? (
        <p className="py-4 text-center text-[13px] text-on-surface-variant">Cargando series...</p>
      ) : rows.length === 0 ? (
        <p className="py-4 text-center text-[13px] text-on-surface-variant">{q || status ? "Ninguna serie coincide." : "Todavía no hay series."}</p>
      ) : (
        <ul className="mt-2 divide-y divide-surface-container-high overflow-hidden rounded-lg border border-surface-container-high bg-surface-container-lowest">
          {rows.map((u) => (
            <li key={u.id} className="flex min-h-12 items-center gap-2 px-3 py-1.5">
              <span className="min-w-0 flex-1 break-all font-mono text-[13px] font-semibold text-on-surface">{u.code}</span>
              <span className={clsx("flex-shrink-0 rounded-full px-2.5 py-0.5 text-[11.5px] font-semibold", STATUS[u.status].cls)}>
                {STATUS[u.status].text}
                {u.status === "SOLD" && u.orderCode ? ` · ${u.orderCode}` : ""}
              </span>
              {u.status === "AVAILABLE" && (
                <button type="button" onClick={() => remove.mutate(u.id)} disabled={remove.isPending} aria-label={`Quitar la serie ${u.code}`} className="flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-full text-error hover:bg-error/10 disabled:opacity-40">
                  <Trash2 className="h-4 w-4" aria-hidden="true" />
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {list.hasNextPage && (
        <Button variant="ghost" size="sm" className="mx-auto mt-1 flex min-h-10 px-4 text-tertiary-accent" disabled={list.isFetchingNextPage} onClick={() => list.fetchNextPage()}>
          {list.isFetchingNextPage ? "Cargando..." : `Ver ${Math.max(0, total - rows.length)} más`}
        </Button>
      )}
    </div>
  );
}

// "Códigos y series (opcional)" del formulario de producto. Apagado no cambia nada. Encendido, cada unidad tiene su serie: se
// pegan en una lista (o se escanean) y el stock pasa a ser cuántas hay disponibles. En un producto nuevo la lista se guarda al crearlo
// (la envía el formulario); en uno existente se guarda con el botón.
export function ProductSerials({ productId, tracked, enabled, onEnabledChange, draft, onDraftChange, stockNow, onSaved, canWrite = true }) {
  const queryClient = useQueryClient();
  const [scanning, setScanning] = useState(false);
  const [lastScan, setLastScan] = useState(null);
  const [report, setReport] = useState(null);
  const [confirmOff, setConfirmOff] = useState(false);
  const parsed = useMemo(() => parseSerials(draft), [draft]);

  const countsQuery = useInfiniteQuery({
    queryKey: ["product-units", productId, "", ""],
    initialPageParam: 1,
    enabled: !!productId && tracked,
    queryFn: async ({ pageParam }) => (await api.get(`/products/me/${productId}/units`, { params: { page: pageParam } })).data,
    getNextPageParam: () => undefined,
  });
  const counts = countsQuery.data?.pages[0]?.counts ?? { available: 0, reserved: 0, sold: 0 };

  const save = useMutation({
    mutationFn: async () => (await api.post(`/products/me/${productId}/units`, { codes: parsed.codes, enable: true })).data,
    onSuccess: (data) => {
      setReport({ taken: data.taken, invalid: data.invalid });
      onDraftChange("");
      onSaved?.({ serialTracking: true, stock: data.available });
      queryClient.invalidateQueries({ queryKey: ["product-units", productId] });
      queryClient.invalidateQueries({ queryKey: ["my-products"] });
      toast.success(data.added === 1 ? "Se registró 1 serie." : `Se registraron ${data.added} series.`);
    },
    onError: (err) => toast.error(err.response?.data?.error ?? "No se pudieron guardar las series."),
  });

  const turnOff = useMutation({
    mutationFn: async () => (await api.post(`/products/me/${productId}/serial-tracking`, { enabled: false })).data,
    onSuccess: () => {
      setConfirmOff(false);
      onSaved?.({ serialTracking: false });
      onEnabledChange(false);
      queryClient.invalidateQueries({ queryKey: ["my-products"] });
      toast.success("El producto volvió a llevar su stock normal.");
    },
    onError: (err) => {
      setConfirmOff(false);
      toast.error(err.response?.data?.error ?? "No se pudo desactivar.");
    },
  });

  function onToggle() {
    if (!enabled) return onEnabledChange(true);
    if (tracked) return setConfirmOff(true);
    onEnabledChange(false);
  }

  // Cada lectura de la cámara se suma a la lista (sin repetir) y se avisa qué pasó.
  function onScan(code) {
    const { codes } = parseSerials(code);
    if (!codes.length) return setLastScan({ ok: false, text: `"${code}" no sirve como serie.` });
    const known = new Set(parseSerials(draft).codes);
    if (known.has(codes[0])) return setLastScan({ ok: false, text: `${codes[0]} ya estaba en la lista.` });
    onDraftChange(`${draft.replace(/\s+$/, "")}${draft.trim() ? "\n" : ""}${codes[0]}\n`);
    setLastScan({ ok: true, text: `${codes[0]} agregada.` });
  }

  const hasDraft = parsed.codes.length > 0;
  const summary = [
    `${parsed.codes.length} ${parsed.codes.length === 1 ? "serie" : "series"}`,
    parsed.repeated ? `${parsed.repeated} repetida${parsed.repeated === 1 ? "" : "s"} se ignora${parsed.repeated === 1 ? "" : "n"}` : null,
    parsed.invalid.length ? `${parsed.invalid.length} no válida${parsed.invalid.length === 1 ? "" : "s"}` : null,
  ].filter(Boolean).join(" · ");

  return (
    <div id="producto-series" className={BOX}>
      <div className="flex items-start gap-2.5">
        <ScanBarcode className="mt-0.5 h-4 w-4 flex-shrink-0 text-tertiary-accent" aria-hidden="true" />
        <div className="min-w-0 flex-1">
          <p className="text-[13px] font-bold text-on-surface">Códigos y series (opcional)</p>
          <p className="mt-0.5 text-label-sm text-outline">
            {tracked
              ? "Cada unidad de este producto lleva su propia serie. El stock se cuenta solo."
              : "Para paneles, equipos o lo que traiga un número de serie por unidad: las registras una vez y se descuentan al vender."}
          </p>
        </div>
        <ToggleSwitch isActive={enabled} disabled={!canWrite} onToggle={onToggle} label="Cada unidad con su propia serie" />
      </div>

      {enabled && (
        <div className="mt-3 border-t border-surface-container-high/70 pt-3">
          {tracked && (
            <div className="mb-3 grid grid-cols-3 gap-2">
              <Stat label="Disponibles" value={counts.available} tone="text-verified-dark" />
              <Stat label="En pedidos" value={counts.reserved} tone="text-on-surface" />
              <Stat label="Vendidas" value={counts.sold} tone="text-on-surface-variant" />
            </div>
          )}

          {!tracked && (
            <p className="mb-2 flex items-start gap-1.5 rounded-lg bg-secondary-container/15 px-3 py-2 text-[12.5px] text-on-surface">
              <Info className="mt-0.5 h-3.5 w-3.5 flex-shrink-0 text-tertiary-accent" aria-hidden="true" />
              <span>
                {productId
                  ? stockNow > 0 ? `Hoy tienes ${stockNow} en stock: pasará a ser cuántas series registres.` : "El stock será cuántas series registres."
                  : "Se guardan al crear el producto."}
              </span>
            </p>
          )}

          <label className="block">
            <span className="mb-1 block text-label-md text-on-surface-variant">{tracked ? "Agregar más series" : "Pega las series"}</span>
            <textarea
              value={draft}
              onChange={(e) => onDraftChange(e.target.value)}
              rows={5}
              spellCheck={false}
              autoCapitalize="characters"
              placeholder={"SN-0001\nSN-0002\nSN-0003"}
              className="w-full rounded-xl border border-outline-variant bg-surface-container-lowest p-3 font-mono text-[13.5px] text-on-surface outline-none placeholder:text-outline focus:border-tertiary-accent focus:ring-2 focus:ring-tertiary-accent/25"
            />
          </label>
          <p className="mt-1 text-[12px] text-outline" aria-live="polite">
            {hasDraft ? summary : "Una por línea, o separadas por espacio o coma."}
          </p>

          <div className="mt-2 flex items-center gap-2">
            <Button type="button" variant="outline" className="gap-1.5 px-3.5" aria-pressed={scanning} onClick={() => { unlockScanSound(); setScanning((v) => !v); }}>
              {scanning ? <X className="h-4 w-4" aria-hidden="true" /> : <ScanIcon />} {scanning ? "Cerrar" : "Cámara"}
            </Button>
            {productId && (
              <Button type="button" className="ml-auto gap-1.5 px-4" disabled={!hasDraft || save.isPending || !canWrite} onClick={() => save.mutate()}>
                {save.isPending ? <Spinner className="h-4 w-4 text-current" /> : <Check className="h-4 w-4" aria-hidden="true" />}
                {save.isPending ? "Guardando" : hasDraft ? `${tracked ? "Agregar" : "Guardar"} ${parsed.codes.length}` : tracked ? "Agregar" : "Guardar"}
              </Button>
            )}
          </div>

          {scanning && (
            <div className="mt-2">
              <CameraScanner title="Escanea cada unidad" hint="Una lectura por unidad: cada serie se suma a la lista." onScan={onScan} onClose={() => setScanning(false)} />
              {lastScan && (
                <p role="status" className={clsx("mt-1.5 text-[12.5px] font-semibold", lastScan.ok ? "text-verified-dark" : "text-error")}>{lastScan.text}</p>
              )}
            </div>
          )}

          {report && (report.taken.length > 0 || report.invalid.length > 0) && (
            <div role="status" className="mt-2 rounded-lg bg-error/5 px-3 py-2 text-[12.5px] text-on-surface">
              {report.taken.length > 0 && (
                <p>
                  No se agregaron porque ya existen: {report.taken.slice(0, 6).map((t) => `${t.code} (${t.in})`).join(", ")}
                  {report.taken.length > 6 ? ` y ${report.taken.length - 6} más` : ""}.
                </p>
              )}
              {report.invalid.length > 0 && <p className="mt-1">No válidas: {report.invalid.slice(0, 6).join(", ")}. Usa letras, números, punto, guion o barra.</p>}
            </div>
          )}

          {tracked && productId && <UnitsList productId={productId} counts={counts} />}
          {tracked && (
            <button type="button" onClick={() => setConfirmOff(true)} className="mt-3 min-h-11 text-[13px] font-bold text-error hover:underline">
              Dejar de llevar series
            </button>
          )}
        </div>
      )}

      <ConfirmModal
        open={confirmOff}
        title="¿Dejar de llevar series?"
        message="El producto vuelve a su stock normal. Las series que registraste quedan guardadas como historial."
        confirmLabel={turnOff.isPending ? "Guardando..." : "Dejar de llevarlas"}
        confirmDisabled={turnOff.isPending}
        onConfirm={() => turnOff.mutate()}
        onCancel={() => setConfirmOff(false)}
      />
    </div>
  );
}
