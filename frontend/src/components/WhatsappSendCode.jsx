import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { QRCodeSVG } from "qrcode.react";
import { Copy, Loader2, MessageCircle } from "lucide-react";
import { api } from "../lib/api.js";
import toast from "../lib/toast.jsx";
import { Button } from "./ui/Button.jsx";

// Verificación al revés (Bloque 172): la persona nos envía el código desde su WhatsApp. Un toque abre WhatsApp con el mensaje
// ya escrito; desde una computadora se escanea el QR; si nada de eso sirve, se copia el código. La pantalla pregunta sola
// cada pocos segundos y se pone verde cuando el mensaje llega.

const ASK_EVERY_MS = 3000;

async function copy(text, done) {
  try {
    await navigator.clipboard.writeText(text);
    toast.success(done);
  } catch {
    toast.error("No se pudo copiar. Mantén pulsado el texto para copiarlo.");
  }
}

// `otherPerson`: la verificación es de otra persona (un usuario del equipo): el QR va primero porque la escanea con su teléfono.
export function WhatsappSendCode({ who, step, otherPerson, onVerified, onRetry, retrying, onDiscard, onCancel, cancelLabel }) {
  const [notYet, setNotYet] = useState(false);
  const finished = useRef(false);
  const { data, error, refetch, isFetching } = useQuery({
    queryKey: ["whatsapp-verify-state", step.id],
    queryFn: () => api.get("/whatsapp/verify/state", { params: { ...who, id: step.id } }).then((r) => r.data),
    refetchInterval: (query) => (["VERIFIED", "EXPIRED"].includes(query.state.data?.state) ? false : ASK_EVERY_MS),
    refetchOnWindowFocus: "always",
    retry: 1,
  });
  const state = data?.state ?? "WAITING";

  useEffect(() => {
    if (state !== "VERIFIED" || finished.current) return;
    finished.current = true;
    onVerified();
  }, [state, onVerified]);
  // El código ya no sirve (se borró o la persona cambió el número): se vuelve al principio.
  const gone = error?.response?.status === 404 || state === "PHONE_CHANGED";
  useEffect(() => {
    if (gone) onDiscard();
  }, [gone, onDiscard]);

  async function checkNow() {
    setNotYet(false);
    const result = await refetch();
    if (result.data?.state === "WAITING") setNotYet(true);
  }

  const phone = <span className="whitespace-nowrap font-semibold">{step.phone}</span>;
  const expired = state === "EXPIRED";

  if (expired) {
    return (
      <div className="space-y-3 rounded-xl border border-surface-container-high bg-surface-container-low p-4">
        <p role="alert" className="text-[13.5px] font-semibold text-on-surface">El código venció sin que llegara el mensaje.</p>
        <div className="flex flex-wrap gap-2">
          <Button onClick={onRetry} disabled={retrying}>{retrying ? "Preparando..." : "Pedir otro código"}</Button>
          <Button variant="ghost" onClick={onCancel}>{cancelLabel}</Button>
        </div>
      </div>
    );
  }

  const qr = (
    <div className={`${otherPerson ? "flex" : "hidden sm:flex"} flex-col items-center gap-2`}>
      <span className="rounded-xl border border-surface-container-high bg-white p-3">
        <QRCodeSVG value={step.link} size={168} level="M" title="Código QR para enviar el mensaje por WhatsApp" />
      </span>
      <p className="text-center text-[12.5px] text-on-surface-variant">
        {otherPerson ? `${otherPerson} lo escanea con la cámara de su teléfono y toca Enviar.` : "¿Estás en una computadora? Escanéalo con tu teléfono y toca Enviar."}
      </p>
    </div>
  );

  return (
    <div className="space-y-3 rounded-xl border border-surface-container-high bg-surface-container-low p-4">
      <p className="text-[13.5px] text-on-surface">
        {otherPerson ? <>{otherPerson} tiene que enviarnos este mensaje desde su WhatsApp {phone}.</> : <>Envíanos este mensaje desde tu WhatsApp {phone}. Ya va escrito: solo toca Enviar.</>}
      </p>

      {otherPerson && qr}

      <a
        href={step.link}
        target="_blank"
        rel="noopener noreferrer"
        className={`flex min-h-12 w-full items-center justify-center gap-2 rounded-full px-4 text-[14px] font-bold ${otherPerson ? "border border-outline-variant text-on-surface" : "bg-secondary-container text-on-secondary-container"}`}
      >
        <MessageCircle className="h-4 w-4" aria-hidden="true" />
        {otherPerson ? "Abrir WhatsApp en este teléfono" : "Abrir WhatsApp"}
      </a>
      {otherPerson && (
        <button type="button" onClick={() => copy(step.link, "Enlace copiado. Envíaselo para que lo abra en su teléfono.")} className="flex min-h-11 w-full items-center justify-center gap-1.5 text-[13px] font-bold text-tertiary-accent underline">
          <Copy className="h-3.5 w-3.5" aria-hidden="true" /> Copiar enlace para enviárselo
        </button>
      )}

      {!otherPerson && qr}

      <div className="flex items-center justify-between gap-3 rounded-lg bg-surface-container-lowest px-3 py-2">
        <p className="min-w-0 text-[12px] leading-5 text-on-surface-variant">
          Si no se abre, envía <span className="whitespace-nowrap font-mono text-[13px] font-bold text-on-surface">{step.code}</span> al{" "}
          <span className="whitespace-nowrap font-semibold text-on-surface">{step.platformPhone}</span>
        </p>
        <button type="button" onClick={() => copy(step.code, "Código copiado.")} className="flex min-h-11 flex-shrink-0 items-center gap-1 text-[12.5px] font-bold text-tertiary-accent">
          <Copy className="h-3.5 w-3.5" aria-hidden="true" /> Copiar
        </button>
      </div>

      {state === "WRONG_NUMBER" ? (
        <p role="alert" className="rounded-lg bg-error/[0.08] px-3 py-2 text-[13px] font-semibold text-error">
          {data.from ? `El mensaje llegó desde otro número, terminado en ${data.from}.` : "No pudimos comprobar desde qué número llegó el mensaje."} Envíalo desde el {step.phone} o corrige el número.
        </p>
      ) : (
        <p role="status" className="flex items-center gap-2 text-[13px] text-on-surface-variant">
          <Loader2 className="h-4 w-4 flex-shrink-0 animate-spin motion-reduce:animate-none" aria-hidden="true" />
          {notYet ? "Todavía no llegó. Revisa que lo enviaste y espera unos segundos." : "Esperando el mensaje..."}
        </p>
      )}

      <div className="flex flex-wrap gap-2">
        <Button onClick={checkNow} disabled={isFetching && notYet}>Ya lo envié</Button>
        <Button variant="ghost" onClick={onCancel}>{cancelLabel}</Button>
      </div>
    </div>
  );
}
