import { useState } from "react";
import { Modal } from "./Modal.jsx";
import { SignatureModal } from "./SignatureModal.jsx";
import { Button } from "../../ui/Button.jsx";
import { Input } from "../../ui/Input.jsx";
import { Select } from "../../ui/Select.jsx";
import { PhoneInput } from "../../ui/PhoneInput.jsx";
import { IdentityFields } from "../../checkout/IdentityFields.jsx";
import { isValidId } from "../../../lib/idDocument.js";

const E164 = /^\+\d{7,15}$/;
const NAME = /^[\p{L}\p{M} '’.-]{3,100}$/u;
const toE164 = (v) => (/^\+/.test(String(v ?? "").trim()) ? String(v).trim() : String(v ?? "").replace(/\D/g, "") ? `+${String(v).replace(/\D/g, "")}` : "");

// Datos de una persona: nombre y apellidos, documento (carné, pasaporte, DNI u otro), teléfono y, si es quien entrega, su cargo.
function PersonStep({ idKey, title, intro, person, onChange, onNext, onClose, team = [], showRole = false, nextLabel = "Continuar" }) {
  const ok = NAME.test(person.name.trim()) && isValidId(person.idType, person.idNumber) && E164.test(toE164(person.phone));
  const pick = (value) => {
    const t = value === "" ? null : team[Number(value)];
    onChange(t ? { ...person, pick: value, name: t.name, role: t.role, email: t.email } : { ...person, pick: value });
  };
  return (
    <Modal
      title={title}
      onClose={onClose}
      z="z-[60]"
      footer={
        <>
          <Button type="button" variant="outline" onClick={onClose}>Cancelar</Button>
          <Button type="button" disabled={!ok} onClick={onNext}>{nextLabel}</Button>
        </>
      }
    >
      <p className="mb-3 text-[13px] text-on-surface-variant">{intro}</p>
      <div className="flex flex-col gap-3">
        {team.length > 0 && (
          <Select label="Elegir de mi equipo" value={person.pick ?? ""} onChange={(e) => pick(e.target.value)}>
            <option value="">Escribir a otra persona</option>
            {team.map((t, n) => (
              <option key={`${t.email}-${n}`} value={n}>{t.name} · {t.role}</option>
            ))}
          </Select>
        )}
        <Input label="Nombre y apellidos" required maxLength={100} value={person.name} onChange={(e) => onChange({ ...person, name: e.target.value })} />
        <div>
          <span className="mb-1 block text-label-md text-on-surface-variant">Carné de identidad, pasaporte, DNI u otro documento <span className="text-error">*</span></span>
          <IdentityFields id={`wiz-${idKey}`} who="de la persona" type={person.idType} number={person.idNumber} onChange={({ type, number }) => onChange({ ...person, idType: type, idNumber: number })} />
        </div>
        <PhoneInput anyCountry label="Teléfono *" value={person.phone} onChange={(v) => onChange({ ...person, phone: v })} />
        {showRole && <Input label="Cargo (opcional)" maxLength={60} value={person.role ?? ""} onChange={(e) => onChange({ ...person, role: e.target.value })} placeholder="Ej.: mensajero" />}
        <p className="text-[12px] text-outline">Los datos tienen que coincidir con el documento de identidad de la persona: pueden verificarse.</p>
      </div>
    </Modal>
  );
}

const emptyPerson = (p = {}) => ({ pick: "", name: p.name ?? "", idType: p.idType ?? "CU_ID", idNumber: p.idNumber ?? "", phone: p.phone ?? "", role: p.role ?? "", email: p.email ?? "" });

// Firmas de la entrega en el momento, paso a paso: 1) datos de quien entrega, 2) su firma, 3) datos de quien recibe (solo si el
// cliente no los dio al hacer el pedido), 4) su firma. Al terminar entrega todo al formulario de la factura.
// `receiver`: lo que ya se sabe de quien recibe ({ name, idNumber, phone }).
export function DeliveryWizard({ team, receiver, delivery, onDone, onClose }) {
  const receiverKnown = !!(receiver.name?.trim() && receiver.idNumber?.trim() && E164.test(toE164(receiver.phone)));
  const [step, setStep] = useState("deliverer");
  const [deliverer, setDeliverer] = useState(() => emptyPerson({ name: delivery.deliveredByName, idNumber: delivery.deliveredById, phone: delivery.deliveredByPhone, role: delivery.deliveredByRole }));
  const [receiverPerson, setReceiverPerson] = useState(() => emptyPerson(receiver));
  const [delivererSignature, setDelivererSignature] = useState(null);

  const finish = (receiverData, clientSignature) =>
    onDone({
      delivery: {
        deliveredByName: deliverer.name.trim(), deliveredById: deliverer.idNumber.trim().toUpperCase(), deliveredByPhone: toE164(deliverer.phone), deliveredByRole: deliverer.role?.trim() ?? "",
        receivedByName: receiverData.name.trim(), receivedById: receiverData.idNumber.trim().toUpperCase(), receivedByPhone: toE164(receiverData.phone),
      },
      receiver: { name: receiverData.name.trim(), idNumber: receiverData.idNumber.trim().toUpperCase(), phone: toE164(receiverData.phone) },
      delivererSignature,
      clientSignature,
    });

  if (step === "deliverer") {
    return (
      <PersonStep
        idKey="entrega"
        title="Paso 1: quién entrega"
        intro="Escribe los datos de la persona que entrega la mercancía. Después firma ella."
        person={deliverer}
        onChange={setDeliverer}
        team={team}
        showRole
        onNext={() => setStep("deliverer-sign")}
        onClose={onClose}
        nextLabel="Continuar a su firma"
      />
    );
  }
  if (step === "deliverer-sign") {
    return (
      <SignatureModal
        title="Paso 2: firma de quien entrega"
        hint={`Pásale el teléfono a ${deliverer.name.trim() || "quien entrega"}: que firme dentro del recuadro. Esta firma es solo de esta factura.`}
        showSigner={false}
        useLabel="Confirmar su firma"
        onUse={(v) => {
          setDelivererSignature(v.data);
          setStep(receiverKnown ? "receiver-sign" : "receiver");
        }}
        onClose={() => setStep("deliverer")}
      />
    );
  }
  if (step === "receiver") {
    return (
      <PersonStep
        idKey="recibe"
        title="Paso 3: quién recibe"
        intro="El cliente no dejó todos sus datos al hacer el pedido. Complétalos: tienen que coincidir con su documento de identidad. Después firma."
        person={receiverPerson}
        onChange={setReceiverPerson}
        onNext={() => setStep("receiver-sign")}
        onClose={() => setStep("deliverer-sign")}
        nextLabel="Continuar a su firma"
      />
    );
  }
  const who = receiverKnown ? receiver : receiverPerson;
  return (
    <SignatureModal
      title={receiverKnown ? "Paso 3: firma de quien recibe" : "Paso 4: firma de quien recibe"}
      hint={`Pásale el teléfono a ${who.name.trim() || "quien recibe"}: que firme dentro del recuadro. Autoriza a la tienda a guardar su firma y usarla en sus garantías y facturas.`}
      showSigner={false}
      useLabel="Confirmar y terminar"
      onUse={(v) => finish(who, v.data)}
      onClose={() => setStep(receiverKnown ? "deliverer-sign" : "receiver")}
    />
  );
}
