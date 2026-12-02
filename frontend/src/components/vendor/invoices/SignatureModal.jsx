import { useEffect, useRef, useState } from "react";
import SignaturePad from "signature_pad";
import { Modal } from "./Modal.jsx";
import { Button } from "../../ui/Button.jsx";
import { Input } from "../../ui/Input.jsx";
import ToggleSwitch from "../../admin/ToggleSwitch.jsx";

// Dibujar la firma con el dedo, un lápiz o el ratón (librería signature_pad). `askSave`: ofrece guardarla para las
// próximas facturas. `onUse({ data, save, signerName, signerRole })`.
export function SignatureModal({ title = "Tu firma", hint = "Firma dentro del recuadro con el dedo, un lápiz o el ratón.", showSigner = true, askSave = false, signerName = "", signerRole = "", useLabel = "Usar esta firma", busy = false, onUse, onClose }) {
  const canvasRef = useRef(null);
  const padRef = useRef(null);
  const [empty, setEmpty] = useState(true);
  const [save, setSave] = useState(true);
  const [name, setName] = useState(signerName ?? "");
  const [role, setRole] = useState(signerRole ?? "");

  useEffect(() => {
    const canvas = canvasRef.current;
    const pad = new SignaturePad(canvas, { penColor: "#0b1a4a", minWidth: 0.9, maxWidth: 2.6 });
    padRef.current = pad;
    const ended = () => setEmpty(pad.isEmpty());
    pad.addEventListener("endStroke", ended);
    // El lienzo se mide en píxeles reales; al girar el teléfono se conserva lo dibujado.
    let width = 0;
    const resize = () => {
      if (!canvas.offsetWidth || canvas.offsetWidth === width) return;
      width = canvas.offsetWidth;
      const strokes = pad.toData();
      const ratio = Math.max(window.devicePixelRatio || 1, 1);
      canvas.width = canvas.offsetWidth * ratio;
      canvas.height = canvas.offsetHeight * ratio;
      canvas.getContext("2d").scale(ratio, ratio);
      pad.clear();
      if (strokes.length) pad.fromData(strokes);
      setEmpty(pad.isEmpty());
    };
    const observer = new ResizeObserver(resize);
    observer.observe(canvas);
    resize();
    return () => {
      observer.disconnect();
      pad.removeEventListener("endStroke", ended);
      pad.off();
    };
  }, []);

  const clear = () => {
    padRef.current.clear();
    setEmpty(true);
  };

  return (
    <Modal
      title={title}
      onClose={onClose}
      z="z-[70]"
      footer={
        <>
          <Button type="button" variant="outline" onClick={clear} disabled={empty}>Limpiar</Button>
          <Button type="button" disabled={empty || busy} onClick={() => onUse({ data: padRef.current.toDataURL("image/png"), save: askSave ? save : true, signerName: name.trim(), signerRole: role.trim() })}>
            {busy ? "Guardando..." : useLabel}
          </Button>
        </>
      }
    >
      <p className="mb-2 text-[13px] text-on-surface-variant">{hint}</p>
      <div className="relative rounded-xl border-2 border-dashed border-outline-variant bg-white">
        <canvas ref={canvasRef} aria-label="Recuadro para firmar" role="img" className="block h-[200px] w-full touch-none rounded-xl sm:h-[220px]" />
        <span aria-hidden="true" className="pointer-events-none absolute inset-x-6 bottom-10 border-b border-outline-variant" />
      </div>
      {showSigner && (
        <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Input label="Nombre de quien firma" maxLength={100} value={name} onChange={(e) => setName(e.target.value)} />
          <Input label="Cargo" maxLength={60} value={role} onChange={(e) => setRole(e.target.value)} placeholder="Ej.: Propietario" />
        </div>
      )}
      {askSave && (
        <div className="mt-3 flex items-center justify-between gap-3">
          <span className="text-[13.5px] font-semibold text-on-surface">Guardar esta firma para las próximas facturas</span>
          <ToggleSwitch isActive={save} onToggle={() => setSave((s) => !s)} label="Guardar esta firma para las próximas facturas" />
        </div>
      )}
    </Modal>
  );
}
