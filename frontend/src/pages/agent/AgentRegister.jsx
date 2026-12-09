import { useEffect, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import toast from "../../lib/toast.jsx";
import { api } from "../../lib/api.js";
import { useAuth } from "../../context/AuthContext.jsx";
import { usePlatformSettings } from "../../lib/usePlatformSettings.js";
import { accountKindLabel, panelForRole } from "../../lib/accountPanel.js";
import { Input } from "../../components/ui/Input.jsx";
import { PasswordInput } from "../../components/ui/PasswordInput.jsx";
import { PhoneInput } from "../../components/ui/PhoneInput.jsx";
import { Button } from "../../components/ui/Button.jsx";
import { LocationPicker } from "../../components/LocationPicker.jsx";
import { AgentKycForm } from "../../components/agent/AgentKycForm.jsx";

// Registro del agente de ventas (/agentes/registro), en cuatro pasos: tus datos, dónde vives, el código que llega al correo y la
// verificación de identidad. La cuenta se crea al confirmar el correo (paso 3); la verificación (paso 4) se hace ya con la sesión
// abierta, así que quien la deja a medias la retoma desde su panel. Es una cuenta aparte de la de cliente y la de tienda.
const STEPS = ["Tus datos", "Dónde vives", "Tu correo", "Tu identidad"];
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const PERSON_NAME = /^\S+(\s+\S+)+$/;

export default function AgentRegister() {
  const { siteName } = usePlatformSettings();
  const { user, loading: authLoading, register, verifyRegistration, logout } = useAuth();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const tienda = (params.get("tienda") ?? "").trim().toLowerCase().slice(0, 80).replace(/[^a-z0-9-]/g, "");
  const [step, setStep] = useState(1);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [duplicate, setDuplicate] = useState(false);
  const [form, setForm] = useState({
    fullName: "",
    email: "",
    phone: "",
    country: "CU",
    password: "",
    confirm: "",
    registrationCountryId: "",
    registrationCountryOther: "",
    provinceId: "",
    municipalityId: "",
    municipalityOther: "",
    stateOther: "",
    address: "",
  });
  const [locStatus, setLocStatus] = useState({ error: null, needsAddress: false });
  const [code, setCode] = useState("");
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));

  const isAgent = user?.role === "SALES_AGENT";
  const { data: agent } = useQuery({
    queryKey: ["sales-agent-me"],
    queryFn: async () => (await api.get("/sales-agents/me")).data.agent,
    enabled: isAgent,
  });
  const goPanel = () => navigate(tienda ? `/agente/tiendas?tienda=${tienda}` : "/agente", { replace: true });

  // Quien ya tiene sesión de agente: si ya envió su verificación va a su panel; si no, retoma en el paso de identidad.
  useEffect(() => {
    if (!isAgent || !agent) return;
    if (agent.kycSubmitted) goPanel();
    else setStep(4);
    // Solo cuando se conoce su perfil.
  }, [isAgent, agent]);

  function nextFromData() {
    if (!PERSON_NAME.test(form.fullName.trim())) return "Escribe tu nombre y apellido.";
    if (!EMAIL.test(form.email.trim())) return "Escribe un correo válido.";
    if (!/^\+\d{7,15}$/.test(form.phone)) return "Escribe tu teléfono completo, con el código de tu país.";
    if (form.password.length < 8) return "La contraseña debe tener al menos 8 caracteres.";
    if (form.password !== form.confirm) return "Las contraseñas no coinciden.";
    return "";
  }

  async function sendCode() {
    setBusy(true);
    setError("");
    setDuplicate(false);
    try {
      await register({
        email: form.email.trim(),
        password: form.password,
        fullName: form.fullName.trim(),
        phone: form.phone,
        country: form.country,
        forAgent: true,
        registrationCountryId: form.registrationCountryId || undefined,
        registrationCountryOther: form.registrationCountryOther.trim() || undefined,
        provinceId: form.provinceId || undefined,
        municipalityId: form.municipalityId || undefined,
        municipalityOther: form.municipalityOther.trim() || undefined,
        stateOther: form.stateOther.trim() || undefined,
        address: form.address.trim() || undefined,
      });
      setStep(3);
    } catch (err) {
      setDuplicate(!!err.response?.data?.details?.duplicate);
      setError(err.response?.data?.error ?? "No se pudo enviar el código. Intenta de nuevo.");
    } finally {
      setBusy(false);
    }
  }

  async function confirmCode() {
    setBusy(true);
    setError("");
    try {
      await verifyRegistration(form.email.trim().toLowerCase(), code.trim(), false, true);
      setStep(4);
    } catch (err) {
      setError(err.response?.data?.error ?? "No se pudo confirmar el código.");
    } finally {
      setBusy(false);
    }
  }

  function next(e) {
    e.preventDefault();
    setError("");
    if (step === 1) {
      const problem = nextFromData();
      if (problem) return setError(problem);
      return setStep(2);
    }
    if (step === 2) {
      if (locStatus.error) return setError(locStatus.error);
      if (locStatus.needsAddress && !form.address.trim()) return setError("Escribe tu dirección.");
      return sendCode();
    }
    if (step === 3) {
      if (code.trim().length !== 6) return setError("El código tiene 6 dígitos.");
      return confirmCode();
    }
  }

  if (authLoading) return <div className="mx-auto h-64 max-w-[560px] animate-pulse rounded-2xl bg-surface-container-high" aria-hidden="true" />;

  // Con una sesión de otro tipo de cuenta no se crea otra: una sola sesión por navegador.
  if (user && !isAgent) {
    return (
      <div className="mx-auto max-w-[560px] px-4 py-12">
        <h1 className="font-display text-[26px] font-extrabold text-on-surface">Ya tienes una sesión abierta</h1>
        <p className="mt-2 text-[14.5px] text-on-surface-variant">
          Estás dentro con tu cuenta de {accountKindLabel(user.role)} <strong className="break-all text-on-surface">{user.email}</strong>. Para crear tu cuenta de agente de ventas, primero cierra esta sesión.
        </p>
        <div className="mt-5 flex flex-col gap-3 sm:flex-row">
          <Button onClick={() => logout()}>Cerrar sesión y crear mi cuenta de agente</Button>
          <Link to={panelForRole(user.role).href} className="inline-flex min-h-11 items-center justify-center px-3 text-[14px] font-semibold text-tertiary-accent hover:underline">
            Ir a mi panel
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-[640px] px-4 py-10">
      <h1 className="font-display text-[28px] font-extrabold tracking-tight text-on-surface">Crea tu cuenta de agente de ventas</h1>
      <p className="mt-1 text-[14.5px] text-on-surface-variant">
        Es una cuenta aparte de la de cliente y la de tienda en {siteName}. ¿Ya tienes una?{" "}
        <Link to="/agentes/ingresar" className="font-semibold text-tertiary-accent hover:underline">Entra aquí</Link>
      </p>

      <ol className="my-6 grid grid-cols-4 gap-2" aria-label="Pasos">
        {STEPS.map((label, i) => (
          <li key={label} aria-current={step === i + 1 ? "step" : undefined}>
            <div className={`h-1.5 rounded-full transition-colors ${step > i ? "bg-secondary-container" : "bg-surface-container-high"}`} />
            <span className={`mt-1.5 block text-[12px] ${step === i + 1 ? "font-bold text-on-surface" : "text-outline"}`}>{label}</span>
          </li>
        ))}
      </ol>

      <div className="rounded-2xl border border-surface-container-high bg-surface-container-lowest p-5 shadow-sm sm:p-6">
        {step < 4 && (
          <form onSubmit={next} className="space-y-4" noValidate>
            {step === 1 && (
              <>
                <Input label="Nombre y apellido" required value={form.fullName} onChange={set("fullName")} autoComplete="name" data-guard="name" />
                <Input label="Correo electrónico" type="email" required value={form.email} onChange={set("email")} autoComplete="email" />
                <PhoneInput anyCountry label="Teléfono de WhatsApp" required value={form.phone} onChange={(v) => setForm((f) => ({ ...f, phone: v }))} onCountryChange={(country) => setForm((f) => ({ ...f, country }))} />
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <PasswordInput label="Contraseña" required minLength={8} value={form.password} onChange={set("password")} autoComplete="new-password" />
                  <PasswordInput label="Repite la contraseña" required minLength={8} value={form.confirm} onChange={set("confirm")} autoComplete="new-password" />
                </div>
                <p className="text-[12px] text-outline">Mínimo 8 caracteres.</p>
              </>
            )}

            {step === 2 && (
              <LocationPicker
                value={{
                  countryId: form.registrationCountryId,
                  countryOther: form.registrationCountryOther,
                  provinceId: form.provinceId,
                  municipalityId: form.municipalityId,
                  municipalityOther: form.municipalityOther,
                  stateOther: form.stateOther,
                }}
                onChange={(patch) =>
                  setForm((prev) => {
                    const nextForm = { ...prev };
                    if ("countryId" in patch) nextForm.registrationCountryId = patch.countryId;
                    if ("countryOther" in patch) nextForm.registrationCountryOther = patch.countryOther;
                    if ("provinceId" in patch) nextForm.provinceId = patch.provinceId;
                    if ("municipalityId" in patch) nextForm.municipalityId = patch.municipalityId;
                    if ("municipalityOther" in patch) nextForm.municipalityOther = patch.municipalityOther;
                    if ("stateOther" in patch) nextForm.stateOther = patch.stateOther;
                    return nextForm;
                  })
                }
                address={form.address}
                onAddressChange={(address) => setForm((prev) => ({ ...prev, address }))}
                onStatus={setLocStatus}
                labels={{ country: "País donde vives", province: "Provincia o estado" }}
                addressLabel="Dirección"
              />
            )}

            {step === 3 && (
              <>
                <p className="text-[14px] text-on-surface-variant">
                  Te enviamos un código de 6 dígitos a <strong className="break-all text-on-surface">{form.email}</strong>. Escríbelo aquí para confirmar tu correo.
                </p>
                <Input label="Código" required inputMode="numeric" maxLength={6} autoComplete="one-time-code" value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))} />
                <button type="button" onClick={sendCode} disabled={busy} className="min-h-11 text-left text-[13px] font-semibold text-tertiary-accent hover:underline disabled:opacity-50">
                  Reenviar el código
                </button>
              </>
            )}

            {error && (
              <p role="alert" className="rounded-xl bg-error/10 p-3 text-[13px] font-semibold text-error">
                {error}{" "}
                {duplicate && (
                  <Link to="/agentes/ingresar" className="underline">Inicia sesión</Link>
                )}
              </p>
            )}

            <div className="flex items-center gap-3">
              {step > 1 && step < 3 && (
                <Button type="button" variant="outline" onClick={() => { setError(""); setStep(step - 1); }} disabled={busy}>Atrás</Button>
              )}
              <Button type="submit" className="flex-1" disabled={busy}>
                {busy ? "Un momento..." : step === 2 ? "Enviarme el código" : step === 3 ? "Confirmar mi correo" : "Continuar"}
              </Button>
            </div>
          </form>
        )}

        {step === 4 && (
          <>
            <h2 className="text-[17px] font-bold text-on-surface">Verifica tu identidad</h2>
            <p className="mb-4 mt-1 text-[13.5px] text-on-surface-variant">Tu cuenta ya está creada. Las tiendas a las que pidas trabajar verán estos datos para decidir.</p>
            <AgentKycForm onSubmitted={() => { toast.success("¡Listo! Tu cuenta de agente está creada."); goPanel(); }} />
          </>
        )}
      </div>
    </div>
  );
}
