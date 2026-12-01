import { useEffect, useRef, useState } from "react";
import { useLocation } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { Eye, EyeOff } from "lucide-react";
import { api } from "../../lib/api.js";
import { supportCanOpen } from "../../lib/supportSession.js";
import { useMySupportAccess } from "./SupportAccess.jsx";

// Mientras la tienda tiene un permiso de soporte vigente, su navegador manda los cambios de su pantalla (grabación de la
// página con rrweb, no es video) para que soporte la vea en vivo o la encuentre como la dejó. Lo que ve soporte es lo mismo
// que puede abrir en modo soporte: las pantallas privadas no se mandan y las tarjetas marcadas con data-support-private
// (contraseña, documentos, buscador, asistente) salen en gris. La tienda puede dejar de mostrarla cuando quiera.
const PRIVATE = "[data-support-private]";
const OFF_KEY = (id) => `zeudin_support_screen_off_${id}`;
const STREAM_ID = (typeof crypto !== "undefined" && crypto.randomUUID ? crypto.randomUUID() : `s-${Date.now()}-${Math.random().toString(36).slice(2)}`).replace(/-/g, "");

// Pantallas que no se muestran aunque esté permitido: las mismas que soporte no abre más la seguridad y el equipo.
export function screenHidden(pathname, search) {
  const path = (pathname || "/").replace(/\/+$/, "").toLowerCase() || "/";
  if (!supportCanOpen(path)) return true;
  if (path === "/vendedor/configuracion") {
    const tab = new URLSearchParams(search).get("tab");
    if (tab === "seguridad" || tab === "equipo") return true;
  }
  return false;
}

async function gzip(text) {
  if (typeof CompressionStream === "undefined") return new Blob([text]);
  return new Response(new Blob([text]).stream().pipeThrough(new CompressionStream("gzip"))).blob();
}

function readOff(id) {
  try {
    return localStorage.getItem(OFF_KEY(id)) === "1";
  } catch {
    return false;
  }
}

export function SupportScreenShare() {
  const { data } = useMySupportAccess();
  const access = data?.open?.status === "ACTIVE" ? data.open : null;
  const { pathname, search } = useLocation();
  const queryClient = useQueryClient();
  const [off, setOff] = useState(false);
  const [watching, setWatching] = useState(false);
  const hidden = screenHidden(pathname, search);
  const where = `${pathname}${search}`.slice(0, 200);
  const whereRef = useRef(where);
  whereRef.current = where;
  const accessId = access?.id ?? null;

  useEffect(() => {
    setOff(accessId ? readOff(accessId) : false);
  }, [accessId]);

  const post = async (id, payload) => {
    const body = await gzip(JSON.stringify(payload));
    return (await api.post(`/vendors/me/support-access/${id}/screen`, body, { headers: { "Content-Type": "application/octet-stream" } })).data;
  };

  // Pantalla privada: se avisa una vez y no se manda nada hasta volver a una permitida.
  useEffect(() => {
    if (!accessId || off || !hidden) return;
    post(accessId, { stream: STREAM_ID, hidden: true, path: where.split("?")[0] }).catch(() => {});
  }, [accessId, off, hidden, where]);

  useEffect(() => {
    if (!accessId || off || hidden) return undefined;
    let dead = false;
    let stopRecording = null;
    let record = null;
    let buffer = [];
    let reset = false;
    let busy = false;
    let lastSent = 0;
    let isWatching = false;
    const id = accessId;

    const flush = async (force = false) => {
      if (busy || dead || !record) return;
      // Con el aviso "¿sigues ahí?" encima, la pantalla no dice nada de la tienda: no se manda.
      if (document.querySelector("[data-idle-warning]")) return;
      if (document.visibilityState === "hidden" && !force) return;
      const wait = isWatching ? 1000 : buffer.length ? 3000 : 6000;
      if (!force && Date.now() - lastSent < wait) return;
      const batch = buffer;
      const batchReset = reset;
      buffer = [];
      reset = false;
      busy = true;
      lastSent = Date.now();
      try {
        const out = await post(id, { stream: STREAM_ID, reset: batchReset || undefined, path: whereRef.current.split("?")[0], events: batch });
        isWatching = !!out.watching;
        setWatching(isWatching);
        if (out.needSnapshot) record.takeFullSnapshot(true);
      } catch (err) {
        const status = err?.response?.status;
        if (status === 409 || status === 401) {
          dead = true;
          queryClient.invalidateQueries({ queryKey: ["my-support-access"] });
        } else if (!reset) {
          // Sin conexión o fallo del servidor: se conserva para el próximo intento, salvo que ya haya una copia nueva.
          buffer = [...batch, ...buffer];
          reset = batchReset;
          if (buffer.length > 6000) record.takeFullSnapshot(true);
        }
      } finally {
        busy = false;
      }
    };

    const onVisibility = () => {
      if (document.visibilityState === "hidden") void flush(true);
      else if (record) record.takeFullSnapshot(true); // esta pestaña vuelve a ser la que se muestra
    };

    (async () => {
      const mod = await import("@rrweb/record");
      if (dead) return;
      record = mod.record;
      stopRecording = record({
        emit(event) {
          // Cada copia completa empieza con el evento de medidas (type 4): lo anterior ya no sirve.
          if (event.type === 4) {
            buffer = [event];
            reset = true;
          } else {
            buffer.push(event);
          }
        },
        blockSelector: PRIVATE,
        maskInputOptions: { password: true },
        sampling: { mousemove: 120, scroll: 150, input: "last" },
        checkoutEveryNms: 5 * 60 * 1000,
        recordCanvas: false,
        inlineStylesheet: true,
      });
      document.addEventListener("visibilitychange", onVisibility);
      void flush(true);
    })().catch(() => {});

    const timer = setInterval(() => void flush(), 700);
    return () => {
      dead = true;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisibility);
      stopRecording?.();
    };
  }, [accessId, off, hidden, queryClient]);

  if (!accessId) return null;

  function toggle() {
    const next = !off;
    setOff(next);
    try {
      localStorage.setItem(OFF_KEY(accessId), next ? "1" : "0");
    } catch {
      /* sin almacenamiento: vale mientras la página siga abierta */
    }
    if (next) post(accessId, { stream: STREAM_ID, stop: true }).catch(() => {});
    setWatching(false);
  }

  const label = off ? "Soporte no ve tu pantalla. Toca para volver a mostrarla." : watching ? "Soporte está viendo tu pantalla. Toca para dejar de mostrarla." : "Soporte puede ver tu pantalla. Toca para dejar de mostrarla.";
  return (
    <button
      type="button"
      onClick={toggle}
      title={label}
      aria-label={label}
      aria-pressed={!off}
      className="relative flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-full text-on-surface-variant hover:bg-surface-container-high"
    >
      {off ? <EyeOff className="h-[18px] w-[18px]" aria-hidden="true" /> : <Eye className="h-[18px] w-[18px] text-tertiary-accent" aria-hidden="true" />}
      {!off && <span aria-hidden="true" className={`absolute right-1 top-1 h-2.5 w-2.5 rounded-full border-2 border-surface-container-lowest ${watching ? "bg-error" : "bg-verified"}`} />}
    </button>
  );
}
