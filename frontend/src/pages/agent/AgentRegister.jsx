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
import { StepProgress } from "../../components/ui/StepProgress.jsx";
import { LocationPicker } from "../../components/LocationPicker.jsx";
import { AgentKycForm } from "../../components/agent/AgentKycForm.jsx";

// Registro del agente de ventas (/agentes/registro), en cinco pasos: tus datos, dónde vives, el código que llega al correo, la contraseña
// y la verificación de identidad. Cada paso se revisa en el servidor antes de abrir el siguiente. La cuenta se crea con la contraseña
// (paso 4); la verificación (paso 5) se hace ya con la sesión abierta, así que quien la deja a medias la retoma desde su panel. Es una cuenta aparte de la de cliente y la de tienda.
const STEPS = ["Tus datos", "Dónde vives", "Tu correo", "Contraseña", "Tu identidad"];
const BUSY_TEXT = ["Verificando tus datos...", "Enviando el código a tu correo...", "Verificando el código...", "Creando tu cuenta..."];
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const PERSON_NAME = /^\S+(\s+\S+)+$/;

export default function AgentRegister() {
  const { siteName } = usePlatformSettings();
  const { user, loading: authLoading, register, verifyRegistration, completeRegistration, logout } = useAuth();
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
  const [fieldErrors, setFieldErrors] = useState({});
  const [signupToken, setSignupToken] = useState("");
  const [code, setCode] = useState("");
  const set = (k) => (e) => {
    const { value } = e.target;
    setForm((f) => ({ ...f, [k]: value }));
    setFieldErrors((x) => (x[k] ? { ...x, [k]: "" } : x));
  };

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
    else setStep(5);
    // Solo cuando se conoce su perfil.
  }, [isAgent, agent]);

  function nextFromData() {
    if (!PERSON_NAME.test(form.fullName.trim())) return "Escribe tu nombre y apellido.";
    if (!EMAIL.test(form.email.trim())) return "Escribe un correo válido.";
    if (!/^\+\d{7,15}$/.test(form.phone)) return "Escribe tu teléfono completo, con el código de tu país.";
    return "";
  }

  // Paso 1: el servidor dice si el correo o el teléfono ya son de otra cuenta de agente. Si no se pudo preguntar, no se avanza.
  async function checkData() {
    setBusy(true);
    setDuplicate(false);
    try {
      const { data } = await api.post("/auth/register/check", { email: form.email.trim(), phone: form.phone, country: form.country, forAgent: true });
      if (data.ok) return setStep(2);
      setFieldErrors({ email: data.conflicts.email, phone: data.conflicts.phone });
      setDuplicate(data.accountExists);
      setError(data.conflicts.blacklisted ?? "");
    } catch (err) {
      setError(err.response?.data?.error ?? "No pudimos revisar tus datos. Comprueba tu conexión y toca Continuar otra vez.");
    } finally {
      setBusy(false);
    }
  }

  // Paso 4: la contraseña crea la cuenta y abre la sesión.
  async function createAccount() {
    setBusy(true);
    try {
      await completeRegistration(signupToken, form.password);
      setStep(5);
    } catch (err) {
      if (err.response?.data?.details?.signupExpired) {
        setCode("");
        setStep(3);
        setError("Pasó demasiado tiempo desde que confirmaste tu correo. Toca Reenviar el código y escribe el nuevo.");
      } else setError(err.response?.data?.error ?? "No se pudo crear tu cuenta. Intenta de nuevo.");
    } finally {
      setBusy(false);
    }
  }

  async function sendCode() {
    setBusy(true);
    setError("");
    setDuplicate(false);
    try {
      await register({
        email: form.email.trim(),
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
      const result = await verifyRegistration(form.email.trim().toLowerCase(), code.trim(), false, true);
      setSignupToken(result.signupToken);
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
      setFieldErrors({});
      return checkData();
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
    if (step === 4) {
      if (form.password.length < 8) return setFieldErrors({ password: "La contraseña debe tener al menos 8 caracteres." });
      if (form.password !== form.confirm) return setFieldErrors({ confirm: "Las contraseñas no coinciden." });
      return createAccount();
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

      <StepProgress className="my-6" step={step} total={STEPS.length} busy={busy} busyText={BUSY_TEXT[step - 1]} note={STEPS[step - 1]} />

      <div className="rounded-2xl border border-surface-container-high bg-surface-container-lowest p-5 shadow-sm sm:p-6">
        {step < 5 && (
          <form onSubmit={next} className="space-y-4" noValidate>
            {step === 1 && (
              <>
                <Input label="Nombre y apellido" required value={form.fullName} onChange={set("fullName")} autoComplete="name" data-guard="name" />
                <Input label="Correo electrónico" type="email" required value={form.email} onChange={set("email")} autoComplete="email" error={fieldErrors.email || undefined} />
                {fieldErrors.email && duplicate && (
                  <Link to="/agentes/ingresar" className="flex min-h-11 items-center text-[13.5px] font-semibold text-tertiary-accent hover:underline">Iniciar sesión con este correo</Link>
                )}
                <PhoneInput anyCountry label="Teléfono de WhatsApp" required value={form.phone} onChange={(v) => { setForm((f) => ({ ...f, phone: v })); if (v !== form.phone) setFieldErrors((x) => ({ ...x, phone: "" })); }} onCountryChange={(country) => setForm((f) => ({ ...f, country }))} error={fieldErrors.phone || undefined} />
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

            {step === 4 && (
              <>
                <p className="text-[14px] text-on-surface-variant">Tu correo está confirmado. Con la contraseña se crea tu cuenta.</p>
                <input type="email" autoComplete="username" value={form.email} readOnly tabIndex={-1} aria-hidden="true" className="sr-only" />
                <PasswordInput label="Contraseña" required minLength={8} value={form.password} onChange={set("password")} autoComplete="new-password" error={fieldErrors.password || undefined} />
                <PasswordInput label="Repite la contraseña" required minLength={8} value={form.confirm} onChange={set("confirm")} autoComplete="new-password" error={fieldErrors.confirm || undefined} />
                <p className="text-[12.5px] text-on-surface-variant">Mínimo 8 caracteres.</p>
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
                {busy ? "Un momento..." : step === 2 ? "Enviarme el código" : step === 3 ? "Confirmar mi correo" : step === 4 ? "Crear mi cuenta" : "Continuar"}
              </Button>
            </div>
          </form>
        )}

        {step === 5 && (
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
