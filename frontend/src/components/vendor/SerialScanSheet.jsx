import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { CheckCircle2, CopyX, Plus, X, XCircle } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import clsx from "clsx";
import { api } from "../../lib/api.js";
import { normalizeSerial } from "../../lib/serials.js";
import { lockPageScroll } from "../../lib/scrollLock.js";
import { playScanSound, unlockScanSound } from "../../lib/scanSound.js";
import { Button } from "../ui/Button.jsx";
import { CameraScanner } from "../pos/CameraScanner.jsx";

// ok: se agregó. dup: ya estaba agregado (suena a error y el aviso lo dice con todas sus letras). error: no existe o no se puede usar.
const TONES = {
  ok: { Icon: CheckCircle2, cls: "bg-verified/10 text-verified-dark", title: null },
  dup: { Icon: CopyX, cls: "border-2 border-error bg-error/10 text-error", title: "Ya estaba agregado" },
  error: { Icon: XCircle, cls: "bg-error/10 text-error", title: null },
};

// Escáner continuo para armar un pedido: la cámara queda abierta y cada lectura se suma al pedido (una unidad con serie, o un
// producto con un solo código). También se puede escribir o pegar un código, y un lector USB funciona igual (termina con Enter).
// Suena como la caja de un comercio: un bip al agregar bien, otro sonido de error (distinto) si ya estaba agregado, y uno más serio si falla.
// `scanUrl` dice qué es el código (unidad o producto); `lines` es lo que ya tiene el pedido, para no repetir una unidad.
export function SerialScanSheet({ scanUrl, catalog, lines, onAddUnit, onAddProduct, onRemoveSerial, onClose }) {
  const [result, setResult] = useState(null);
  const [typed, setTyped] = useState("");
  const linesRef = useRef(lines);
  linesRef.current = lines;
  const catalogRef = useRef(catalog);
  catalogRef.current = catalog;
  const queue = useRef(Promise.resolve());

  useEffect(() => {
    unlockScanSound();
    return lockPageScroll();
  }, []);

  // El sonido se decide aquí, con el resultado (la cámara no suena sola): así un código repetido nunca suena a lectura buena.
  function show(tone, text) {
    setResult({ tone, text, id: Date.now() + Math.random() });
    playScanSound(tone);
  }

  async function handle(raw) {
    const code = normalizeSerial(raw);
    if (!code) return;
    if (linesRef.current.some((l) => l.serials?.includes(code))) return show("dup", `${code}: esa unidad ya está en el pedido.`);
    let found;
    try {
      found = (await api.get(scanUrl, { params: { code } })).data;
    } catch (err) {
      return show("error", err.response?.data?.error ?? "No se pudo leer el código. Revisa tu conexión.");
    }
    if (!found.found) return show("error", `${code}: no está registrado en tu tienda.`);
    const product = catalogRef.current.products.find((p) => p.id === found.product.id);
    if (!product) return show("error", `${found.product.name} no se puede vender ahora (pausado o fuera de tu plan).`);
    if (found.kind === "unit") {
      if (found.status === "SOLD") return show("error", `${code} ya se vendió.`);
      if (found.status === "RESERVED") return show("error", `${code} ya está en otro pedido sin confirmar.`);
      onAddUnit(product, code);
      return show("ok", `${product.name} · ${code}`);
    }
    if (found.serialTracking) return show("error", `${product.name} lleva una serie por unidad: escanea la etiqueta de cada unidad.`);
    if (linesRef.current.some((l) => l.productId === product.id)) return show("dup", `${product.name} ya está en el pedido: cambia la cantidad abajo.`);
    onAddProduct(product);
    show("ok", `${product.name} agregado.`);
  }

  // Las lecturas se atienden de a una, en orden: dos códigos seguidos no se pisan.
  const enqueue = (code) => {
    queue.current = queue.current.then(() => handle(code)).catch(() => {});
  };

  function submitTyped(e) {
    e.preventDefault();
    if (!typed.trim()) return;
    enqueue(typed);
    setTyped("");
  }

  const filled = lines.filter((l) => l.productId);
  const units = filled.reduce((n, l) => n + (Number(l.quantity) || 0), 0);
  const tone = result ? TONES[result.tone] : null;

  return createPortal(
    <div onClick={(e) => e.stopPropagation()} className="fixed inset-0 z-[70] flex flex-col bg-surface-container-lowest sm:items-center sm:justify-center sm:bg-inverse-surface/50 sm:p-4" role="dialog" aria-modal="true" aria-label="Escanear productos">
      <div className="flex min-h-0 w-full flex-1 flex-col bg-surface-container-lowest sm:max-h-[92dvh] sm:max-w-md sm:flex-none sm:rounded-2xl">
        <div className="flex items-center justify-between gap-2 border-b border-surface-container-high py-1.5 pl-4 pr-1.5">
          <h3 className="text-[16px] font-extrabold text-on-surface">Escanear</h3>
          <button type="button" onClick={onClose} aria-label="Cerrar el escáner" className="flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-full text-outline transition-colors hover:bg-surface-container">
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-3">
          <CameraScanner title="Apunta al código" sound={false} onScan={(c) => enqueue(c)} />

          <div aria-live="polite" className="mt-2 min-h-[48px]">
            {tone && (
                <motion.p
                  key={result.id}
                  initial={{ opacity: 0, y: -6, scale: 0.98 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  transition={{ duration: 0.14 }}
                  className={clsx("flex items-start gap-2 rounded-xl px-3 py-2.5 text-[13.5px] font-semibold", tone.cls)}
                  {...(result.tone === "dup" ? { animate: { opacity: 1, y: 0, scale: 1, x: [0, -6, 6, -4, 4, 0] }, transition: { duration: 0.35 } } : {})}
                >
                  <motion.span initial={{ scale: 0.4 }} animate={{ scale: 1 }} transition={{ type: "spring", stiffness: 500, damping: 18 }} className="mt-0.5 flex-shrink-0">
                    <tone.Icon className="h-4 w-4" aria-hidden="true" />
                  </motion.span>
                  <span className="min-w-0 break-words">
                    {tone.title && <strong className="block text-[14px] font-extrabold uppercase tracking-wide">{tone.title}</strong>}
                    {result.text}
                  </span>
                </motion.p>
            )}
          </div>

          <form onSubmit={submitTyped} className="mt-1 flex items-center gap-2">
            <input
              value={typed}
              onChange={(e) => setTyped(e.target.value)}
              aria-label="Escribe o pega un código"
              placeholder="Escribe o pega un código"
              autoCapitalize="characters"
              autoComplete="off"
              spellCheck={false}
              className="h-11 min-w-0 flex-1 rounded-xl border border-outline-variant bg-surface-container-lowest px-3 font-mono text-[14px] text-on-surface outline-none placeholder:font-sans placeholder:text-outline focus:border-tertiary-accent focus:ring-2 focus:ring-tertiary-accent/25"
            />
            <Button type="submit" variant="dark" size="sm" aria-label="Agregar el código" disabled={!typed.trim()} className="h-11 w-11 flex-shrink-0 rounded-full p-0">
              <Plus className="h-5 w-5" aria-hidden="true" />
            </Button>
          </form>

          <h4 className="mb-1.5 mt-4 text-[13px] font-bold text-on-surface">En el pedido</h4>
          {filled.length === 0 ? (
            <p className="rounded-xl bg-surface-container/50 px-3 py-4 text-center text-[13px] text-on-surface-variant">Todavía no escaneaste nada.</p>
          ) : (
            <ul className="flex flex-col gap-2">
              <AnimatePresence initial={false}>
                {filled.map((l) => {
                  const p = catalog.products.find((x) => x.id === l.productId);
                  return (
                    <motion.li layout key={l.productId + (l.size ?? "")} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={{ duration: 0.18 }} className="rounded-xl border border-surface-container-high p-2.5">
                      <div className="flex items-baseline justify-between gap-2">
                        <p className="min-w-0 break-words text-[13.5px] font-bold text-on-surface">{p?.name ?? "Producto"}</p>
                        <p className="flex-shrink-0 text-[13px] font-bold tabular-nums text-on-surface-variant">× {Number(l.quantity) || 0}</p>
                      </div>
                      {l.serials?.length > 0 && (
                        <div className="mt-1.5 flex flex-wrap gap-1.5">
                          {l.serials.map((c) => (
                            <span key={c} className="inline-flex h-10 items-center rounded-full bg-surface-container pl-3 font-mono text-[12.5px] font-semibold text-on-surface">
                              {c}
                              <button type="button" onClick={() => onRemoveSerial(l.productId, c)} aria-label={`Quitar ${c}`} className="flex h-10 w-10 items-center justify-center rounded-full text-outline hover:text-error">
                                <X className="h-3.5 w-3.5" aria-hidden="true" />
                              </button>
                            </span>
                          ))}
                        </div>
                      )}
                    </motion.li>
                  );
                })}
              </AnimatePresence>
            </ul>
          )}
        </div>

        <div className="flex items-center justify-between gap-3 border-t border-surface-container-high px-4 py-2.5 [padding-bottom:max(0.625rem,env(safe-area-inset-bottom))]">
          <p className="text-[13px] font-semibold text-on-surface-variant">
            <span className="text-[18px] font-extrabold tabular-nums text-on-surface">{units}</span> {units === 1 ? "unidad" : "unidades"}
          </p>
          <Button onClick={onClose} className="min-w-[96px]">
            Listo
          </Button>
        </div>
      </div>
    </div>,
    document.body
  );
}
