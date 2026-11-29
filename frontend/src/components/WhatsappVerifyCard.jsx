import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, MessageCircle } from "lucide-react";
import { api, getErrorMessage } from "../lib/api.js";
import toast from "../lib/toast.jsx";
import { Button } from "./ui/Button.jsx";
import { WhatsappSendCode } from "./WhatsappSendCode.jsx";
import ToggleSwitch from "./admin/ToggleSwitch.jsx";

// Confirmar que un número tiene WhatsApp antes de mandarle avisos. Sirve para la cuenta (target "user", su teléfono) y
// para la tienda (target "vendor", el WhatsApp de la tienda). El número que se confirma es el guardado en el servidor:
// si la persona lo está cambiando en el formulario, primero tiene que guardarlo.
//
// target "staff": el de un usuario del equipo, para los avisos de mesas. Desde su perfil, o el dueño con `staffId` y
// `otherPerson` (su nombre): esa persona nos envía el mensaje desde su teléfono (con el QR o el enlace).
// variant "card": tarjeta del perfil con interruptor. variant "step": paso del registro, ya dijo que sí, solo falta el mensaje.

const COPY = {
  user: {
    title: "Avisos por WhatsApp",
    about: "Te escribimos cuando tu pedido cambia de estado: confirmado, en camino, entregado o cancelado.",
  },
  vendor: {
    title: "Avisos de la tienda por WhatsApp",
    about: "Pedidos nuevos y pendientes, stock bajo, reseñas, mensajes, tu resumen semanal y avisos de tu cuenta llegan también al WhatsApp de la tienda.",
  },
  staff: {
    title: "Avisos de mesas por WhatsApp",
    about: "Cuando se abre una cuenta desde el QR de una mesa, cuando se le suma algo y cuando lleva rato sin cobrarse, llega un mensaje con el detalle.",
  },
};

export const whatsappStatusKey = (target, staffId) => (staffId ? ["whatsapp-status", target, staffId] : ["whatsapp-status", target]);

// El código pedido se guarda mientras vive: en el celular, ir a WhatsApp puede recargar esta página y al volver tiene que
// seguir esperando el mismo.
function loadPending(key) {
  try {
    const saved = JSON.parse(sessionStorage.getItem(key) || "null");
    return saved && saved.expiresAt > Date.now() ? saved : null;
  } catch {
    return null;
  }
}
function savePending(key, value) {
  try {
    if (value) sessionStorage.setItem(key, JSON.stringify(value));
    else sessionStorage.removeItem(key);
  } catch {
    /* sin almacenamiento: solo se pierde si la página se recarga */
  }
}

// `title` y `about` cambian el texto de arriba (el admin usa target "user" con su propio texto).
export function WhatsappVerifyCard({ target, variant = "card", phoneDirty = false, onVerified, onSkip, title, about, showPromos = false, staffId, otherPerson, noPhoneText }) {
  const queryClient = useQueryClient();
  const copy = { ...COPY[target], ...(title ? { title } : {}), ...(about ? { about } : {}) };
  const pendingKey = `wa-verify:${target}:${staffId ?? "yo"}`;
  const [step, setStepState] = useState(() => loadPending(pendingKey)); // null | datos del código pedido
  const setStep = (value) => {
    setStepState(value);
    savePending(pendingKey, value);
  };
  const [error, setError] = useState("");
  const autoStarted = useRef(false);

  const who = staffId ? { target, staffId } : { target };
  const { data: status, isLoading, isError, refetch } = useQuery({
    queryKey: whatsappStatusKey(target, staffId),
    queryFn: () => api.get("/whatsapp/status", { params: who }).then((r) => r.data),
  });

  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: whatsappStatusKey(target, staffId) });
    if (target === "staff") {
      queryClient.invalidateQueries({ queryKey: ["my-staff"] });
      queryClient.invalidateQueries({ queryKey: ["table-notices"] });
    }
  };

  const send = useMutation({
    mutationFn: () => api.post("/whatsapp/verify/start", who).then((r) => r.data),
    onMutate: () => setError(""),
    onSuccess: (data) => setStep({ ...data, expiresAt: Date.now() + data.expiresInSec * 1000 }),
    onError: async (err) => setError(await getErrorMessage(err, "No pudimos preparar la verificación. Prueba de nuevo.")),
  });

  const done = () => {
    setStep(null);
    refresh();
    toast.success("WhatsApp verificado", "Desde ahora los avisos pueden llegar a ese número.");
    onVerified?.();
  };

  // Tiendas y personal que ya verificaron este número y solo apagaron los avisos: se encienden sin repetirlo.
  const enable = useMutation({
    mutationFn: () => api.post(`/whatsapp/${target}/enable`, staffId ? { staffId } : {}).then((r) => r.data),
    onSuccess: () => {
      refresh();
      toast.success("Avisos por WhatsApp encendidos");
    },
    onError: async (err) => toast.error(await getErrorMessage(err, "No se pudo encender.")),
  });

  const disable = useMutation({
    mutationFn: () => api.post("/whatsapp/disable", who).then((r) => r.data),
    onSuccess: () => {
      refresh();
      toast.success("Avisos por WhatsApp desactivados");
    },
    onError: async (err) => toast.error(await getErrorMessage(err, "No se pudo desactivar.")),
  });

  // Ofertas y recordatorios de tiendas (solo personas, Bloque 157): aparte de los avisos de sus pedidos y apagados al empezar.
  const promos = useMutation({
    mutationFn: (on) => api.post("/whatsapp/promos", { on }).then((r) => r.data),
    onSuccess: (data) => {
      refresh();
      toast.success(data.promos ? "Ofertas por WhatsApp encendidas" : "Ofertas por WhatsApp apagadas");
    },
    onError: async (err) => toast.error(await getErrorMessage(err, "No se pudo cambiar.")),
  });

  // Tienda y personal: confirmar el número y tener los avisos encendidos son dos cosas; en la cuenta de una persona, una.
  const hasSwitch = target !== "user";
  const active = hasSwitch ? Boolean(status?.noticesOn) : Boolean(status?.verified && !status?.optedOut);
  const heading = (
    <div className="mb-1 flex flex-wrap items-center gap-2 text-[17px] font-bold leading-snug text-on-surface">
      <MessageCircle className="h-5 w-5 text-tertiary-accent" aria-hidden="true" />
      {copy.title}
      {variant === "card" && status && (
        <span className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold ${active ? "bg-verified/15 text-verified-dark" : "bg-surface-container text-on-surface-variant"}`}>
          {active ? "Activos" : "Apagados"}
        </span>
      )}
    </div>
  );

  let body;
  if (isLoading) {
    body = <p className="text-[13px] text-on-surface-variant">Cargando...</p>;
  } else if (isError) {
    body = (
      <div className="flex flex-wrap items-center gap-3 text-[13px] text-on-surface-variant">
        No se pudo cargar el estado.
        <Button size="sm" variant="outline" onClick={() => refetch()}>Reintentar</Button>
      </div>
    );
  } else if (step && !phoneDirty && step.phone === status.phone) {
    body = (
      <WhatsappSendCode
        who={who}
        step={step}
        otherPerson={otherPerson}
        onVerified={done}
        onRetry={() => send.mutate()}
        retrying={send.isPending}
        onDiscard={() => setStep(null)}
        onCancel={() => {
          setStep(null);
          setError("");
          if (variant === "step") onSkip?.();
        }}
        cancelLabel={variant === "step" ? "Ahora no" : "Cancelar"}
      />
    );
  } else if (phoneDirty && status.hasPhone) {
    body = (
      <p className="text-[13px] text-on-surface-variant">
        Guarda los cambios del número y después verifícalo aquí.
        {active && <> Hasta entonces los avisos siguen llegando al <span className="whitespace-nowrap font-semibold">{status.phone}</span>.</>}
      </p>
    );
  } else if (active) {
    body = (
      <p className="flex items-start gap-2 text-[13.5px] text-on-surface">
        <CheckCircle2 className="mt-0.5 h-4 w-4 flex-shrink-0 text-verified-dark" aria-hidden="true" />
        <span>
          Verificado en el <span className="whitespace-nowrap font-semibold">{status.phone}</span>.{" "}
          {otherPerson ? `Para que ${otherPerson} deje de recibirlos, apaga el interruptor.` : "Para dejar de recibirlos apaga el interruptor o responde BAJA a cualquier aviso."}
        </span>
      </p>
    );
  } else if (hasSwitch && variant === "card" && status.verified && !status.optedOut) {
    body = (
      <p className="text-[13.5px] text-on-surface">
        Enciende el interruptor y vuelven a llegar al <span className="whitespace-nowrap font-semibold">{status.phone}</span>.
      </p>
    );
  } else if (!status.available) {
    body = <p className="text-[13px] text-on-surface-variant">Ahora mismo no se pueden verificar números de WhatsApp. Prueba más tarde.</p>;
  } else if (!status.hasPhone) {
    body = <p className="text-[13px] text-on-surface-variant">{noPhoneText ?? "Guarda primero un número de teléfono para poder activarlos."}</p>;
  } else {
    body = (
      <div className="space-y-3">
        <p className="text-[13.5px] text-on-surface">
          {status.optedOut && (otherPerson ? "Desde ese número se respondió BAJA. " : "Respondiste BAJA desde ese número. ")}
          {otherPerson
            ? <>¿El <span className="whitespace-nowrap font-semibold">{status.phone}</span> es el WhatsApp de {otherPerson}? Para verificarlo, {otherPerson} nos envía un mensaje desde su teléfono.</>
            : <>¿El <span className="whitespace-nowrap font-semibold">{status.phone}</span> tiene WhatsApp? {variant === "card" ? "Activa el interruptor" : "Toca Verificar por WhatsApp"} y envíanos desde ahí el mensaje que te preparamos.</>}
        </p>
        {error && <p role="alert" className="text-[13px] font-semibold text-error">{error}</p>}
        {variant === "step" && (
          <div className="flex flex-wrap gap-2">
            <Button onClick={() => send.mutate()} disabled={send.isPending}>{send.isPending ? "Preparando..." : "Verificar por WhatsApp"}</Button>
            <Button variant="ghost" onClick={() => onSkip?.()}>Ahora no</Button>
          </div>
        )}
        {variant === "card" && send.isPending && <p className="text-[13px] text-on-surface-variant">Preparando el mensaje...</p>}
      </div>
    );
  }

  // En el paso del registro y al crear un usuario el mensaje se prepara solo, sin un toque de más.
  const canAutoStart = variant === "step" && Boolean(status?.hasPhone && status.available && !active) && !step && !phoneDirty;
  useEffect(() => {
    if (!canAutoStart || autoStarted.current) return;
    autoStarted.current = true;
    send.mutate();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canAutoStart]);

  // En el paso del registro, si la verificación no está disponible no hay nada que hacer aquí: se sigue.
  // Quien ya verificó este número los vuelve a encender sin repetirlo; si no, tiene que poder verificarse.
  const resumable = hasSwitch && Boolean(status?.verified) && !status?.optedOut;
  const canToggle = status && !step && !phoneDirty && status.hasPhone && (active || status.available || resumable);

  return (
    <section className={variant === "card" ? "rounded-2xl border border-surface-container-high bg-surface-container-lowest p-[22px]" : ""} aria-label={copy.title}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          {heading}
          <p className="mb-3 text-[12.5px] leading-5 text-on-surface-variant">{copy.about}</p>
        </div>
        {variant === "card" && canToggle && (
          <ToggleSwitch
            isActive={active}
            disabled={send.isPending || disable.isPending || enable.isPending}
            label={active ? "Apagar avisos por WhatsApp" : "Activar avisos por WhatsApp"}
            onToggle={() => (active ? disable.mutate() : resumable ? enable.mutate() : send.mutate())}
          />
        )}
      </div>
      {body}
      {showPromos && !hasSwitch && variant === "card" && active && !phoneDirty && !step && (
        <div className="mt-4 flex items-start justify-between gap-3 border-t border-surface-container-high pt-4">
          <div className="min-w-0">
            <p className="text-[14px] font-semibold text-on-surface">Ofertas y carrito por WhatsApp</p>
            <p className="text-[12.5px] leading-5 text-on-surface-variant">
              Ofertas y puntos de tiendas que visitaste, o el aviso de un carrito sin terminar. Como mucho un mensaje por semana.
            </p>
          </div>
          <ToggleSwitch
            isActive={Boolean(status?.promos)}
            disabled={promos.isPending}
            label={status?.promos ? "Apagar ofertas por WhatsApp" : "Recibir ofertas por WhatsApp"}
            onToggle={() => promos.mutate(!status?.promos)}
          />
        </div>
      )}
      {variant === "step" && status && !step && (active || !status.available || !status.hasPhone) && (
        <div className="mt-3"><Button onClick={() => onSkip?.()}>Seguir</Button></div>
      )}
    </section>
  );
}
