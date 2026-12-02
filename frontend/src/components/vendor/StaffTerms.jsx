import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { LogOut, ShieldCheck } from "lucide-react";
import { api } from "../../lib/api.js";
import toast from "../../lib/toast.jsx";
import { Button } from "../ui/Button.jsx";

// Términos de uso del equipo de una tienda. Se leen y se aceptan al primer ingreso y cada vez que cambia la versión.
const POINTS = [
  ["Tu cuenta es personal", "Nadie más debe usarla ni conocer tu contraseña. Todo lo que se haga con ella queda registrado a tu nombre."],
  ["Solo lo que te asignaron", "Puedes usar únicamente las secciones y acciones que la tienda te dio. Si una sección es de solo lectura, no la puedes modificar."],
  ["No se altera nada", "Está prohibido intentar cambiar precios, descuentos, montos, comisiones, existencias o pedidos fuera de lo permitido, o saltarse los controles de la plataforma por cualquier medio."],
  ["Intentos no autorizados", "Todo intento de entrar a una sección sin permiso o de manipular datos se bloquea, queda registrado y se reporta al administrador de la plataforma por correo y WhatsApp, y también al dueño de la tienda. Si se repite, tu cuenta se bloquea."],
  ["Datos de la tienda y de los clientes", "Lo que ves es confidencial. Úsalo solo para atender tu trabajo y no lo compartas ni lo copies."],
  ["Dinero y comisiones", "Las comisiones y pagos salen de los registros firmados de la plataforma. Cualquier alteración de esos registros se reporta y puede tener consecuencias legales."],
  ["Responsabilidad", "Eres responsable del uso que hagas de la plataforma. La tienda y la plataforma pueden suspender tu acceso si no se cumplen estos términos."],
];

export function StaffTermsText() {
  return (
    <ol className="max-h-64 space-y-2.5 overflow-y-auto rounded-xl border border-surface-container-high bg-surface-container-lowest p-3.5 text-[13px] leading-5 text-on-surface-variant">
      {POINTS.map(([title, text], i) => (
        <li key={title}>
          <span className="font-bold text-on-surface">{i + 1}. {title}.</span> {text}
        </li>
      ))}
    </ol>
  );
}

// Casilla de aceptación (la usa también el primer ingreso).
export function AcceptTermsCheck({ checked, onChange }) {
  return (
    <label className="flex min-h-11 cursor-pointer items-start gap-2.5 text-[13.5px] text-on-surface">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} className="mt-0.5 h-4 w-4 flex-shrink-0 accent-tertiary-accent" />
      <span>Leí y acepto los términos de uso de la plataforma.</span>
    </label>
  );
}

// Pantalla completa para quien ya había confirmado sus datos pero todavía no acepta la versión vigente.
export function StaffTermsGate({ onAccepted, onLogout }) {
  const [ok, setOk] = useState(false);
  const accept = useMutation({
    mutationFn: async () => (await api.post("/vendor-staff/me/terms", { accept: true })).data,
    onSuccess: onAccepted,
    onError: (err) => toast.error(err.response?.data?.error ?? "No se pudo guardar. Prueba de nuevo."),
  });
  return (
    <div className="min-h-dvh bg-surface px-4 py-8">
      <div className="mx-auto w-full max-w-md rounded-2xl border border-surface-container-high bg-surface-container-lowest p-6 shadow-sm">
        <span className="mb-3 flex h-11 w-11 items-center justify-center rounded-full bg-tertiary-accent/10 text-tertiary-accent">
          <ShieldCheck className="h-6 w-6" aria-hidden="true" />
        </span>
        <h1 className="text-[22px] font-extrabold leading-tight text-on-surface">Términos de uso</h1>
        <p className="mb-4 mt-1 text-[14px] text-on-surface-variant">Antes de seguir, lee cómo se usa la plataforma y acepta.</p>
        <StaffTermsText />
        <div className="mt-3">
          <AcceptTermsCheck checked={ok} onChange={setOk} />
        </div>
        <Button className="mt-2 w-full" disabled={!ok || accept.isPending} onClick={() => accept.mutate()}>
          {accept.isPending ? "Guardando..." : "Aceptar y continuar"}
        </Button>
        <button type="button" onClick={onLogout} className="mx-auto mt-4 flex min-h-11 items-center gap-1.5 px-3 text-[13px] font-semibold text-on-surface-variant hover:text-on-surface">
          <LogOut className="h-4 w-4" aria-hidden="true" /> Cerrar sesión
        </button>
      </div>
    </div>
  );
}
