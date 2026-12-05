import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useNavigate } from "react-router-dom";
import { CheckCircle2, CopyX, Package, Plus, X, XCircle } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import clsx from "clsx";
import { api } from "../../lib/api.js";
import { formatPrice } from "../../lib/format.js";
import { imgUrl } from "../../lib/imgUrl.js";
import { normalizeSerial } from "../../lib/serials.js";
import { lockPageScroll } from "../../lib/scrollLock.js";
import { playScanSound, unlockScanSound } from "../../lib/scanSound.js";
import { Button } from "../ui/Button.jsx";
import { ScanIcon } from "../ui/ScanIcon.jsx";
import { CameraScanner } from "../pos/CameraScanner.jsx";

const UNIT_STATUS = {
  AVAILABLE: { text: "Disponible", cls: "bg-verified/10 text-verified-dark" },
  RESERVED: { text: "En un pedido sin confirmar", cls: "bg-secondary-container/30 text-on-surface" },
  SOLD: { text: "Ya se vendió", cls: "bg-error/10 text-error" },
};

// Escáner suelto del panel: se abre desde cualquier pantalla, se apunta a un producto o a la etiqueta de una unidad y dice qué es,
// cuánto cuesta y si hay. Si la tienda no lo tiene, pregunta si se quiere agregar y abre el formulario de producto con el código ya puesto.
function ScanSheet({ scanUrl, canAdd, onClose }) {
  const navigate = useNavigate();
  const [result, setResult] = useState(null);
  const [typed, setTyped] = useState("");
  const queue = useRef(Promise.resolve());

  useEffect(() => {
    unlockScanSound();
    return lockPageScroll();
  }, []);

  async function handle(raw) {
    const code = normalizeSerial(raw);
    if (!code) return;
    let found;
    try {
      found = (await api.get(scanUrl, { params: { code } })).data;
    } catch (err) {
      playScanSound("error");
      return setResult({ id: Date.now(), type: "problem", code, text: err.response?.data?.error ?? "No se pudo leer el código. Revisa tu conexión." });
    }
    if (!found.found) {
      playScanSound("error");
      return setResult({ id: Date.now(), type: "missing", code });
    }
    // Una unidad vendida o en un pedido es información, pero no es algo que se pueda vender: suena a aviso de error.
    playScanSound(found.kind === "unit" && found.status !== "AVAILABLE" ? "dup" : "ok");
    setResult({ id: Date.now(), code, ...found, type: "found" });
  }
  const enqueue = (code) => {
    queue.current = queue.current.then(() => handle(code)).catch(() => {});
  };

  function submitTyped(e) {
    e.preventDefault();
    if (!typed.trim()) return;
    enqueue(typed);
    setTyped("");
  }

  function addAs(kind) {
    onClose();
    navigate(`/vendedor/productos?nuevo=1&${kind}=${encodeURIComponent(result.code)}`);
  }

  const p = result?.product;
  const status = result?.type === "found" && result.kind === "unit" ? UNIT_STATUS[result.status] : null;

  return createPortal(
    <div className="fixed inset-0 z-[70] flex flex-col bg-surface-container-lowest sm:items-center sm:justify-center sm:bg-inverse-surface/50 sm:p-4" role="dialog" aria-modal="true" aria-label="Escanear un producto">
      <div className="flex min-h-0 w-full flex-1 flex-col bg-surface-container-lowest sm:max-h-[92dvh] sm:max-w-md sm:flex-none sm:rounded-2xl">
        <div className="flex items-center justify-between gap-2 border-b border-surface-container-high py-1.5 pl-4 pr-1.5">
          <h3 className="text-[16px] font-extrabold text-on-surface">Escanear un producto</h3>
          <button type="button" onClick={onClose} aria-label="Cerrar el escáner" className="flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-full text-outline transition-colors hover:bg-surface-container">
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-3">
          <CameraScanner title="Apunta al código" sound={false} onScan={enqueue} />

          <form onSubmit={submitTyped} className="mt-3 flex items-center gap-2">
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
            <Button type="submit" variant="dark" size="sm" aria-label="Buscar el código" disabled={!typed.trim()} className="h-11 w-11 flex-shrink-0 rounded-full p-0">
              <Plus className="h-5 w-5" aria-hidden="true" />
            </Button>
          </form>

          <div aria-live="polite" className="mt-3 min-h-[120px]">
            <AnimatePresence mode="popLayout" initial={false}>
              {!result && (
                <motion.p key="empty" initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="rounded-xl bg-surface-container/50 px-3 py-6 text-center text-[13px] text-on-surface-variant">
                  Escanea un producto o la etiqueta de una unidad y aquí aparece qué es.
                </motion.p>
              )}

              {result?.type === "found" && (
                <motion.div key={result.id} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.16 }} className="rounded-2xl border border-surface-container-high p-3">
                  <div className="flex items-start gap-3">
                    {p.image ? <img src={imgUrl(p.image)} alt="" className="h-16 w-16 flex-shrink-0 rounded-xl object-cover" /> : <span className="flex h-16 w-16 flex-shrink-0 items-center justify-center rounded-xl bg-surface-container text-outline"><Package className="h-6 w-6" aria-hidden="true" /></span>}
                    <div className="min-w-0 flex-1">
                      <p className="break-words text-[15px] font-extrabold text-on-surface">{p.name}</p>
                      <p className="mt-0.5 text-[16px] font-extrabold text-primary">{formatPrice(p.price, p.currency)}</p>
                      <p className="mt-1 flex flex-wrap items-center gap-1.5 text-[12.5px] text-on-surface-variant">
                        {status && <span className={clsx("rounded-full px-2.5 py-0.5 text-[11.5px] font-bold", status.cls)}>{status.text}</span>}
                        {!status && <span className="inline-flex items-center gap-1 font-semibold text-verified-dark"><CheckCircle2 className="h-4 w-4" aria-hidden="true" /> En tu tienda</span>}
                      </p>
                    </div>
                  </div>
                  <dl className="mt-3 grid grid-cols-2 gap-2 text-[12.5px]">
                    <div className="rounded-lg bg-surface-container/60 px-2.5 py-2">
                      <dt className="text-outline">{status ? "Serie" : "Código"}</dt>
                      <dd className="break-all font-mono font-bold text-on-surface">{result.code}</dd>
                    </div>
                    <div className="rounded-lg bg-surface-container/60 px-2.5 py-2">
                      <dt className="text-outline">Existencias</dt>
                      <dd className="font-bold text-on-surface">{p.unlimitedStock ? "Siempre disponible" : p.stock ?? "—"}</dd>
                    </div>
                  </dl>
                  {result.serialTracking && <p className="mt-2 text-[12.5px] text-on-surface-variant">Este producto lleva una serie por unidad: escanea la etiqueta de cada una.</p>}
                  {!p.isActive && <p className="mt-2 text-[12.5px] font-semibold text-error">Está pausado: los clientes no lo ven.</p>}
                  {canAdd && (
                    <Button
                      variant="outline"
                      size="sm"
                      className="mt-3 min-h-10 w-full"
                      onClick={() => {
                        onClose();
                        navigate(`/vendedor/productos?editar=${p.id}`);
                      }}
                    >
                      Ver o editar el producto
                    </Button>
                  )}
                </motion.div>
              )}

              {result?.type === "missing" && (
                <motion.div key={result.id} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.16 }} className="rounded-2xl border-2 border-error/40 bg-error/5 p-3">
                  <p className="flex items-start gap-2 text-[14px] font-extrabold text-error">
                    <XCircle className="mt-0.5 h-5 w-5 flex-shrink-0" aria-hidden="true" /> Ese código no está en tu tienda
                  </p>
                  <p className="mt-1 break-all font-mono text-[13px] font-bold text-on-surface">{result.code}</p>
                  {canAdd ? (
                    <>
                      <p className="mt-3 text-[13px] font-semibold text-on-surface">¿Quieres agregarlo como un producto nuevo?</p>
                      <div className="mt-2 flex flex-col gap-2">
                        <Button className="min-h-11 w-full gap-1.5" onClick={() => addAs("serie")}>
                          <Plus className="h-4 w-4" aria-hidden="true" /> Sí, es la serie de una unidad
                        </Button>
                        <Button variant="outline" className="min-h-11 w-full gap-1.5" onClick={() => addAs("codigo")}>
                          <Plus className="h-4 w-4" aria-hidden="true" /> Sí, es el código de barras
                        </Button>
                        <Button variant="ghost" className="min-h-11 w-full" onClick={() => setResult(null)}>
                          No, seguir escaneando
                        </Button>
                      </div>
                    </>
                  ) : (
                    <p className="mt-2 text-[13px] text-on-surface-variant">Tu usuario no puede agregar productos. Avísale a la tienda.</p>
                  )}
                </motion.div>
              )}

              {result?.type === "problem" && (
                <motion.p key={result.id} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} className="flex items-start gap-2 rounded-xl bg-error/10 px-3 py-2.5 text-[13.5px] font-semibold text-error">
                  <CopyX className="mt-0.5 h-4 w-4 flex-shrink-0" aria-hidden="true" /> {result.text}
                </motion.p>
              )}
            </AnimatePresence>
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
}

// Botón del encabezado del panel: abre el escáner suelto. `scanUrl` depende de quién es la persona (tienda o agente de ventas).
export function PanelScanButton({ scanUrl, canAdd = false }) {
  const [open, setOpen] = useState(false);
  if (!scanUrl) return null;
  return (
    <>
      <button
        type="button"
        onClick={() => {
          unlockScanSound();
          setOpen(true);
        }}
        title="Escanear un producto"
        aria-label="Escanear un producto"
        className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-full text-on-surface-variant transition-colors hover:bg-surface-container-high"
      >
        <ScanIcon className="h-[18px] w-[18px]" />
      </button>
      {open && <ScanSheet scanUrl={scanUrl} canAdd={canAdd} onClose={() => setOpen(false)} />}
    </>
  );
}
