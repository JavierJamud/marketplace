import { useEffect, useRef, useState } from "react";
import { LogIn, X } from "lucide-react";
import { Replayer } from "@rrweb/replay";
import "@rrweb/replay/dist/style.css";
import { api } from "../../lib/api.js";
import { timeSince } from "../../lib/relativeTime.js";
import { Button } from "../ui/Button.jsx";

// La pantalla de la tienda, reproducida a partir de lo que su navegador manda (lib/supportScreen.js en el servidor). Se ve igual
// que la ve ella, con lo que dejó escrito y las ventanas abiertas. Solo se mira: las ventanas de la reproducción no ejecutan
// scripts (el marco va con sandbox sin allow-scripts) ni reciben clics.
const MESSAGE = {
  empty: "Todavía no hay pantalla. La tienda tiene que abrir su panel: pídele que lo abra y deje a la vista donde le falla.",
  hidden: "La tienda dejó su pantalla en pausa. Cuando vuelva a abrir su panel se muestra aquí.",
  stopped: "La tienda dejó de mostrar su pantalla.",
};

export function SupportScreenViewer({ vendorId, accessId, onClose, onEnterPanel }) {
  const [phase, setPhase] = useState({ kind: "starting" }); // starting | error | over | ready
  const [info, setInfo] = useState({ state: "empty", updatedAt: null, path: null, private: false });
  const [tick, setTick] = useState(0);
  const boxRef = useRef(null);
  const rootRef = useRef(null);
  const sizeRef = useRef({ width: 0, height: 0 });

  // Ajusta la pantalla de la tienda al espacio disponible.
  const fit = () => {
    const box = boxRef.current;
    const root = rootRef.current;
    const { width, height } = sizeRef.current;
    if (!box || !root || !width || !height) return;
    const scale = Math.min(1, (box.clientWidth - 8) / width, (box.clientHeight - 8) / height);
    root.style.width = `${width}px`;
    root.style.height = `${height}px`;
    root.style.transform = `scale(${scale})`;
    root.style.transformOrigin = "top left";
    box.firstChild.style.width = `${width * scale}px`;
    box.firstChild.style.height = `${height * scale}px`;
  };

  useEffect(() => {
    let dead = false;
    let timer = null;
    let replayer = null;
    let token = null;
    let gen = 0;
    let after = 0;
    const base = `/admin/vendors/${vendorId}/support-access/${accessId}`;

    const destroy = () => {
      replayer?.destroy();
      replayer = null;
      rootRef.current?.replaceChildren();
    };

    // La pantalla se pone en el último instante recibido y se avanza con cada lote nuevo: no se reproduce el pasado a su
    // velocidad ni se reconstruye todo cada vez (el modo "en vivo" del reproductor no aplica los cambios de la página).
    let first = 0;
    let last = 0;
    // Lo escrito en un campo llega como cambio del atributo, que no cambia lo que el campo muestra una vez que tiene texto:
    // se pasa a mano al valor, para que se vea lo que la tienda tiene escrito ahora.
    const syncFields = () => {
      const doc = replayer?.iframe?.contentDocument;
      if (!doc) return;
      doc.querySelectorAll("textarea").forEach((t) => {
        if (t.value !== t.textContent) t.value = t.textContent;
      });
      doc.querySelectorAll("input").forEach((i) => {
        const wanted = i.getAttribute("value");
        if (wanted != null && ["", "text", "search", "email", "tel", "url", "number"].includes(i.type) && i.value !== wanted) i.value = wanted;
      });
    };
    const showEnd = () => {
      replayer.pause(last - first + 1);
      syncFields();
    };

    const build = (events) => {
      destroy();
      first = events[0].timestamp;
      last = events[events.length - 1].timestamp;
      replayer = new Replayer(events, { root: rootRef.current, liveMode: false, mouseTail: false, showWarning: false, triggerFocus: false, skipInactive: false, UNSAFE_replayCanvas: false });
      replayer.on("resize", (d) => {
        sizeRef.current = { width: d.width, height: d.height };
        fit();
      });
      showEnd();
    };

    const poll = async () => {
      try {
        const { data } = await api.get(`${base}/screen`, { params: { gen, after }, headers: { "x-view-token": token } });
        if (dead) return;
        setInfo({ state: data.state, updatedAt: data.updatedAt, path: data.path, private: !!data.private });
        if (data.state === "live") {
          if (data.reset || !replayer) {
            if (data.events.length >= 2) {
              build(data.events);
              gen = data.gen;
              after = data.next;
            }
          } else if (data.events.length) {
            for (const event of data.events) replayer.addEvent(event);
            last = Math.max(last, data.events[data.events.length - 1].timestamp);
            // addEvent suma el evento en el siguiente ciclo: se espera antes de avanzar la pantalla.
            await new Promise((r) => setTimeout(r, 0));
            if (dead) return;
            showEnd();
            after = data.next;
          }
        } else if (replayer) {
          destroy();
          gen = data.gen;
          after = 0;
        }
        setTick((t) => t + 1);
      } catch (err) {
        if (dead) return;
        if (err.response?.data?.details?.support === "over") return setPhase({ kind: "over" });
        if (err.response?.status === 401) return setPhase({ kind: "over" });
      }
      if (!dead) timer = setTimeout(poll, 1000);
    };

    (async () => {
      try {
        token = (await api.post(`${base}/screen/view`)).data.viewToken;
        if (dead) return;
        setPhase({ kind: "ready" });
        void poll();
      } catch (err) {
        if (dead) return;
        if (err.actionCodeCancelled) return onClose();
        setPhase({ kind: "error", message: err.response?.data?.error ?? "No se pudo abrir la pantalla." });
      }
    })();

    const onResize = () => fit();
    window.addEventListener("resize", onResize);
    return () => {
      dead = true;
      clearTimeout(timer);
      window.removeEventListener("resize", onResize);
      destroy();
    };
  }, [vendorId, accessId]);

  const live = info.state === "live";
  const ago = info.updatedAt ? Math.max(0, Math.round((Date.now() - info.updatedAt) / 1000)) : null;
  const fresh = live && ago !== null && ago < 15;
  const status =
    phase.kind === "ready" ? (live ? (fresh ? "En vivo" : `Así la dejó, ${timeSince(new Date(info.updatedAt).toISOString())}`) : "Sin pantalla") : "";
  void tick;

  return (
    <div className="fixed inset-0 z-[90] flex flex-col bg-inverse-surface/95 p-3 sm:p-5" role="dialog" aria-modal="true" aria-label="Pantalla de la tienda">
      <div className="mb-3 flex flex-wrap items-center gap-2.5 text-white">
        <h2 className="min-w-0 flex-1 basis-40 text-[15px] font-bold">Pantalla de la tienda</h2>
        {status && (
          <span className={`flex items-center gap-1.5 rounded-full px-3 py-1 text-[12.5px] font-bold ${fresh ? "bg-verified text-white" : "bg-white/15 text-white"}`}>
            {fresh && <span className="h-2 w-2 animate-pulse rounded-full bg-white" aria-hidden="true" />}
            {status}
          </span>
        )}
        {live && info.path && (
          <Button type="button" size="sm" onClick={() => onEnterPanel(info.path)}>
            <LogIn className="h-4 w-4" aria-hidden="true" /> Entrar a su panel aquí
          </Button>
        )}
        <button type="button" onClick={onClose} aria-label="Cerrar" className="flex h-11 w-11 items-center justify-center rounded-full text-white hover:bg-white/15">
          <X className="h-5 w-5" aria-hidden="true" />
        </button>
      </div>

      {live && info.private && (
        <p role="status" className="mb-3 rounded-xl bg-[#fff1d6] px-3.5 py-2.5 text-[13px] font-semibold text-[#4a3000]">
          Esta es una sección privada de la tienda (cuenta, documentos, equipo o avisos personales). La puedes ver para ayudarle, pero respeta sus datos y no los uses para nada más.
        </p>
      )}
      <div ref={boxRef} className="relative flex min-h-0 flex-1 items-start justify-center overflow-auto rounded-2xl bg-black/40 p-1">
        <div className={`relative overflow-hidden rounded-lg bg-white ${live ? "" : "hidden"}`}>
          <div ref={rootRef} className="pointer-events-none origin-top-left" />
        </div>
        {!live && (
          <p className="m-auto max-w-sm px-4 text-center text-[14px] leading-relaxed text-white">
            {phase.kind === "starting" && "Abriendo..."}
            {phase.kind === "error" && phase.message}
            {phase.kind === "over" && "El permiso de la tienda terminó."}
            {phase.kind === "ready" && (MESSAGE[info.state] ?? MESSAGE.empty)}
          </p>
        )}
      </div>
    </div>
  );
}
