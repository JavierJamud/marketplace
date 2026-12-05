import { useEffect, useMemo, useState } from "react";
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, ArrowRightLeft, Check, CheckCircle2, ScanBarcode, Trash2, Info, X, XCircle } from "lucide-react";
import { ScanIcon } from "../ui/ScanIcon.jsx";
import { Spinner } from "../ui/Spinner.jsx";
import { playScanSound, unlockScanSound } from "../../lib/scanSound.js";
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

// Una serie en su propio botón: cada número queda separado de los demás y se quita solo con su X.
// `state`: "ok" normal, "move" se moverá desde otro producto (ya confirmado), "clash" está en otro producto sin resolver.
function SerialChip({ code, state = "ok", onRemove }) {
  return (
    <li
      className={clsx(
        "inline-flex h-10 max-w-full items-center rounded-full border pl-3 font-mono text-[12.5px] font-semibold",
        state === "ok" && "border-outline-variant bg-surface-container-lowest text-on-surface",
        state === "move" && "border-verified/50 bg-verified/10 text-verified-dark",
        state === "clash" && "border-error/50 bg-error/10 text-error"
      )}
    >
      {state === "move" && <ArrowRightLeft className="mr-1.5 h-3.5 w-3.5 flex-shrink-0" aria-hidden="true" />}
      {state === "clash" && <AlertTriangle className="mr-1.5 h-3.5 w-3.5 flex-shrink-0" aria-hidden="true" />}
      <span className="min-w-0 truncate">{code}</span>
      <button type="button" onClick={onRemove} aria-label={`Quitar ${code}`} className="ml-0.5 flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-full text-outline hover:text-error">
        <X className="h-3.5 w-3.5" aria-hidden="true" />
      </button>
    </li>
  );
}

const CONFLICT_REASON = {
  SOLD: "ya se vendió",
  RESERVED: "está en un pedido sin confirmar",
};

// "Códigos y series (opcional)" del formulario de producto. Apagado no cambia nada. Encendido, cada unidad tiene su serie: se
// pegan en una lista (o se escanean) y el stock pasa a ser cuántas hay disponibles. En un producto nuevo la lista se guarda al crearlo
// (la envía el formulario); en uno existente se guarda con el botón. Una serie no puede estar en dos productos: si ya está en otro, se
// avisa en cuál y, si sigue disponible, se puede pasar a este con una confirmación (`moveCodes`).
export function ProductSerials({ productId, tracked, enabled, onEnabledChange, draft, onDraftChange, moveCodes, onMoveCodesChange, stockNow, onSaved, canWrite = true }) {
  const queryClient = useQueryClient();
  const [scanning, setScanning] = useState(false);
  const [lastScan, setLastScan] = useState(null);
  const [report, setReport] = useState(null);
  const [confirmOff, setConfirmOff] = useState(false);
  const [moveAsk, setMoveAsk] = useState(null);
  const [ownMove, setOwnMove] = useState([]);
  const moving = moveCodes ?? ownMove;
  const setMoving = onMoveCodesChange ?? setOwnMove;
  const parsed = useMemo(() => parseSerials(draft), [draft]);

  // Qué series de la lista ya existen en otro producto: se consulta un momento después de pegar o escribir.
  const [debounced, setDebounced] = useState("");
  useEffect(() => {
    const t = setTimeout(() => setDebounced(parsed.codes.join(",")), 450);
    return () => clearTimeout(t);
  }, [parsed.codes]);
  const check = useQuery({
    queryKey: ["unit-check", productId ?? "new", debounced],
    enabled: enabled && !!debounced,
    staleTime: 15000,
    queryFn: async () => (await api.post("/products/me/units/check", { codes: debounced.split(","), productId })).data,
  });
  const conflicts = useMemo(() => {
    const live = new Set(parsed.codes);
    return (check.data?.conflicts ?? []).filter((c) => live.has(c.code));
  }, [check.data, parsed.codes]);
  const conflictOf = new Map(conflicts.map((c) => [c.code, c]));
  const unresolved = conflicts.filter((c) => !moving.includes(c.code));

  const countsQuery = useInfiniteQuery({
    queryKey: ["product-units", productId, "", ""],
    initialPageParam: 1,
    enabled: !!productId && tracked,
    queryFn: async ({ pageParam }) => (await api.get(`/products/me/${productId}/units`, { params: { page: pageParam } })).data,
    getNextPageParam: () => undefined,
  });
  const counts = countsQuery.data?.pages[0]?.counts ?? { available: 0, reserved: 0, sold: 0 };

  const save = useMutation({
    mutationFn: async () => (await api.post(`/products/me/${productId}/units`, { codes: parsed.codes, enable: true, move: moving.filter((c) => parsed.codes.includes(c)) })).data,
    onSuccess: (data) => {
      setReport({ taken: data.taken, invalid: data.invalid });
      onDraftChange("");
      setMoving([]);
      onSaved?.({ serialTracking: true, stock: data.available });
      queryClient.invalidateQueries({ queryKey: ["product-units"] });
      queryClient.invalidateQueries({ queryKey: ["unit-check"] });
      queryClient.invalidateQueries({ queryKey: ["my-products"] });
      const moved = data.moved?.length ?? 0;
      toast.success(
        `${data.added === 1 ? "Se registró 1 serie" : `Se registraron ${data.added} series`}${moved ? ` (${moved} pasada${moved === 1 ? "" : "s"} desde otro producto)` : ""}.`
      );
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

  const joinDraft = (codes) => (codes.length ? `${codes.join("\n")}\n` : "");
  function removeCode(code) {
    onDraftChange(joinDraft(parsed.codes.filter((c) => c !== code)));
    setMoving(moving.filter((c) => c !== code));
  }

  function say(kind, text) {
    setLastScan({ kind, text, id: Date.now() });
    playScanSound(kind);
  }

  // Cada lectura de la cámara: se revisa en el momento. Repetida en la lista -> aviso de "ya agregada" (sonido de error). Ya en otro
  // producto -> se dice en cuál. Libre -> se suma con el sonido de lectura buena.
  async function onScan(raw) {
    const { codes } = parseSerials(raw);
    if (!codes.length) return say("error", `"${raw}" no sirve como serie.`);
    const code = codes[0];
    if (parseSerials(draft).codes.includes(code)) return say("dup", `${code} ya estaba en la lista.`);
    let hit = null;
    try {
      hit = (await api.post("/products/me/units/check", { codes: [code], productId })).data.conflicts?.find((c) => c.code === code);
    } catch {
      /* sin conexión: se suma igual y el servidor la revisa al guardar */
    }
    onDraftChange(`${draft.replace(/\s+$/, "")}${draft.trim() ? "\n" : ""}${code}\n`);
    if (hit) {
      queryClient.invalidateQueries({ queryKey: ["unit-check"] });
      return say("error", `${code} ya está en «${hit.in}»${hit.isProductCode ? " como código del producto" : ""}. Revísala abajo.`);
    }
    say("ok", `${code} agregada.`);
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
              rows={4}
              spellCheck={false}
              autoCapitalize="characters"
              placeholder={"SN-0001\nSN-0002\nSN-0003"}
              className="w-full rounded-xl border border-outline-variant bg-surface-container-lowest p-3 font-mono text-[13.5px] text-on-surface outline-none placeholder:text-outline focus:border-tertiary-accent focus:ring-2 focus:ring-tertiary-accent/25"
            />
          </label>
          <p className="mt-1 text-[12px] text-outline" aria-live="polite">
            {hasDraft ? summary : "Una por línea, o separadas por espacio o coma."}
          </p>

          {hasDraft && (
            <ul className="mt-2 flex max-h-56 flex-wrap gap-1.5 overflow-y-auto overscroll-contain" aria-label="Series por agregar">
              {parsed.codes.map((code) => (
                <SerialChip key={code} code={code} state={conflictOf.has(code) ? (moving.includes(code) ? "move" : "clash") : "ok"} onRemove={() => removeCode(code)} />
              ))}
            </ul>
          )}

          {conflicts.length > 0 && (
            <div role="status" className="mt-2 rounded-xl border border-error/30 bg-error/5 p-3">
              <p className="flex items-start gap-1.5 text-[13px] font-bold text-error">
                <AlertTriangle className="mt-0.5 h-4 w-4 flex-shrink-0" aria-hidden="true" />
                {conflicts.length === 1 ? "Una serie ya existe" : `${conflicts.length} series ya existen`}
              </p>
              <ul className="mt-2 flex flex-col gap-2">
                {conflicts.map((c) => (
                  <li key={c.code} className="flex flex-wrap items-center gap-x-3 gap-y-1.5 rounded-lg bg-surface-container-lowest px-3 py-2">
                    <div className="min-w-0 flex-1">
                      <p className="break-all font-mono text-[12.5px] font-bold text-on-surface">{c.code}</p>
                      <p className="text-[12px] text-on-surface-variant">
                        {c.isProductCode ? `Es el código del producto «${c.in}».` : `Ya está en «${c.in}»${CONFLICT_REASON[c.status] ? ` y ${CONFLICT_REASON[c.status]}` : ""}.`}
                      </p>
                    </div>
                    {moving.includes(c.code) ? (
                      <span className="inline-flex min-h-10 items-center gap-1.5 rounded-full bg-verified/10 px-3 text-[12.5px] font-bold text-verified-dark">
                        <CheckCircle2 className="h-4 w-4" aria-hidden="true" /> Se pasará aquí
                      </span>
                    ) : c.canMove ? (
                      <Button type="button" size="sm" variant="outline" className="min-h-10 gap-1.5 px-3" onClick={() => setMoveAsk(c)} disabled={!canWrite}>
                        <ArrowRightLeft className="h-4 w-4" aria-hidden="true" /> Pasar aquí
                      </Button>
                    ) : (
                      <span className="text-[12px] font-semibold text-outline">No se puede pasar</span>
                    )}
                  </li>
                ))}
              </ul>
              {unresolved.length > 0 && <p className="mt-2 text-[12px] text-on-surface-variant">Las que no pases se omiten al guardar; quítalas de la lista si ya no las quieres.</p>}
            </div>
          )}

          <div className="mt-2 flex items-center gap-2">
            <Button type="button" variant="outline" className="gap-1.5 px-3.5" aria-pressed={scanning} onClick={() => { unlockScanSound(); setScanning((v) => !v); }}>
              {scanning ? <X className="h-4 w-4" aria-hidden="true" /> : <ScanIcon />} {scanning ? "Cerrar" : "Cámara"}
            </Button>
            {productId && (
              <Button type="button" className="ml-auto gap-1.5 px-4" disabled={!hasDraft || save.isPending || !canWrite} onClick={() => save.mutate()}>
                {save.isPending ? <Spinner className="h-4 w-4 text-current" /> : <Check className="h-4 w-4" aria-hidden="true" />}
                {save.isPending ? "Guardando" : hasDraft ? `${tracked ? "Agregar" : "Guardar"} ${parsed.codes.length - unresolved.length}` : tracked ? "Agregar" : "Guardar"}
              </Button>
            )}
          </div>

          {scanning && (
            <div className="mt-2">
              <CameraScanner title="Escanea cada unidad" hint="Una lectura por unidad: cada serie se suma a la lista." sound={false} onScan={onScan} onClose={() => setScanning(false)} />
              {lastScan && (
                <p
                  key={lastScan.id}
                  role="status"
                  className={clsx(
                    "mt-1.5 flex items-start gap-1.5 rounded-xl px-3 py-2 text-[13px] font-bold",
                    lastScan.kind === "ok" ? "bg-verified/10 text-verified-dark" : "bg-error/10 text-error"
                  )}
                >
                  {lastScan.kind === "ok" ? <CheckCircle2 className="mt-0.5 h-4 w-4 flex-shrink-0" aria-hidden="true" /> : lastScan.kind === "dup" ? <AlertTriangle className="mt-0.5 h-4 w-4 flex-shrink-0" aria-hidden="true" /> : <XCircle className="mt-0.5 h-4 w-4 flex-shrink-0" aria-hidden="true" />}
                  <span className="min-w-0 break-words">{lastScan.kind === "dup" ? `Ya agregada: ${lastScan.text}` : lastScan.text}</span>
                </p>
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
      <ConfirmModal
        open={!!moveAsk}
        title="¿Pasar esta serie a este producto?"
        message={moveAsk ? `La serie ${moveAsk.code} está en «${moveAsk.in}». Si confirmas, se quita de allí (su stock baja en 1) y se agrega a este producto al guardar.` : ""}
        confirmLabel="Sí, pasarla"
        onConfirm={() => {
          setMoving([...new Set([...moving, moveAsk.code])]);
          setMoveAsk(null);
        }}
        onCancel={() => setMoveAsk(null)}
      />
    </div>
  );
}
