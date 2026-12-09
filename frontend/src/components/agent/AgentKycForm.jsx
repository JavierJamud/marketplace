import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { BookUser, Check, Contact, IdCard } from "lucide-react";
import toast from "../../lib/toast.jsx";
import { api } from "../../lib/api.js";
import { useUnsavedGuard } from "../../lib/unsavedGuard.jsx";
import { Input } from "../ui/Input.jsx";
import { Button } from "../ui/Button.jsx";
import { CameraCapture } from "../CameraCapture.jsx";

// Verificación de identidad del agente de ventas: documento, selfie y video corto (si el navegador lo graba). Mismas fotos y
// cámara que la verificación de las tiendas, pero se envía a /sales-agents/me/kyc. Cada tienda a la que el agente pida
// trabajar ve estos documentos para decidir; son privados.
const DOC_TYPES = [
  { value: "NATIONAL_ID", label: "Carné de identidad", short: "carné de identidad", hint: "Tiene frente y reverso", Icon: IdCard, numberLabel: "Número del carné de identidad", numberPlaceholder: "Ej.: 85010112345" },
  { value: "PASSPORT", label: "Pasaporte", short: "pasaporte", hint: "Solo la página con tu foto", Icon: BookUser, numberLabel: "Número de pasaporte", numberPlaceholder: "Ej.: K1234567" },
  { value: "INTERNATIONAL_ID", label: "Carné de extranjería", short: "carné de extranjería", hint: "Tiene frente y reverso", Icon: Contact, numberLabel: "Número del carné de extranjería", numberPlaceholder: "Ej.: E12345678" },
];

function Step({ n, title, done, note, children }) {
  return (
    <section className="mb-5 border-t border-surface-container-high pt-4 first-of-type:border-t-0 first-of-type:pt-0" aria-labelledby={`agent-kyc-${n}`}>
      <h3 id={`agent-kyc-${n}`} className="mb-1 flex items-center gap-2.5 text-[14px] font-bold text-on-surface">
        <span className={`flex h-7 w-7 flex-shrink-0 items-center justify-center rounded-full text-[12.5px] font-extrabold ${done ? "bg-verified text-white" : "bg-secondary-container text-on-secondary-container"}`}>
          {done ? <Check className="h-4 w-4" strokeWidth={3} aria-label="Hecho" /> : n}
        </span>
        {title}
      </h3>
      {note && <p className="mb-3 ml-[38px] text-[12px] text-on-surface-variant">{note}</p>}
      <div className={note ? "" : "mt-3"}>{children}</div>
    </section>
  );
}

export function AgentKycForm({ onSubmitted }) {
  const [idDocumentType, setIdDocumentType] = useState("");
  const [idNumber, setIdNumber] = useState("");
  const [selfieBlob, setSelfieBlob] = useState(null);
  const [idBlob, setIdBlob] = useState(null);
  const [idBackBlob, setIdBackBlob] = useState(null);
  const [selfieVideoBlob, setSelfieVideoBlob] = useState(null);
  const [acceptTerms, setAcceptTerms] = useState(false);

  useUnsavedGuard(!!(idNumber || selfieBlob || idBlob || idDocumentType), undefined);

  const needsBack = idDocumentType !== "PASSPORT";
  const docType = DOC_TYPES.find((d) => d.value === idDocumentType) ?? null;
  const idDataDone = idNumber.trim().length >= 4;

  const submit = useMutation({
    mutationFn: async () => {
      const form = new FormData();
      form.append("idDocumentType", idDocumentType);
      form.append("idNumber", idNumber.trim());
      form.append("acceptTerms", "true");
      form.append("selfie", selfieBlob, "selfie.jpg");
      form.append("idDocument", idBlob, "documento.jpg");
      if (idBackBlob && needsBack) form.append("idDocumentBack", idBackBlob, "documento-reverso.jpg");
      if (selfieVideoBlob) form.append("selfieVideo", selfieVideoBlob, "selfie-video.webm");
      return (await api.post("/sales-agents/me/kyc", form, { headers: { "Content-Type": "multipart/form-data" } })).data;
    },
    onSuccess: () => {
      setSelfieBlob(null);
      setIdBlob(null);
      setIdBackBlob(null);
      setSelfieVideoBlob(null);
      toast.success("Verificación enviada.");
      onSubmitted?.();
    },
    onError: (err) => toast.error(err.response?.data?.error ?? "No se pudo enviar tu verificación."),
  });

  const missing = [
    !idDocumentType && "tipo de documento",
    idDocumentType && !idDataDone && `${docType.numberLabel.toLowerCase()} (4 caracteres o más)`,
    !selfieBlob && "foto de tu cara",
    !idBlob && (needsBack ? "foto del frente del documento" : "foto del documento"),
    needsBack && idDocumentType && !idBackBlob && "foto del reverso del documento",
    !acceptTerms && "aceptar las reglas del programa",
  ].filter(Boolean);

  return (
    <div>
      <p className="mb-4 text-[12.5px] text-outline">Privados y cifrados. Cada paso se abre al completar el anterior.</p>

      <Step n={1} title="¿Qué documento vas a presentar?" done={!!idDocumentType}>
        <div role="radiogroup" aria-label="Tipo de documento" className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
          {DOC_TYPES.map((d) => (
            <button
              key={d.value}
              type="button"
              role="radio"
              aria-checked={idDocumentType === d.value}
              onClick={() => setIdDocumentType(d.value)}
              className={`flex min-h-14 items-center gap-3 rounded-xl border p-3.5 text-left transition-colors ${idDocumentType === d.value ? "border-tertiary-accent bg-tertiary-accent/[0.07]" : "border-outline-variant hover:border-tertiary-accent/60"}`}
            >
              <d.Icon className="h-5 w-5 flex-shrink-0 text-tertiary-accent" aria-hidden="true" />
              <span>
                <span className="block text-[13.5px] font-bold text-on-surface">{d.label}</span>
                <span className="block text-[11.5px] text-on-surface-variant">{d.hint}</span>
              </span>
            </button>
          ))}
        </div>
      </Step>

      {docType && (
        <Step n={2} title={`Número de tu ${docType.short}`} done={idDataDone}>
          <Input label={docType.numberLabel} required value={idNumber} onChange={(e) => setIdNumber(e.target.value)} placeholder={docType.numberPlaceholder} />
        </Step>
      )}

      {docType && idDataDone && (
        <Step n={3} title="Fotos" done={!!selfieBlob && !!idBlob && (!needsBack || !!idBackBlob)} note="Captura en vivo con la cámara: no se aceptan fotos de la galería.">
          <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 [&>*]:min-w-0">
            <div>
              <p className="mb-1.5 text-[11.5px] text-outline">Tu cara: tiene que coincidir con la foto de tu {docType.short}.</p>
              <CameraCapture shape="oval" label="Tu foto" instructions="Centra tu cara dentro del óvalo" facingMode="user" onCaptured={setSelfieBlob} onVideoCaptured={setSelfieVideoBlob} />
            </div>
            <div>
              <p className="mb-1.5 text-[11.5px] text-outline">{needsBack ? `Frente de tu ${docType.short}` : `La página con tu foto del ${docType.short}`}, bien enfocado y legible.</p>
              <CameraCapture shape="rect" label={needsBack ? `${docType.label} (frente)` : docType.label} instructions="Alinea el documento dentro del marco" facingMode="environment" onCaptured={setIdBlob} />
            </div>
            {needsBack && (
              <div>
                <p className="mb-1.5 text-[11.5px] text-outline">Reverso de tu {docType.short} (la otra cara), también legible.</p>
                <CameraCapture shape="rect" label={`${docType.label} (reverso)`} instructions="Da vuelta el documento y alinéalo en el marco" facingMode="environment" onCaptured={setIdBackBlob} />
              </div>
            )}
          </div>
        </Step>
      )}

      <label className="mt-2 flex min-h-11 items-start gap-3 text-[13px] text-on-surface">
        <input type="checkbox" className="mt-0.5 h-5 w-5 flex-shrink-0" checked={acceptTerms} onChange={(e) => setAcceptTerms(e.target.checked)} />
        <span>
          Acepto las reglas del programa de agentes: comisiones que define cada tienda, retiros los sábados, y que las tiendas a las que pida trabajar vean mis datos y mi verificación.
        </span>
      </label>

      <Button className="mt-4" onClick={() => submit.mutate()} disabled={submit.isPending || missing.length > 0}>
        {submit.isPending ? "Enviando..." : "Enviar mi verificación"}
      </Button>
      {!submit.isPending && missing.length > 0 && (
        <p className="mt-2 text-[12.5px] leading-[18px] text-on-surface-variant" role="status">
          Para enviar falta: <span className="font-semibold text-on-surface">{missing.join(", ")}</span>.
        </p>
      )}
    </div>
  );
}
