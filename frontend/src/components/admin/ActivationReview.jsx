import { useState } from "react";
import { ChevronDown, FileText, User } from "lucide-react";
import { PrivateDocument } from "../PrivateDocument.jsx";
import { ConfirmModal } from "../ConfirmModal.jsx";
import ToggleSwitch from "./ToggleSwitch.jsx";
import { SETUP_SECTION_LABEL } from "../../lib/setupSteps.js";

const DOC_LABEL = { NATIONAL_ID: "Carné de identidad", PASSPORT: "Pasaporte", INTERNATIONAL_ID: "Carné de extranjería" };

function Row({ label, children }) {
  return (
    <div className="grid grid-cols-[116px_1fr] gap-2 py-1.5 text-[12.5px]">
      <dt className="text-on-surface-variant">{label}</dt>
      <dd className="min-w-0 break-words font-semibold text-on-surface">{children || "Sin dato"}</dd>
    </div>
  );
}

// Lo que configuró una tienda nueva, plegado debajo de su pago: el equipo aprueba el pago y los datos en la misma tarjeta.
export function ActivationReview({ vendorId, vendor, review }) {
  const [open, setOpen] = useState(false);
  const id = review.identity;
  return (
    <div className="mb-3.5 rounded-md border border-surface-container-high">
      <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} className="flex min-h-11 w-full items-center justify-between gap-2 px-3.5 text-left text-[13px] font-bold text-on-surface">
        Datos y documentos de la tienda
        <ChevronDown className={`h-4 w-4 flex-shrink-0 text-outline transition-transform ${open ? "rotate-180" : ""}`} aria-hidden="true" />
      </button>
      {open && (
        <div className="border-t border-surface-container-high px-3.5 pb-3.5 pt-2">
          <dl className="divide-y divide-surface-container-high/70">
            <Row label="Usuario">{review.username}</Row>
            <Row label="Tipo de negocio">{review.category}</Row>
            <Row label="Descripción">{review.description}</Row>
            <Row label="Vende en">{review.operatesIn.join(", ")}</Row>
            <Row label="Responsable">{review.ownerName}</Row>
            <Row label="Cuenta">{[review.account.name, review.account.email, review.account.phone].filter(Boolean).join(" · ")}</Row>
            <Row label="Dirección legal">{review.companyAddress}</Row>
            <Row label="Registro legal">{review.legalPlace}</Row>
            {review.companyTaxId && <Row label="ID fiscal">{review.companyTaxId}</Row>}
            <Row label="Documento">{id ? `${DOC_LABEL[id.type] ?? "Documento"} ${id.idNumber ?? ""} · ${id.fullName ?? ""}` : null}</Row>
          </dl>
          {id && (
            <div className="mt-3 grid grid-cols-1 gap-3 min-[420px]:grid-cols-2">
              <PrivateDocument vendorId={vendorId} type="selfie" label="Foto del responsable" Icon={User} available={id.selfie} downloadable />
              <PrivateDocument vendorId={vendorId} type="id" label="Documento (frente)" Icon={FileText} available={id.front} downloadable />
              {id.back && <PrivateDocument vendorId={vendorId} type="idBack" label="Documento (reverso)" Icon={FileText} available downloadable />}
              {id.video && <PrivateDocument vendorId={vendorId} type="video" kind="video" label="Video (giro de cabeza)" Icon={User} available downloadable />}
            </div>
          )}
          {!vendor.logoUrl && <p className="mt-2 text-[12.5px] font-semibold text-error">La tienda no tiene logo.</p>}
        </div>
      )}
    </div>
  );
}

// Devolver a la tienda solo los datos que están mal. El pago queda guardado.
export function ReturnDataModal({ payment, pending, onSubmit, onCancel }) {
  const [sections, setSections] = useState([]);
  const [reason, setReason] = useState("");
  const toggle = (key) => setSections((s) => (s.includes(key) ? s.filter((x) => x !== key) : [...s, key]));
  return (
    <ConfirmModal
      open
      title="Devolver datos por corregir"
      message={`${payment.vendor.companyName} recibe el motivo por correo y por WhatsApp si lo activó. Su pago queda guardado y no vuelve a pagar.`}
      confirmLabel={pending ? "Enviando..." : "Devolver y avisar"}
      confirmDisabled={pending || !sections.length || reason.trim().length < 5}
      onConfirm={() => onSubmit({ id: payment.id, sections, reason: reason.trim() })}
      onCancel={onCancel}
    >
      <div className="mt-3 text-left">
        <p className="text-[12.5px] font-bold text-on-surface">Qué tiene que corregir</p>
        {Object.entries(SETUP_SECTION_LABEL).map(([key, label]) => (
          <div key={key} className="flex items-center justify-between gap-3">
            <span className="text-[13.5px] text-on-surface">{label}</span>
            <ToggleSwitch isActive={sections.includes(key)} onToggle={() => toggle(key)} label={label} />
          </div>
        ))}
        <textarea
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          rows={3}
          maxLength={400}
          placeholder="Ej: la foto del documento no se lee, tómala otra vez con más luz."
          className="mt-2 w-full rounded-md border border-outline-variant bg-surface px-3 py-2 text-[13.5px] text-on-surface"
          aria-label="Motivo"
        />
      </div>
    </ConfirmModal>
  );
}
