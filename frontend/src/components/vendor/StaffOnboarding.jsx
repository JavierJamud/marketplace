import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, LogOut } from "lucide-react";
import { api } from "../../lib/api.js";
import toast from "../../lib/toast.jsx";
import { Button } from "../ui/Button.jsx";
import { Input } from "../ui/Input.jsx";
import { SimplePhotoCapture } from "./SimplePhotoCapture.jsx";
import { AcceptTermsCheck, StaffTermsText } from "./StaffTerms.jsx";

const FIELDS = [
  { key: "fullName", label: "Nombre y apellido" },
  { key: "email", label: "Correo electrónico" },
  { key: "phone", label: "Teléfono" },
];

const photoSrc = (path) => (!path ? null : /^https?:\/\//.test(path) ? path : `${api.defaults.baseURL}${path}`);

// Primer ingreso de un usuario del equipo: antes de usar el panel se toma una foto y confirma sus datos. Si algo está mal, pide
// que la tienda lo revise diciendo el motivo y, si lo sabe, el dato correcto. Mientras no confirme, el servidor le cierra el panel.
export function StaffOnboarding({ onConfirmed, onLogout }) {
  const queryClient = useQueryClient();
  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ["my-staff-onboarding"],
    queryFn: async () => (await api.get("/vendor-staff/me/onboarding")).data,
    // Mientras espera la respuesta de la tienda, la pantalla se actualiza sola.
    refetchInterval: (q) => (q.state.data?.review?.status === "PENDING" ? 8000 : false),
    refetchOnMount: "always",
  });
  const [photo, setPhoto] = useState(null);
  const [retaking, setRetaking] = useState(false);
  const [reporting, setReporting] = useState(false);
  const [reason, setReason] = useState("");
  const [fixes, setFixes] = useState({});
  const [terms, setTerms] = useState(false);

  const refresh = () => queryClient.invalidateQueries({ queryKey: ["my-staff-onboarding"] });

  const upload = useMutation({
    mutationFn: async (blob) => {
      const body = new FormData();
      body.append("photo", blob, "foto.jpg");
      return (await api.post("/vendor-staff/me/photo", body, { headers: { "Content-Type": "multipart/form-data" } })).data;
    },
    onSuccess: () => {
      setPhoto(null);
      setRetaking(false);
      refresh();
      toast.success("Foto guardada.");
    },
    onError: (err) => toast.error(err.response?.data?.error ?? "No se pudo guardar la foto."),
  });

  const confirm = useMutation({
    mutationFn: async () => (await api.post("/vendor-staff/me/confirm", { acceptTerms: true })).data,
    onSuccess: () => {
      toast.success("¡Listo! Ya puedes empezar a trabajar.");
      onConfirmed();
    },
    onError: (err) => toast.error(err.response?.data?.error ?? "No se pudo confirmar. Prueba de nuevo."),
  });

  const review = useMutation({
    mutationFn: async () => {
      const changes = FIELDS.filter((f) => (fixes[f.key] ?? "").trim()).map((f) => ({ field: f.key, proposed: fixes[f.key].trim() }));
      return (await api.post("/vendor-staff/me/review", { reason: reason.trim(), changes })).data;
    },
    onSuccess: () => {
      setReporting(false);
      setReason("");
      setFixes({});
      refresh();
      toast.success("Enviamos tu solicitud a la tienda.");
    },
    onError: (err) => toast.error(err.response?.data?.error ?? "No se pudo enviar la solicitud."),
  });

  const shell = (children) => (
    <div className="min-h-dvh bg-surface px-4 py-8">
      <div className="mx-auto w-full max-w-md">
        {children}
        <button type="button" onClick={onLogout} className="mx-auto mt-6 flex min-h-11 items-center gap-1.5 px-3 text-[13px] font-semibold text-on-surface-variant hover:text-on-surface">
          <LogOut className="h-4 w-4" aria-hidden="true" /> Cerrar sesión
        </button>
      </div>
    </div>
  );

  if (isLoading) return shell(<p className="text-center text-[14px] text-on-surface-variant">Cargando tus datos...</p>);
  if (isError || !data) {
    return shell(
      <div className="text-center">
        <p className="mb-3 text-[14px] text-on-surface">No pudimos cargar tus datos.</p>
        <Button onClick={() => refetch()}>Reintentar</Button>
      </div>
    );
  }

  const pending = data.review?.status === "PENDING";
  const firstName = data.fullName.trim().split(/\s+/)[0];
  const canConfirm = !!data.photoUrl && !pending && terms;

  return shell(
    <div className="rounded-2xl border border-surface-container-high bg-surface-container-lowest p-6 shadow-sm">
      <h1 className="text-[22px] font-extrabold leading-tight text-on-surface">Hola, {firstName}</h1>
      <p className="mt-1 text-[14px] text-on-surface-variant">
        Antes de empezar en <strong className="text-on-surface">{data.vendorName}</strong> necesitamos tu foto y que revises tus datos.
      </p>

      <section className="mt-5" aria-label="Tu foto">
        <h2 className="mb-2 text-[14px] font-bold text-on-surface">1. Tu foto</h2>
        {data.photoUrl && !retaking ? (
          <div className="flex items-center gap-3">
            <img src={photoSrc(data.photoUrl)} alt="Tu foto" className="h-20 w-20 rounded-full border border-surface-container-high object-cover" />
            <div className="min-w-0">
              <p className="flex items-center gap-1.5 text-[13px] font-semibold text-verified-dark">
                <CheckCircle2 className="h-4 w-4" aria-hidden="true" /> Foto guardada
              </p>
              <button type="button" onClick={() => setRetaking(true)} className="min-h-11 text-[13px] font-bold text-tertiary-accent">
                Tomar otra
              </button>
            </div>
          </div>
        ) : (
          <>
            <SimplePhotoCapture onCaptured={(b) => setPhoto(b || null)} cameraOnly label="Tu foto" />
            {photo && (
              <Button className="mt-3 w-full" disabled={upload.isPending} onClick={() => upload.mutate(photo)}>
                {upload.isPending ? "Guardando..." : "Guardar mi foto"}
              </Button>
            )}
          </>
        )}
      </section>

      <section className="mt-6" aria-label="Tus datos">
        <h2 className="mb-2 text-[14px] font-bold text-on-surface">2. Revisa tus datos</h2>
        <dl className="divide-y divide-surface-container-high rounded-xl border border-surface-container-high">
          {FIELDS.map((f) => (
            <div key={f.key} className="px-3.5 py-2.5">
              <dt className="text-[12px] text-outline">{f.label}</dt>
              <dd className="break-all text-[14.5px] font-semibold text-on-surface">{data[f.key] || "Sin dato"}</dd>
            </div>
          ))}
        </dl>

        {pending && (
          <div role="status" className="mt-3 rounded-xl bg-[#fff1d6] px-3.5 py-3 text-[13px] text-[#4a3000]">
            <p className="font-bold">Esperando a la tienda</p>
            <p className="mt-0.5">Enviaste una solicitud de revisión: “{data.review.reason}”. Cuando la tienda responda, esta pantalla se actualiza sola.</p>
          </div>
        )}
        {data.review && !pending && (
          <div role="status" className="mt-3 rounded-xl bg-surface-container px-3.5 py-3 text-[13px] text-on-surface">
            <p className="font-bold">{data.review.status === "APPLIED" ? "La tienda corrigió tus datos" : "La tienda dejó tus datos como están"}</p>
            {data.review.resolutionNote && <p className="mt-0.5">Mensaje de la tienda: {data.review.resolutionNote}</p>}
            <p className="mt-0.5 text-on-surface-variant">Revisa que ahora estén bien y confirma.</p>
          </div>
        )}

        {!pending && reporting && (
          <div className="mt-3 rounded-xl border border-surface-container-high p-3.5">
            <p className="mb-2 text-[13px] font-bold text-on-surface">¿Qué está mal?</p>
            <label className="mb-3 block">
              <span className="mb-1 block text-[12.5px] text-on-surface-variant">Motivo (obligatorio)</span>
              <textarea
                value={reason}
                maxLength={500}
                rows={3}
                onChange={(e) => setReason(e.target.value)}
                placeholder="Ej: Mi número de teléfono está mal, el real es +53 5555 5555."
                className="w-full rounded border border-outline-variant bg-surface-container-lowest px-3 py-2 text-[14px] outline-none focus:border-primary-container"
              />
            </label>
            <p className="mb-2 text-[12.5px] text-on-surface-variant">Si sabes cuál es el dato correcto, escríbelo (opcional):</p>
            <div className="flex flex-col gap-2.5">
              {FIELDS.map((f) => (
                <Input key={f.key} label={f.label} value={fixes[f.key] ?? ""} onChange={(e) => setFixes((s) => ({ ...s, [f.key]: e.target.value }))} placeholder={data[f.key] || ""} />
              ))}
            </div>
            <div className="mt-3 flex gap-2">
              <Button className="flex-1" disabled={reason.trim().length < 5 || review.isPending} onClick={() => review.mutate()}>
                {review.isPending ? "Enviando..." : "Pedir revisión"}
              </Button>
              <Button variant="ghost" onClick={() => setReporting(false)}>Cancelar</Button>
            </div>
          </div>
        )}
      </section>

      {!pending && !reporting && (
        <section className="mt-6" aria-label="Términos de uso">
          <h2 className="mb-2 text-[14px] font-bold text-on-surface">3. Términos de uso</h2>
          <StaffTermsText />
          <div className="mt-2">
            <AcceptTermsCheck checked={terms} onChange={setTerms} />
          </div>
        </section>
      )}

      {!pending && !reporting && (
        <div className="mt-4 flex flex-col gap-2.5">
          <Button disabled={!canConfirm || confirm.isPending} onClick={() => confirm.mutate()}>
            {confirm.isPending ? "Confirmando..." : "Todo está bien, empezar"}
          </Button>
          {!data.photoUrl && <p className="text-center text-[12.5px] text-outline">Primero guarda tu foto para poder confirmar.</p>}
          {data.photoUrl && !terms && <p className="text-center text-[12.5px] text-outline">Acepta los términos de uso para empezar.</p>}
          <button type="button" onClick={() => setReporting(true)} className="min-h-11 text-[13.5px] font-bold text-tertiary-accent">
            Hay algo mal en mis datos
          </button>
        </div>
      )}
    </div>
  );
}
