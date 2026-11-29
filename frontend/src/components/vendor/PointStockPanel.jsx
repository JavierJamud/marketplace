import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowRightLeft, X } from "lucide-react";
import toast from "../../lib/toast.jsx";
import { api } from "../../lib/api.js";
import { imgUrl } from "../../lib/imgUrl.js";
import { Button } from "../ui/Button.jsx";
import { Input } from "../ui/Input.jsx";
import { Select } from "../ui/Select.jsx";
import { SearchBox } from "../ui/SearchBox.jsx";
import ToggleSwitch from "../admin/ToggleSwitch.jsx";
import { ListSkeleton } from "../ui/Skeleton.jsx";
import { SALE_POINTS_KEY } from "../../lib/salePoints.js";
import { productMatches } from "../../lib/textMatch.js";
import { ABOVE_FLOATING_BUTTONS } from "../../lib/floatingButtons.js";

// Existencias de todos los puntos de venta en un solo lugar: cambiar varias a la vez y pasar mercancía de un punto a otro.
export const POINT_STOCK_KEY = ["point-stock"];
const LOW = 3;
const keyOf = (pointId, productId, size) => `${pointId}|${productId}|${size ?? ""}`;
const currentOf = (place, size) => (size ? Number(place.sizeStock?.[size] ?? 0) : Number(place.stock) || 0);
const errText = (err, fallback) => err.response?.data?.error ?? fallback;

function TransferModal({ product, from, points, onClose, onDone }) {
  const targets = points.filter((p) => p.id !== from.id);
  const source = product.places.find((x) => x.pointId === from.id);
  const sizes = product.sizes ?? [];
  const [to, setTo] = useState(targets[0]?.id ?? "");
  const [size, setSize] = useState(() => sizes.find((s) => currentOf(source, s) > 0) ?? sizes[0] ?? "");
  const [quantity, setQuantity] = useState("1");
  const available = currentOf(source, sizes.length ? size : null);
  const amount = Number(quantity);
  const valid = to && Number.isInteger(amount) && amount >= 1 && amount <= available;
  const there = product.places.find((x) => x.pointId === to);

  const move = useMutation({
    mutationFn: async () => (await api.post("/vendors/me/point-stock/transfer", { productId: product.id, fromPointId: from.id, toPointId: to, size: sizes.length ? size : null, quantity: amount })).data,
    onSuccess: (r) => {
      toast.success(`Pasaste ${r.moved} de ${r.from} a ${r.to}.`);
      onDone();
    },
    onError: (err) => toast.error(errText(err, "No se pudo pasar la mercancía.")),
  });

  useEffect(() => {
    const onKey = (e) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-inverse-surface/40 sm:items-center sm:p-4" onClick={onClose}>
      <form
        role="dialog"
        aria-modal="true"
        aria-labelledby="pasar-mercancia"
        onClick={(e) => e.stopPropagation()}
        onSubmit={(e) => {
          e.preventDefault();
          if (valid && !move.isPending) move.mutate();
        }}
        className="max-h-[90vh] w-full max-w-md overflow-y-auto rounded-t-2xl bg-surface-container-lowest p-5 sm:rounded-2xl"
      >
        <div className="mb-4 flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h3 id="pasar-mercancia" className="text-title-lg font-bold text-on-surface">Pasar mercancía</h3>
            <p className="break-words text-[13px] text-on-surface-variant">{product.name}, desde {from.name}</p>
          </div>
          <button type="button" onClick={onClose} aria-label="Cerrar" className="flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-full text-outline hover:bg-surface-container">
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="flex flex-col gap-3.5">
          <Select label="A qué punto" value={to} onChange={(e) => setTo(e.target.value)} autoFocus>
            {targets.map((p) => (
              <option key={p.id} value={p.id}>{p.name}</option>
            ))}
          </Select>
          {sizes.length > 0 && (
            <Select label="Talla" value={size} onChange={(e) => setSize(e.target.value)}>
              {sizes.map((s) => (
                <option key={s} value={s}>{s} (hay {currentOf(source, s)})</option>
              ))}
            </Select>
          )}
          <Input label={`Cuántas unidades (hay ${available})`} type="number" inputMode="numeric" min={1} max={available} step={1} value={quantity} onChange={(e) => setQuantity(e.target.value)} error={quantity !== "" && !valid && amount > available ? `En ${from.name} solo quedan ${available}.` : undefined} />
          {to && !there && <p className="text-[12.5px] text-on-surface-variant">Ese punto empezará a vender este producto, con su precio general.</p>}
        </div>
        <div className="mt-5 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <Button type="button" variant="outline" onClick={onClose}>Cancelar</Button>
          <Button type="submit" disabled={!valid || move.isPending}>{move.isPending ? "Pasando..." : "Pasar"}</Button>
        </div>
      </form>
    </div>
  );
}

export function PointStockPanel({ canWrite = true, onDirtyChange }) {
  const queryClient = useQueryClient();
  const { data, isLoading, isError, refetch, isFetching } = useQuery({ queryKey: POINT_STOCK_KEY, queryFn: async () => (await api.get("/vendors/me/point-stock")).data });
  const [chosen, setChosen] = useState(null);
  const [drafts, setDrafts] = useState({});
  const [search, setSearch] = useState("");
  const [onlyLow, setOnlyLow] = useState(false);
  const [transfer, setTransfer] = useState(null);
  const [conflicts, setConflicts] = useState([]);

  const points = data?.points ?? [];
  const editable = points.filter((p) => data.editable.includes(p.id));
  const point = editable.find((p) => p.id === chosen) ?? editable[0] ?? null;

  // Solo lo que de verdad cambió respecto a lo que hay ahora.
  const changes = useMemo(() => {
    const list = [];
    for (const [key, text] of Object.entries(drafts)) {
      const [pointId, productId, size] = key.split("|");
      const place = data?.products.find((p) => p.id === productId)?.places.find((x) => x.pointId === pointId);
      if (!place || text === "") continue;
      const stock = Number(text);
      const expected = currentOf(place, size || null);
      if (Number.isInteger(stock) && stock >= 0 && stock !== expected) list.push({ pointId, productId, size: size || null, expected, stock });
    }
    return list;
  }, [drafts, data]);

  useEffect(() => {
    onDirtyChange?.(changes.length > 0);
    if (!changes.length) return undefined;
    const warn = (e) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [changes.length, onDirtyChange]);

  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: POINT_STOCK_KEY });
    queryClient.invalidateQueries({ queryKey: ["my-products"] });
    queryClient.invalidateQueries({ queryKey: SALE_POINTS_KEY });
  };

  const save = useMutation({
    mutationFn: async () => (await api.patch("/vendors/me/point-stock", { changes: changes.slice(0, 500) })).data,
    onSuccess: async (r) => {
      setConflicts(r.conflicts);
      if (r.saved) toast.success(r.saved === 1 ? "Existencia guardada." : `${r.saved} existencias guardadas.`);
      await queryClient.invalidateQueries({ queryKey: POINT_STOCK_KEY });
      setDrafts({});
      refresh();
    },
    onError: (err) => toast.error(errText(err, "No se pudieron guardar los cambios.")),
  });

  if (isLoading) return <ListSkeleton />;
  if (isError) {
    return (
      <div role="alert" className="flex flex-col items-start gap-3 rounded-2xl border border-error/30 bg-error/[0.06] p-4">
        <p className="text-body-md text-on-surface">No se pudieron cargar las existencias.</p>
        <Button variant="outline" disabled={isFetching} onClick={() => refetch()}>{isFetching ? "Cargando..." : "Reintentar"}</Button>
      </div>
    );
  }
  if (!point) return <p className="text-body-md text-on-surface-variant">Esta vista aparece cuando tu tienda tiene dos o más puntos de venta.</p>;

  const sizesOf = (p) => (p.sizes?.length ? p.sizes : [null]);
  const sold = data.products.filter((p) => p.places.some((x) => x.pointId === point.id));
  const notSold = data.products.length - sold.length;
  const rows = sold
    .filter((p) => !search.trim() || productMatches(p, search))
    .filter((p) => {
      if (!onlyLow) return true;
      const place = p.places.find((x) => x.pointId === point.id);
      return !place.unlimited && sizesOf(p).some((s) => currentOf(place, s) <= LOW);
    });

  return (
    <div>
      {editable.length > 1 ? (
        <div role="group" aria-label="Punto de venta" className="mb-3 flex gap-2 overflow-x-auto pb-1">
          {editable.map((p) => (
            <button
              key={p.id}
              type="button"
              aria-pressed={p.id === point.id}
              onClick={() => setChosen(p.id)}
              className={`min-h-11 flex-shrink-0 whitespace-nowrap rounded-full border px-4 text-[13px] font-bold ${p.id === point.id ? "border-primary bg-primary text-on-primary" : "border-outline-variant bg-surface-container-lowest text-on-surface hover:bg-surface-container"}`}
            >
              {p.name}
              {p.pausedByPlan || !p.isActive ? " (en pausa)" : ""}
            </button>
          ))}
        </div>
      ) : (
        <p className="mb-3 text-[13.5px] text-on-surface-variant">Existencias de <strong className="text-on-surface">{point.name}</strong>, tu punto de venta.</p>
      )}

      <SearchBox className="mb-3 max-w-[520px]" value={search} onChange={setSearch} placeholder="Buscar producto" />
      <div className="mb-4 flex max-w-[520px] items-center justify-between gap-3">
        <span className="text-[13.5px] font-semibold text-on-surface">Solo los que tienen {LOW} o menos</span>
        <ToggleSwitch isActive={onlyLow} onToggle={() => setOnlyLow((v) => !v)} label={`Solo los que tienen ${LOW} o menos`} />
      </div>

      {conflicts.length > 0 && (
        <div role="alert" className="mb-3 rounded-xl border border-secondary/40 bg-secondary/[0.08] p-3.5 text-[13px] text-on-surface">
          <p className="font-bold">Estas existencias cambiaron mientras editabas y no se tocaron:</p>
          <ul className="mt-1">
            {conflicts.map((c) => (
              <li key={keyOf(c.pointId, c.productId, c.size)}>{c.name}{c.size ? ` (${c.size})` : ""} en {c.pointName}: ahora hay {c.current}.</li>
            ))}
          </ul>
          <button type="button" onClick={() => setConflicts([])} className="mt-1 min-h-11 text-[13px] font-bold underline">Entendido</button>
        </div>
      )}

      {rows.length === 0 ? (
        <p className="text-body-md text-on-surface-variant">{sold.length === 0 ? `Todavía no vendes ningún producto en ${point.name}.` : "Ningún producto coincide."}</p>
      ) : (
        <ul className="divide-y divide-surface-container-high overflow-hidden rounded-2xl border border-surface-container-high bg-surface-container-lowest">
          {rows.map((p) => {
            const place = p.places.find((x) => x.pointId === point.id);
            const movable = !place.unlimited && sizesOf(p).some((s) => currentOf(place, s) > 0);
            return (
              <li key={p.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3">
                {p.image ? <img src={imgUrl(p.image)} alt="" className="h-11 w-11 flex-shrink-0 rounded-lg object-cover" /> : <span className="h-11 w-11 flex-shrink-0 rounded-lg bg-surface-container" />}
                <div className="min-w-0 flex-1">
                  <p className="break-words text-[13.5px] font-semibold text-on-surface">{p.name}</p>
                  {!p.isActive && <p className="text-[12px] text-on-surface-variant">Pausado</p>}
                </div>
                <div className="flex w-full flex-wrap items-end justify-end gap-2 sm:w-auto">
                  {place.unlimited ? (
                    <span className="min-h-11 self-center text-[13px] text-on-surface-variant">Disponible siempre</span>
                  ) : (
                    sizesOf(p).map((size) => {
                      const key = keyOf(point.id, p.id, size);
                      const current = currentOf(place, size);
                      const value = drafts[key] ?? String(current);
                      const changed = value !== "" && Number(value) !== current;
                      return (
                        <label key={key} className="flex flex-col items-start text-[12px] text-on-surface-variant">
                          <span>{size ? `Talla ${size}` : "Unidades"}</span>
                          <input
                            type="number"
                            inputMode="numeric"
                            min={0}
                            step={1}
                            disabled={!canWrite}
                            aria-label={`Existencia de ${p.name}${size ? `, talla ${size}` : ""}, en ${point.name}`}
                            value={value}
                            onChange={(e) => setDrafts((d) => ({ ...d, [key]: e.target.value.replace(/[^\d]/g, "") }))}
                            onBlur={() => value === "" && setDrafts(({ [key]: _empty, ...rest }) => rest)}
                            className={`h-11 w-20 rounded-lg border bg-surface-container-lowest px-3 text-[15px] font-bold text-on-surface outline-none focus:border-tertiary-accent ${changed ? "border-tertiary-accent ring-1 ring-tertiary-accent" : "border-outline-variant"}`}
                          />
                        </label>
                      );
                    })
                  )}
                  {canWrite && (
                    <button
                      type="button"
                      disabled={!movable || changes.length > 0}
                      title={changes.length > 0 ? "Guarda los cambios antes de pasar mercancía" : undefined}
                      onClick={() => setTransfer(p)}
                      className="inline-flex h-11 items-center gap-1.5 rounded-lg border border-outline-variant px-3 text-[12.5px] font-bold text-on-surface hover:bg-surface-container disabled:opacity-40"
                    >
                      <ArrowRightLeft className="h-4 w-4" aria-hidden="true" /> Pasar
                    </button>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {notSold > 0 && (
        <p className="mt-3 text-[12.5px] text-on-surface-variant">
          {notSold === 1 ? "Hay 1 producto que no se vende" : `Hay ${notSold} productos que no se venden`} en {point.name}. Para sumarlo, pásale mercancía desde otro punto o márcalo en la ficha, en "Dónde se vende".
        </p>
      )}

      {canWrite && changes.length > 0 && (
        <div className={`${ABOVE_FLOATING_BUTTONS} z-10 mt-4 flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-surface-container-high bg-surface-container-lowest p-3 shadow-lg`}>
          <div aria-live="polite">
            <p className="text-[13.5px] font-bold text-on-surface">{changes.length === 1 ? "1 cambio sin guardar" : `${changes.length} cambios sin guardar`}</p>
            <p className="text-[12px] text-on-surface-variant">Guarda para poder pasar mercancía.</p>
          </div>
          <div className="flex gap-2">
            <Button variant="outline" onClick={() => setDrafts({})} disabled={save.isPending}>Descartar</Button>
            <Button onClick={() => save.mutate()} disabled={save.isPending}>{save.isPending ? "Guardando..." : "Guardar"}</Button>
          </div>
        </div>
      )}

      {transfer && (
        <TransferModal
          product={transfer}
          from={point}
          points={points}
          onClose={() => setTransfer(null)}
          onDone={() => {
            setTransfer(null);
            refresh();
          }}
        />
      )}
    </div>
  );
}
