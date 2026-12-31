import { useEffect, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import toast from "../../../lib/toast.jsx";
import { isSupportMode } from "../../../lib/supportSession.js";

// Qué ventana necesita el dueño de una tienda que todavía no está activa y si está abierta:
//  "setup"  → terminar la configuración, elegir plan y pagar (tienda nueva).
//  "fixes"  → corregir lo que el equipo devolvió.
//  "review" → felicitación tras pagar, mientras el equipo revisa.
// Se abre sola al entrar. Cerrada, no vuelve a salir en esa visita (la felicitación, nunca más para ese envío); el aviso del panel
// la abre otra vez. En las pantallas de pago, mensajes y suscripción no sale: ahí la persona ya está haciendo lo que se le pide.
const QUIET_PATHS = ["/vendedor/activar", "/vendedor/pago-manual", "/vendedor/mensajes", "/vendedor/verificacion"];

function read(storage, key) {
  try {
    return window[storage].getItem(key) === "1";
  } catch {
    return false;
  }
}
function write(storage, key) {
  try {
    window[storage].setItem(key, "1");
  } catch {
    /* sin almacenamiento: vuelve a salir al recargar */
  }
}

export function setupModeOf(vendor) {
  const status = vendor?.activationStatus;
  if (status === "NEEDS_FIXES") return "fixes";
  // Una tienda que ya estuvo activa y volvió a pagar no repite la configuración ni la felicitación.
  if (!vendor || vendor.activatedAt || vendor.planExpiredAt) return null;
  return status === "AWAITING_PAYMENT" ? "setup" : status === "IN_REVIEW" ? "review" : null;
}

export function useNewStoreSetup(vendor, enabled) {
  const { pathname, search } = useLocation();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  // Plan que la persona ya eligió en /planes; se lee una vez porque la dirección cambia al moverse por el panel.
  const [initialPlanType] = useState(() => new URLSearchParams(search).get("plan") || undefined);
  const mode = enabled && !isSupportMode ? setupModeOf(vendor) : null;
  const storage = mode === "review" ? "localStorage" : "sessionStorage";
  const key = mode ? `store-setup:${vendor.id}:${mode}:${vendor.activationReviewAt ?? ""}` : null;
  const [closedKey, setClosedKey] = useState(null);
  const [forced, setForced] = useState(false);

  // Los correos y /vendedor/activar traen a /vendedor?configurar=1: se abre aunque ya se hubiera cerrado en esta visita.
  const asked = new URLSearchParams(search).get("configurar") === "1";
  useEffect(() => {
    if (!asked || !vendor) return;
    setForced(true);
    navigate(pathname, { replace: true });
  }, [asked, !!vendor]); // eslint-disable-line react-hooks/exhaustive-deps

  // Aprobada con el panel abierto: se avisa en el momento (el correo y el WhatsApp salen del servidor).
  const status = vendor?.activationStatus;
  const previous = useRef(status);
  useEffect(() => {
    if (enabled && previous.current === "IN_REVIEW" && status === "ACTIVE") {
      toast.success("¡Tu cuenta está activa!", "Ya puedes publicar tus productos y empezar a vender.");
      queryClient.invalidateQueries({ queryKey: ["my-subscription"] });
    }
    previous.current = status;
  }, [status, enabled, queryClient]);

  const quiet = mode === "review" ? pathname === "/vendedor/mensajes" : QUIET_PATHS.includes(pathname.replace(/\/$/, ""));
  const closed = !!key && !forced && (closedKey === key || read(storage, key));
  return {
    mode,
    initialPlanType,
    open: !!mode && !quiet && !closed,
    show() {
      setForced(true);
      if (quiet) navigate("/vendedor");
    },
    close() {
      setForced(false);
      setClosedKey(key);
      write(storage, key);
    },
  };
}
