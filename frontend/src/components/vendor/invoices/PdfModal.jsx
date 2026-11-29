import { useEffect, useRef, useState } from "react";
import { Download, Share2, ZoomIn, ZoomOut } from "lucide-react";
import { Modal } from "./Modal.jsx";
import { Button } from "../../ui/Button.jsx";
import { Spinner } from "../../ui/Spinner.jsx";
import { getErrorMessage } from "../../../lib/api.js";
import { canShareFile, pdfAsFile, saveBlob } from "../../../lib/invoices.js";

const MAX_PAGES = 30;
// En el celular se dibuja con más puntos para que al ampliar se lea nítido; con muchas páginas no, por la memoria.
const NARROW = 600;
const SHARP_WIDTH = 1400;
const SHARP_PAGES = 8;

// El visor (pdf.js) se descarga solo cuando alguien abre un PDF. Se dibuja en la página porque muchos teléfonos no
// muestran un PDF dentro de una ventana.
async function openDocument(blob) {
  const [pdfjs, worker] = await Promise.all([import("pdfjs-dist/legacy/build/pdf.min.mjs"), import("pdfjs-dist/legacy/build/pdf.worker.min.mjs?worker")]);
  const port = new worker.default();
  const pdfWorker = new pdfjs.PDFWorker({ port });
  const task = pdfjs.getDocument({ data: new Uint8Array(await blob.arrayBuffer()), worker: pdfWorker, isEvalSupported: false });
  const close = async () => {
    await task.destroy().catch(() => {});
    pdfWorker.destroy();
    port.terminate();
  };
  try {
    return { doc: await task.promise, close };
  } catch (err) {
    await close();
    throw err;
  }
}

// `load` devuelve el PDF (Blob). `download`: cómo descargarlo, si es distinto de guardar lo que se ve (así la descarga de
// una factura emitida queda anotada). La vista previa no se descarga.
export function PdfModal({ title, load, fileName, onClose, download, actions = true }) {
  const [state, setState] = useState({ status: "loading", message: "", blob: null, pages: 0, total: 0 });
  const holder = useRef(null);
  const [zoom, setZoom] = useState(false);
  const loadRef = useRef(load);

  useEffect(() => {
    let alive = true;
    let opened = null;
    (async () => {
      let blob = null;
      try {
        blob = await loadRef.current();
      } catch (err) {
        const message = await getErrorMessage(err, "No se pudo preparar el PDF.");
        if (alive) setState((s) => ({ ...s, status: "error", message }));
        return;
      }
      try {
        opened = await openDocument(blob);
        if (!alive) return void opened.close();
        const total = opened.doc.numPages;
        const pages = Math.min(total, MAX_PAGES);
        setState({ status: "ready", message: "", blob, pages, total });
        const ratio = Math.min(window.devicePixelRatio || 1, 2);
        for (let i = 1; i <= pages && alive; i++) {
          const page = await opened.doc.getPage(i);
          const box = holder.current;
          if (!box || !alive) return;
          const base = page.getViewport({ scale: 1 });
          const width = Math.min(box.clientWidth, 820);
          const pixels = width < NARROW && pages <= SHARP_PAGES ? SHARP_WIDTH : width * ratio;
          const viewport = page.getViewport({ scale: pixels / base.width });
          const canvas = document.createElement("canvas");
          canvas.width = viewport.width;
          canvas.height = viewport.height;
          canvas.style.width = "100%";
          canvas.setAttribute("role", "img");
          canvas.setAttribute("aria-label", `Página ${i} de ${total}`);
          canvas.className = "mx-auto block sm:max-w-[820px] border border-surface-container-high bg-white shadow-sm";
          box.appendChild(canvas);
          await page.render({ canvasContext: canvas.getContext("2d"), viewport }).promise;
        }
      } catch {
        // El PDF llegó pero este navegador no puede dibujarlo: se puede descargar.
        if (alive) setState({ status: "unsupported", message: "", blob, pages: 0, total: 0 });
      }
    })();
    return () => {
      alive = false;
      opened?.close();
    };
  }, []);

  const file = state.blob ? pdfAsFile(state.blob, fileName) : null;

  return (
    <Modal
      title={title}
      onClose={onClose}
      wide
      z="z-[70]"
      footer={
        <>
          <Button type="button" variant="outline" onClick={onClose}>Cerrar</Button>
          {actions && file && canShareFile(file) && (
            <Button type="button" variant="outline" onClick={() => navigator.share({ files: [file], title: fileName }).catch(() => {})}>
              <Share2 className="h-4 w-4" aria-hidden="true" /> Compartir
            </Button>
          )}
          {actions && state.blob && (
            <Button type="button" onClick={() => (download ? download() : saveBlob(state.blob, fileName))}>
              <Download className="h-4 w-4" aria-hidden="true" /> Descargar PDF
            </Button>
          )}
        </>
      }
    >
      {state.status === "loading" && (
        <div className="flex flex-col items-center gap-3 py-16" role="status">
          <Spinner />
          <p className="text-body-md text-on-surface-variant">Preparando el PDF...</p>
        </div>
      )}
      {state.status === "error" && <p role="alert" className="py-8 text-center text-body-md text-error">{state.message}</p>}
      {state.status === "unsupported" && (
        <p role="status" className="py-8 text-center text-body-md text-on-surface">
          Este navegador no puede mostrar el PDF aquí.{actions ? " Descárgalo para verlo." : " Revisa los datos en el formulario."}
        </p>
      )}
      {state.status === "ready" && (
        <Button type="button" variant="outline" className="mb-3 w-full sm:hidden" aria-pressed={zoom} onClick={() => setZoom((z) => !z)}>
          {zoom ? <ZoomOut className="h-4 w-4" aria-hidden="true" /> : <ZoomIn className="h-4 w-4" aria-hidden="true" />}
          {zoom ? "Ver la página completa" : "Ampliar para leer"}
        </Button>
      )}
      <div className="overflow-x-auto">
        <div ref={holder} className={`flex min-h-0 flex-col gap-3 ${zoom ? "w-[260%] sm:w-full" : "w-full"}`} />
      </div>
      {state.total > state.pages && state.pages > 0 && <p className="mt-3 text-center text-[12.5px] text-outline">Se muestran {state.pages} de {state.total} páginas.</p>}
    </Modal>
  );
}
