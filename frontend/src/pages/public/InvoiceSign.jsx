import { useEffect, useRef, useState } from "react";
import { useParams } from "react-router-dom";
import { useMutation, useQuery } from "@tanstack/react-query";
import SignaturePad from "signature_pad";
import { motion, useReducedMotion } from "motion/react";
import { CheckCircle2, Clock, FileSignature, Info, ShieldCheck } from "lucide-react";
import { api } from "../../lib/api.js";
import { Button } from "../../components/ui/Button.jsx";
import { usePlatformSettings } from "../../lib/usePlatformSettings.js";

const money = (n, c) => `${Number(n).toLocaleString("es-CU", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${c}`;

function Shell({ children }) {
  const { siteName } = usePlatformSettings();
  return (
    <div className="min-h-dvh bg-background px-4 py-8">
      <div className="mx-auto w-full max-w-md">
        <p className="mb-4 text-center font-display text-[15px] font-extrabold text-on-surface-variant">{siteName}</p>
        {children}
      </div>
    </div>
  );
}

// `celebrate`: el ícono entra con un rebote (librería motion); con "reducir movimiento" aparece quieto.
function Notice({ icon: Icon, tone = "text-tertiary-accent", title, text, celebrate = false }) {
  const still = useReducedMotion();
  return (
    <motion.div
      initial={still ? false : { opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.35, ease: "easeOut" }}
      className="rounded-2xl border border-surface-container-high bg-surface-container-lowest p-6 text-center shadow-sm"
      role="status"
    >
      <motion.span
        initial={still || !celebrate ? false : { scale: 0.3, rotate: -20 }}
        animate={{ scale: 1, rotate: 0 }}
        transition={{ type: "spring", stiffness: 300, damping: 14, delay: 0.15 }}
        className={`mx-auto mb-3 flex h-14 w-14 items-center justify-center rounded-full bg-surface-container ${tone}`}
      >
        <Icon className="h-7 w-7" aria-hidden="true" />
      </motion.span>
      <h1 className="text-[20px] font-extrabold text-on-surface">{title}</h1>
      <p className="mt-1.5 text-[14px] text-on-surface-variant">{text}</p>
    </motion.div>
  );
}

// Página a la que lleva el enlace del correo: el cliente revisa lo que compró y firma con el dedo. No necesita cuenta. La firma
// pasa sola a la factura de la tienda.
export default function InvoiceSign() {
  const { token } = useParams();
  const canvasRef = useRef(null);
  const padRef = useRef(null);
  const [empty, setEmpty] = useState(true);
  const [confirmed, setConfirmed] = useState(false);

  const { data, isLoading, isError } = useQuery({
    queryKey: ["invoice-sign", token],
    queryFn: async () => (await api.get(`/firma-factura/${token}`)).data,
    retry: false,
  });
  const ready = data?.status === "PENDING";

  useEffect(() => {
    if (!ready) return undefined;
    const canvas = canvasRef.current;
    const pad = new SignaturePad(canvas, { penColor: "#0b1a4a", minWidth: 0.9, maxWidth: 2.6 });
    padRef.current = pad;
    const ended = () => setEmpty(pad.isEmpty());
    pad.addEventListener("endStroke", ended);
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
  }, [ready]);

  const retry = () => {
    padRef.current?.clear();
    setEmpty(true);
  };

  const send = useMutation({
    mutationFn: async () => (await api.post(`/firma-factura/${token}`, { signature: padRef.current.toDataURL("image/png") })).data,
  });

  if (isLoading) return <Shell><p className="py-16 text-center text-body-md text-on-surface-variant">Cargando...</p></Shell>;
  if (isError || !data) return <Shell><Notice icon={Info} tone="text-error" title="Este enlace no sirve" text="Puede que esté mal copiado. Pídele a la tienda que te lo envíe otra vez." /></Shell>;
  if (data.status === "EXPIRED") return <Shell><Notice icon={Clock} title="El enlace venció" text="Pídele a la tienda que te envíe uno nuevo para firmar." /></Shell>;
  if (data.status === "CANCELLED") return <Shell><Notice icon={Info} title="La tienda cambió esta petición" text="Este enlace ya no sirve. Si te falta firmar, pídele uno nuevo a la tienda." /></Shell>;
  if (data.status === "SIGNED" || send.isSuccess) {
    return <Shell><Notice celebrate icon={CheckCircle2} tone="text-verified-dark" title="¡Firma enviada!" text={`Gracias. ${data.summary.vendorName} ya recibió tu firma y la agregará a la factura. Puedes cerrar esta página.`} /></Shell>;
  }

  const s = data.summary;
  const deliverer = data.role === "DELIVERER";
  const errorText = send.error?.response?.data?.error ?? (send.isError ? "No se pudo enviar. Revisa tu conexión y prueba de nuevo." : null);

  return (
    <Shell>
      <div className="rounded-2xl border border-surface-container-high bg-surface-container-lowest p-5 shadow-sm">
        <span className="mb-2 flex h-11 w-11 items-center justify-center rounded-full bg-tertiary-accent/10 text-tertiary-accent">
          <FileSignature className="h-6 w-6" aria-hidden="true" />
        </span>
        <h1 className="text-[22px] font-extrabold leading-tight text-on-surface">{deliverer ? "Firma la entrega" : "Firma tu compra"}</h1>
        <p className="mt-1 text-[14px] text-on-surface-variant">
          Hola {deliverer ? data.signerName : s.clientName}, <strong className="text-on-surface">{s.vendorName}</strong> necesita tu firma {deliverer ? "como la persona que entrega" : "para"} el pedido <strong className="text-on-surface">{s.orderCode}</strong>.
        </p>

        <section className="mt-4" aria-label="Productos comprados">
          <h2 className="mb-1.5 text-[13px] font-bold uppercase tracking-wide text-outline">{deliverer ? "Lo que entregas" : "Lo que compraste"}</h2>
          <ul className="divide-y divide-surface-container-high rounded-xl border border-surface-container-high">
            {s.items.map((i, n) => (
              <li key={n} className="flex items-start justify-between gap-3 px-3 py-2.5 text-[13.5px]">
                <span className="min-w-0 break-words text-on-surface">{i.quantity} × {i.name}{i.size ? ` (talla ${i.size})` : ""}</span>
                <span className="flex-shrink-0 font-semibold text-on-surface">{money(i.price * i.quantity, i.currency)}</span>
              </li>
            ))}
          </ul>
          <p className="mt-2 flex justify-between text-[14px] font-bold text-on-surface"><span>Total</span><span>{s.totals.map((t) => money(t.total, t.currency)).join(" + ")}</span></p>
        </section>

        <aside className="mt-4 flex gap-2.5 rounded-xl bg-[#fff1d6] px-3.5 py-3 text-[13px] leading-5 text-[#4a3000]" aria-label="Antes de firmar">
          <ShieldCheck className="mt-0.5 h-5 w-5 flex-shrink-0" aria-hidden="true" />
          <div>
            <p className="font-bold">Antes de firmar, ten en cuenta</p>
            {deliverer ? (
              <ul className="mt-1 list-disc space-y-1 pl-4">
                <li>Tu firma queda en la <strong>factura</strong> como constancia de que entregaste estos productos.</li>
                <li>Es solo para esta factura: no se guarda para otras.</li>
                <li>Revisa que los productos sean los que entregas.</li>
              </ul>
            ) : (
            <ul className="mt-1 list-disc space-y-1 pl-4">
              <li>Tu firma debe coincidir con la que aparece en tu <strong>carné de identidad</strong>.</li>
              <li>Se usará en la <strong>factura</strong> como constancia de que adquiriste estos productos en una empresa registrada legalmente.</li>
              <li>La tienda guardará tu firma y la usará también en las <strong>garantías</strong> de esta compra y en tus <strong>próximas facturas y garantías</strong> con ella.</li>
              <li>Revisa que los productos y el total sean los de tu compra.</li>
            </ul>
            )}
          </div>
        </aside>

        <label className="mt-4 flex min-h-11 cursor-pointer items-start gap-2.5 text-[13.5px] text-on-surface">
          <input type="checkbox" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} className="mt-0.5 h-4 w-4 flex-shrink-0 accent-tertiary-accent" />
          <span>{deliverer ? "Confirmo que entrego estos productos." : "Confirmo que estos productos son los de mi compra y autorizo a la tienda a usar mi firma en mis garantías y facturas."}</span>
        </label>

        <div className={confirmed ? "" : "pointer-events-none opacity-50"} aria-disabled={!confirmed}>
          <p className="mb-1.5 mt-2 text-[13px] font-bold text-on-surface">Firma dentro del recuadro con el dedo</p>
          <div className="relative rounded-xl border-2 border-dashed border-outline-variant bg-white">
            <canvas ref={canvasRef} aria-label="Recuadro para firmar" role="img" className="block h-[200px] w-full touch-none rounded-xl sm:h-[220px]" />
            <span aria-hidden="true" className="pointer-events-none absolute inset-x-6 bottom-10 border-b border-outline-variant" />
          </div>
        </div>

        {errorText && <p role="alert" className="mt-3 text-[13px] font-semibold text-error">{errorText}</p>}

        <div className="mt-4 grid grid-cols-2 gap-3">
          <Button type="button" variant="outline" onClick={retry} disabled={empty || send.isPending}>Reintentar</Button>
          <Button type="button" onClick={() => send.mutate()} disabled={!confirmed || empty || send.isPending}>
            {send.isPending ? "Enviando..." : "Aceptar y enviar"}
          </Button>
        </div>
        <p className="mt-2 text-center text-[12px] text-outline">Reintentar borra tu firma para hacerla de nuevo.</p>
      </div>
    </Shell>
  );
}
