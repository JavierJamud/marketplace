import { useState } from "react";
import { Link, useParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, Clock, Info, Star } from "lucide-react";
import clsx from "clsx";
import { api } from "../../lib/api.js";
import { Button } from "../../components/ui/Button.jsx";
import { Input } from "../../components/ui/Input.jsx";
import { usePlatformSettings } from "../../lib/usePlatformSettings.js";

const imageUrl = (path) => (!path ? null : /^https?:\/\//.test(path) ? path : `${api.defaults.baseURL}${path}`);
const LABELS = ["", "Malo", "Regular", "Bien", "Muy bien", "Excelente"];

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

function Notice({ icon: Icon, tone = "text-tertiary-accent", title, text }) {
  return (
    <div role="status" className="rounded-2xl border border-surface-container-high bg-surface-container-lowest p-6 text-center shadow-sm">
      <span className={`mx-auto mb-3 flex h-14 w-14 items-center justify-center rounded-full bg-surface-container ${tone}`}>
        <Icon className="h-7 w-7" aria-hidden="true" />
      </span>
      <h1 className="text-[20px] font-extrabold text-on-surface">{title}</h1>
      <p className="mt-1.5 text-[14px] text-on-surface-variant">{text}</p>
    </div>
  );
}

// Estrellas que se tocan (botones grandes para el dedo).
function Stars({ value, onChange }) {
  return (
    <div role="radiogroup" aria-label="Tu calificación" className="flex items-center gap-1">
      {[1, 2, 3, 4, 5].map((n) => (
        <button
          key={n}
          type="button"
          role="radio"
          aria-checked={value === n}
          aria-label={`${n} ${n === 1 ? "estrella" : "estrellas"}`}
          onClick={() => onChange(value === n ? 0 : n)}
          className="flex h-11 w-11 items-center justify-center rounded-full hover:bg-surface-container"
        >
          <Star className={clsx("h-8 w-8", n <= value ? "fill-secondary-container text-secondary-container" : "text-outline-variant")} aria-hidden="true" />
        </button>
      ))}
      <span className="ml-1 text-[13px] font-semibold text-on-surface-variant">{LABELS[value] ?? ""}</span>
    </div>
  );
}

// Página a la que lleva el botón del correo de agradecimiento. Sin sesión: el enlace es único de esa compra y prueba que el cliente
// compró. La reseña sale con su nombre y la marca de compra verificada.
export default function PurchaseReview() {
  const { token } = useParams();
  const queryClient = useQueryClient();
  const { data, isLoading, error } = useQuery({
    queryKey: ["purchase-review", token],
    queryFn: async () => (await api.get(`/review-invitations/${token}`)).data,
    retry: false,
  });
  const [picked, setPicked] = useState(null); // id del producto, "STORE" para la tienda en general, null = el primero que falte
  const [rating, setRating] = useState(0);
  const [title, setTitle] = useState("");
  const [comment, setComment] = useState("");

  const options = data ? [...data.products.map((p) => ({ id: p.id, name: p.name, image: p.image, reviewed: p.reviewed })), { id: "STORE", name: "La tienda en general", image: null, reviewed: data.storeReviewed }] : [];
  const pending = options.filter((o) => !o.reviewed);
  const current = options.find((o) => o.id === picked && !o.reviewed) ?? pending[0] ?? null;

  const send = useMutation({
    mutationFn: async () =>
      (await api.post(`/review-invitations/${token}/review`, { productId: current.id === "STORE" ? null : current.id, rating: rating || null, title: title.trim() || null, comment: comment.trim() })).data,
    onSuccess: () => {
      setRating(0);
      setTitle("");
      setComment("");
      setPicked(null);
      queryClient.invalidateQueries({ queryKey: ["purchase-review", token] });
    },
  });

  if (isLoading) return <Shell><p className="py-16 text-center text-body-md text-on-surface-variant">Cargando...</p></Shell>;
  if (error || !data) {
    const status = error?.response?.status;
    return (
      <Shell>
        {status === 410 ? (
          <Notice icon={Clock} title="Este enlace venció" text={error.response.data?.error ?? "Pídele a la tienda uno nuevo para dejar tu reseña."} />
        ) : (
          <Notice icon={Info} tone="text-error" title="Este enlace no sirve" text="Puede que esté mal copiado. Abre otra vez el botón del correo." />
        )}
      </Shell>
    );
  }

  const { store } = data;
  const first = (data.customerName ?? "").trim().split(/\s+/)[0];
  const errorText = send.error?.response?.data?.error ?? (send.isError ? "No se pudo enviar. Revisa tu conexión y prueba de nuevo." : null);

  return (
    <Shell>
      <div className="rounded-2xl border border-surface-container-high bg-surface-container-lowest p-5 shadow-sm">
        <div className="mb-3 flex items-center gap-3">
          {store.logoUrl ? (
            <img src={imageUrl(store.logoUrl)} alt="" className="h-12 w-12 flex-shrink-0 rounded-full object-cover" />
          ) : (
            <span className="flex h-12 w-12 flex-shrink-0 items-center justify-center rounded-full bg-secondary-container font-display text-lg font-bold text-on-secondary-container">{store.name.charAt(0).toUpperCase()}</span>
          )}
          <div className="min-w-0">
            <h1 className="break-words text-[20px] font-extrabold leading-tight text-on-surface">¡Gracias por tu compra{first ? `, ${first}` : ""}!</h1>
            <p className="text-[13px] text-on-surface-variant">en {store.name}</p>
          </div>
        </div>

        {!current ? (
          <div className="rounded-xl bg-verified/10 p-4 text-center">
            <CheckCircle2 className="mx-auto mb-1 h-8 w-8 text-verified-dark" aria-hidden="true" />
            <p className="text-[15px] font-bold text-on-surface">¡Listo! Ya dejaste tus reseñas.</p>
            <p className="mt-1 text-[13px] text-on-surface-variant">Gracias por ayudar a otros clientes a elegir.</p>
            {store.slug && <Link to={`/tienda/${store.slug}`} className="mt-3 inline-flex min-h-11 items-center text-[14px] font-bold text-tertiary-accent underline">Ver la tienda</Link>}
          </div>
        ) : (
          <>
            <p className="mb-3 text-[14px] text-on-surface-variant">Cuéntanos qué te pareció. Toma menos de un minuto y no necesitas iniciar sesión.</p>
            {send.isSuccess && <p role="status" className="mb-3 rounded-lg bg-verified/10 px-3 py-2 text-[13px] font-semibold text-verified-dark">¡Reseña publicada! Puedes dejar otra abajo.</p>}

            {options.length > 1 && (
              <fieldset className="mb-3">
                <legend className="mb-0.5 text-[13px] font-bold text-on-surface">¿Qué compraste?</legend>
                <p className="mb-1.5 text-[12px] text-outline">Tu reseña es de la tienda; aquí se dice a qué compra se refiere.</p>
                <div className="flex flex-col gap-1.5">
                  {options.map((o) => (
                    <button
                      key={o.id}
                      type="button"
                      disabled={o.reviewed}
                      aria-pressed={current.id === o.id}
                      onClick={() => setPicked(o.id)}
                      className={clsx("flex min-h-11 items-center gap-2.5 rounded-xl border-2 px-3 py-1.5 text-left text-[13.5px] font-semibold", current.id === o.id ? "border-tertiary-accent bg-tertiary-accent/10" : "border-outline-variant", o.reviewed && "opacity-50")}
                    >
                      {o.image && <img src={imageUrl(o.image)} alt="" className="h-9 w-9 flex-shrink-0 rounded-md object-cover" />}
                      <span className="min-w-0 flex-1 break-words">{o.name}</span>
                      {o.reviewed && <CheckCircle2 className="h-4 w-4 flex-shrink-0 text-verified-dark" aria-label="Ya reseñado" />}
                    </button>
                  ))}
                </div>
              </fieldset>
            )}

            <div className="mb-3">
              <p className="mb-1 text-[13px] font-bold text-on-surface">Tu calificación (opcional)</p>
              <Stars value={rating} onChange={setRating} />
            </div>
            <div className="flex flex-col gap-3">
              <Input label="Título (opcional)" maxLength={40} value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Ej.: Llegó rápido" />
              <label className="block">
                <span className="mb-1 block text-label-md text-on-surface-variant">Tu comentario <span className="text-error">*</span></span>
                <textarea
                  value={comment}
                  maxLength={1000}
                  rows={4}
                  onChange={(e) => setComment(e.target.value)}
                  className="w-full rounded-xl border border-outline-variant bg-surface-container-lowest p-3 text-body-md text-on-surface outline-none focus:border-tertiary-accent"
                  placeholder="¿Cómo fue el producto y la atención?"
                />
              </label>
            </div>
            {errorText && <p role="alert" className="mt-3 text-[13px] font-semibold text-error">{errorText}</p>}
            <Button className="mt-4 w-full" disabled={!comment.trim() || send.isPending} onClick={() => send.mutate()}>
              {send.isPending ? "Enviando..." : "Publicar mi reseña"}
            </Button>
            <p className="mt-2 text-center text-[12px] text-outline">Se publica en la tienda, con tu nombre y la marca de compra verificada.</p>
          </>
        )}
      </div>
    </Shell>
  );
}
