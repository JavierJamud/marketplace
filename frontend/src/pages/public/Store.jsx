import { useState, useEffect, useRef } from "react";
import { Link, useParams, useNavigate, useSearchParams } from "react-router-dom";
import { ALL_POINTS } from "../../lib/storeLink.js";
import { StorePolicyList } from "../../components/StorePolicies.jsx";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import toast from "../../lib/toast.jsx";
import { ShieldAlert, Star, Tag, Clock, Camera, Zap, X as XIcon, Globe } from "lucide-react";
import { api } from "../../lib/api.js";
import { formatPrice } from "../../lib/format.js";
import { usePlatformSettings } from "../../lib/usePlatformSettings.js";
import { describeReviewLimit } from "../../lib/reviewPolicy.js";
import { copyToClipboard } from "../../lib/clipboard.js";
import { useAuth } from "../../context/AuthContext.jsx";
import { EmptyState } from "../../components/ui/EmptyState.jsx";
import { AddToCartControl } from "../../components/AddToCartControl.jsx";
import { Skeleton, SkeletonGroup } from "../../components/ui/Skeleton.jsx";
import { Store as StoreIcon } from "lucide-react";
import { resolvePaymentMethod } from "../../lib/catalog.js";
import { GatedStoreChat } from "../../components/GatedStoreChat.jsx";
import { StarRating } from "../../components/ui/StarRating.jsx";
import { ReviewsList } from "../../components/ReviewsList.jsx";
import { Flag } from "../../components/ui/Flag.jsx";
import { RequestProductButton } from "../../components/RequestProductButton.jsx";
import { Lightbox } from "../../components/ui/Lightbox.jsx";
import { ConfirmModal } from "../../components/ConfirmModal.jsx";
// Bloque 45 (pedido explícito — "en el lugar donde iba la imagen... pon el
// espacio para una imagen estática"): ahora que StoreOffer ya no tiene
// imagen propia (el vendedor no sube nada), este mismo dibujo fijo se
// muestra en TODAS las ofertas de TODAS las tiendas — es puramente
// decorativo, no representa el producto/servicio real de la oferta.
import ofertImage from "../../assets/images/ofert.webp";
// Bloque 166 (pedido explícito — banner de la tienda idéntico entre
// Store.jsx y TableOrder.jsx): extraído a un componente propio, reusado en
// ambos lugares — ver components/StoreHeaderBanner.jsx.
import { StoreHeaderBanner } from "../../components/StoreHeaderBanner.jsx";
import { StoreLoyaltyBanner } from "../../components/StoreLoyaltyBanner.jsx";
import { StoreCatalogFeed } from "../../components/StoreCatalogFeed.jsx";
// Bloque 209 (pedido explícito, con captura de referencia — solo para el
// menú digital, NO para el resto de la tienda): misma tarjeta horizontal
// que usa TableOrder.jsx, reusada acá únicamente en la pestaña "Menú del
// local" (menuProducts) — "Otros productos" y el resto de la página siguen
// con ProductGrid tal cual estaban.
import { DigitalMenuProductCard, DIGITAL_MENU_GRID_CLASS } from "../../components/DigitalMenuProductCard.jsx";
// Bloque 240: la misma tarjeta vertical que el Home y el catálogo.
import { ProductCard, ProductGridSkeleton, PRODUCT_GRID_CLASS } from "../../components/ProductCard.jsx";
import { useSeo } from "../../lib/seo.js";
import { storeSeo } from "../../lib/seoBuilders.js";
import { VISIT_SEED } from "../../lib/visitSeed.js";
import { useZone } from "../../context/LocationContext.jsx";

const MAX_REVIEW_IMAGES = 2;

function discountBadgeLabel(discountCode) {
  if (!discountCode) return "";
  return discountCode.type === "PERCENTAGE" ? `-${Number(discountCode.value)}%` : `-${Number(discountCode.value).toLocaleString("es-CU")} ${discountCode.currency ?? "CUP"}`;
}

// Bloque 52: cuenta regresiva en vivo para ofertas de tienda por tiempo
// limitado — mismo criterio de "reloj que corre solo" que remainingLabel en
// VendorOffers.jsx/OffersSlider.jsx, recalculado 1 vez por minuto.
function useLiveCountdown(expiresAt) {
  const [label, setLabel] = useState(null);
  useEffect(() => {
    if (!expiresAt) {
      setLabel(null);
      return;
    }
    function compute() {
      const ms = new Date(expiresAt).getTime() - Date.now();
      if (ms <= 0) return "Vencida";
      const days = Math.floor(ms / 86400000);
      const hours = Math.floor((ms % 86400000) / 3600000);
      if (days >= 1) return `Vence en ${days}d ${hours}h`;
      const minutes = Math.floor((ms % 3600000) / 60000);
      return `Vence en ${hours}h ${minutes}m`;
    }
    setLabel(compute());
    const id = setInterval(() => setLabel(compute()), 60000);
    return () => clearInterval(id);
  }, [expiresAt]);
  return label;
}

// Bloque 232 (pedido explícito, con imagen de referencia — "las ofertas
// dentro de las tiendas deben verse algo así como esta imagen"): la
// referencia muestra 4 cajitas DÍAS/HRS/MIN/SEG que corren en vivo —
// distinto de useLiveCountdown de arriba (un solo texto, recalculado cada
// minuto), acá se necesitan los 4 números por separado y con precisión de
// segundo real para que se sientan "vivos" como en la referencia.
function useLiveCountdownParts(expiresAt) {
  const [parts, setParts] = useState(null);
  useEffect(() => {
    if (!expiresAt) {
      setParts(null);
      return;
    }
    function compute() {
      const ms = new Date(expiresAt).getTime() - Date.now();
      if (ms <= 0) return null;
      return {
        days: Math.floor(ms / 86400000),
        hours: Math.floor((ms % 86400000) / 3600000),
        minutes: Math.floor((ms % 3600000) / 60000),
        seconds: Math.floor((ms % 60000) / 1000),
      };
    }
    setParts(compute());
    const id = setInterval(() => setParts(compute()), 1000);
    return () => clearInterval(id);
  }, [expiresAt]);
  return parts;
}

// Bloque 231 (pedido explícito, con captura — "no se muestra toda la
// descripción y eso está mal, se debe poder ver toda la descripción o un
// botón para ver la oferta completa responsiva levantada en una ventana en
// medio con estilos modernos"): mismo shell de modal que ya usa el resto
// del panel (`fixed inset-0 ... bg-inverse-surface/40` + `rounded-2xl
// bg-surface-container-lowest`), no uno nuevo — la imagen y el botón de
// código se repiten tal cual la tarjeta, solo que acá la descripción nunca
// se recorta.
function StoreOfferDetailModal({ offer, onClose, onCopyCode }) {
  const countdown = useLiveCountdown(offer.isLimitedTime ? offer.expiresAt : null);
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-inverse-surface/40 p-4"
      onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}
    >
      <div className="max-h-[90vh] w-full max-w-md overflow-y-auto rounded-2xl bg-surface-container-lowest shadow-xl">
        {/* Bloque 45 (pedido explícito — "elimina que a las ofertas dentro
            de la tienda se puedan agregar imágenes, no quiero imágenes en
            esas ofertas"): antes esta cabecera era una foto banner 16:9 con
            degradado encima para que el botón cerrar/badge se leyeran bien
            — sin imagen, es una fila normal. */}
        <div className="flex items-start justify-between gap-3 p-5 pb-0">
          <span className="rounded-full bg-error px-2.5 py-1 text-[11px] font-bold text-white">
            {discountBadgeLabel(offer.discountCode)}
          </span>
          <button onClick={onClose} aria-label="Cerrar" className="flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-full text-outline hover:bg-surface-container">
            <XIcon className="h-4 w-4" />
          </button>
        </div>
        <div className="p-5">
          <div className="font-display text-xl font-extrabold leading-tight text-on-surface">{offer.title}</div>
          {offer.product && <p className="mt-1.5 text-[13px] font-semibold text-on-surface">Descuento solo en {offer.product.name}.</p>}
          {offer.isLimitedTime && countdown && (
            <div className="mt-1.5 flex items-center gap-1.5 text-[12.5px] font-bold text-error">
              <Clock className="h-3.5 w-3.5" /> {countdown}
            </div>
          )}
          {offer.description && <p className="mt-3 whitespace-pre-line text-[13.5px] leading-5 text-on-surface-variant">{offer.description}</p>}
          <button
            onClick={onCopyCode}
            className="mt-5 flex w-full items-center justify-center gap-2 rounded-xl bg-tertiary-accent/10 py-3 text-[13px] font-bold text-tertiary-accent hover:bg-tertiary-accent/15"
          >
            <Tag className="h-4 w-4" /> Código: {offer.discountCode.code} · {discountBadgeLabel(offer.discountCode)}
          </button>
        </div>
      </div>
    </div>
  );
}

// Bloque 232 (pedido explícito, con imagen de referencia — "las ofertas
// dentro de las tiendas deben verse algo así como esta imagen"): banner
// horizontal (foto en caja blanca + título/precio a la izquierda, reloj de
// DÍAS/HRS/MIN/SEG a la derecha) en vez de la tarjeta vertical de antes.
// Tiene más sentido ahora que antes: desde que solo se puede mantener una
// oferta activa por tienda por default (Bloque 232, configurable por el
// admin), esta sección casi siempre muestra 1 sola — un banner ancho la
// jerarquiza mejor que una tarjeta angosta compitiendo en una grilla.
function CountdownBox({ value, label }) {
  return (
    <div className="flex h-14 w-14 flex-shrink-0 flex-col items-center justify-center rounded-xl bg-white/15 sm:h-16 sm:w-16">
      <span className="font-display text-lg font-extrabold text-white sm:text-xl">{String(value).padStart(2, "0")}</span>
      <span className="text-[8.5px] font-bold uppercase tracking-wide text-white/70">{label}</span>
    </div>
  );
}

function StoreOfferCard({ offer, vendorName }) {
  const countdownParts = useLiveCountdownParts(offer.isLimitedTime ? offer.expiresAt : null);
  const [detailOpen, setDetailOpen] = useState(false);

  function handleCopyCode(e) {
    e.stopPropagation();
    copyToClipboard(offer.discountCode.code)
      .then(() => toast.success(`¡Código "${offer.discountCode.code}" copiado!`))
      .catch(() => toast.error("No se pudo copiar el código."));
  }

  return (
    <>
      <div className="relative overflow-hidden rounded-3xl bg-gradient-to-br from-primary to-primary-container p-4 shadow-lg sm:p-5">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:gap-5">
          {/* Bloque 232 (bug real encontrado en vivo — React advertía
              "<button> cannot appear as a descendant of <button>" en la
              consola): el botón de copiar código vive ADENTRO de esta área
              clickeable — un <button> real no puede anidar otro <button>
              (HTML inválido, comportamiento de click impredecible entre
              navegadores). div con role="button" cumple lo mismo
              (clickeable + accesible por teclado) sin esa restricción;
              handleCopyCode ya cortaba la propagación, así que el
              comportamiento visual no cambia en nada. */}
          <div
            role="button"
            tabIndex={0}
            onClick={() => setDetailOpen(true)}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                setDetailOpen(true);
              }
            }}
            title="Ver oferta completa"
            className="flex flex-1 cursor-pointer items-center gap-3.5 text-left sm:gap-4"
          >
            <div className="flex h-[92px] w-[92px] flex-shrink-0 items-center justify-center sm:h-[112px] sm:w-[112px]">
              <img src={ofertImage} alt="" className="h-full w-full object-contain" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 text-[10.5px] font-bold uppercase tracking-wide text-white/70">
                <Zap className="h-3 w-3 fill-secondary text-secondary" /> Oferta de {vendorName}
              </div>
              <div className="mt-0.5 font-display text-[15px] font-extrabold leading-tight text-white sm:text-lg">{offer.title}</div>
              {offer.product && !offer.title.includes(offer.product.name) && <div className="mt-0.5 text-[11.5px] font-bold text-white/90">Solo en {offer.product.name}</div>}
              {offer.description && <p className="mt-0.5 line-clamp-1 text-[11.5px] text-white/75 sm:line-clamp-2">{offer.description}</p>}
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <span className="rounded-full bg-white px-3 py-1 text-[11px] font-bold text-primary">Ver oferta</span>
                <span className="rounded-full bg-error px-2.5 py-1 text-[10.5px] font-bold text-white">{discountBadgeLabel(offer.discountCode)}</span>
                <button
                  type="button"
                  onClick={handleCopyCode}
                  className="flex items-center gap-1 rounded-full border border-white/30 px-2.5 py-1 text-[10.5px] font-bold text-white/90 hover:bg-white/10"
                >
                  <Tag className="h-3 w-3" /> {offer.discountCode.code}
                </button>
              </div>
            </div>
          </div>

          {offer.isLimitedTime && countdownParts && (
            <div className="flex flex-shrink-0 items-center justify-center gap-2 border-t border-white/15 pt-3 sm:justify-end sm:border-t-0 sm:border-l sm:pl-5 sm:pt-0">
              <CountdownBox value={countdownParts.days} label="Días" />
              <CountdownBox value={countdownParts.hours} label="Hrs" />
              <CountdownBox value={countdownParts.minutes} label="Min" />
              <CountdownBox value={countdownParts.seconds} label="Seg" />
            </div>
          )}
        </div>
      </div>

      {detailOpen && <StoreOfferDetailModal offer={offer} onClose={() => setDetailOpen(false)} onCopyCode={handleCopyCode} />}
    </>
  );
}

// Oferta de la tienda en formato compacto: se mezcla entre los productos (StoreCatalogFeed) en vez de apilarse arriba. Una sola
// línea de alto aunque la tienda tenga muchas ofertas; toca para ver el detalle y copia el código con un botón.
function StoreOfferCoupon({ offer, vendorName }) {
  const countdownParts = useLiveCountdownParts(offer.isLimitedTime ? offer.expiresAt : null);
  const [detailOpen, setDetailOpen] = useState(false);
  function handleCopyCode(e) {
    e.stopPropagation();
    copyToClipboard(offer.discountCode.code)
      .then(() => toast.success(`¡Código "${offer.discountCode.code}" copiado!`))
      .catch(() => toast.error("No se pudo copiar el código."));
  }
  return (
    <>
      <div className="flex items-stretch overflow-hidden rounded-2xl bg-[#FFF4DF] text-on-surface">
        <button
          type="button"
          onClick={() => setDetailOpen(true)}
          aria-label={`Ver la oferta: ${offer.title}`}
          className="flex min-w-0 flex-1 items-stretch text-left"
        >
          <span className="flex w-[74px] flex-shrink-0 items-center justify-center bg-secondary-container px-1 text-center font-display text-[17px] font-extrabold leading-tight text-primary">{discountBadgeLabel(offer.discountCode)}</span>
          <span className="min-w-0 px-3 py-2.5">
            <span className="block text-[10px] font-bold uppercase tracking-wide text-[#8A4B00]">Oferta de {vendorName}</span>
            <span className="line-clamp-2 block text-[13px] font-bold leading-snug">{offer.title}</span>
            <span className="mt-0.5 block text-[11.5px] text-[#5B4B2B]">
              Código <b>{offer.discountCode.code}</b>
              {offer.isLimitedTime && countdownParts ? ` · vence en ${countdownParts.days} d ${countdownParts.hours} h` : ""}
            </span>
          </span>
        </button>
        <button type="button" onClick={handleCopyCode} className="flex min-h-11 flex-shrink-0 items-center gap-1 px-3.5 text-[12.5px] font-extrabold text-[#8A4B00] hover:bg-black/5">
          <Tag className="h-3.5 w-3.5" aria-hidden="true" /> Copiar
        </button>
      </div>
      {detailOpen && <StoreOfferDetailModal offer={offer} onClose={() => setDetailOpen(false)} onCopyCode={handleCopyCode} />}
    </>
  );
}

// Oferta de un producto, pegada debajo de su tarjeta: el descuento y el código para copiarlo. Toca para ver el detalle.
function StoreOfferTag({ offer }) {
  const [detailOpen, setDetailOpen] = useState(false);
  function handleCopyCode(e) {
    e.stopPropagation();
    copyToClipboard(offer.discountCode.code)
      .then(() => toast.success(`¡Código "${offer.discountCode.code}" copiado!`))
      .catch(() => toast.error("No se pudo copiar el código."));
  }
  return (
    <>
      {/* Dos filas: el descuento con su código arriba (el código nunca se parte) y el botón de copiar a todo lo ancho abajo. */}
      <div className="flex flex-col gap-1.5 rounded-xl bg-[#FFF4DF] p-2 text-on-surface">
        <button type="button" onClick={() => setDetailOpen(true)} aria-label={`Ver la oferta: ${offer.title}`} className="flex min-h-9 min-w-0 items-center gap-2 text-left">
          <span className="flex-shrink-0 rounded-md bg-secondary-container px-1.5 py-0.5 font-display text-[12px] font-extrabold text-primary">{discountBadgeLabel(offer.discountCode)}</span>
          <span className="min-w-0 flex-1 truncate font-mono text-[12px] font-bold tracking-wide" title={offer.discountCode.code}>{offer.discountCode.code}</span>
        </button>
        <button type="button" onClick={handleCopyCode} aria-label={`Copiar el código ${offer.discountCode.code}`} className="flex min-h-11 items-center justify-center gap-1.5 rounded-lg bg-white text-[12.5px] font-extrabold text-[#8A4B00] hover:bg-white/70">
          <Tag className="h-3.5 w-3.5" aria-hidden="true" /> Copiar código
        </button>
      </div>
      {detailOpen && <StoreOfferDetailModal offer={offer} onClose={() => setDetailOpen(false)} onCopyCode={handleCopyCode} />}
    </>
  );
}

// Bloque 141 (pedido explícito): extraído de la sección "PRODUCTOS" de
// abajo para poder reusarlo cuando una tienda-restaurante separa su menú de
// su catálogo fijo en 2 secciones (ver más abajo, "Productos" splitea en
// menuProducts/catalogProducts cuando corresponde).
// Bloque 240: ya no tiene markup propio — usa la misma ProductCard que el
// Home y el catálogo. `vendor` va por prop porque getVendorBySlug anida los
// productos DENTRO del vendedor (no traen `product.vendor`), y hideVendor
// evita repetir el nombre de la tienda y su ubicación en cada tarjeta.
function ProductGrid({ products, vendor }) {
  return (
    <div className={PRODUCT_GRID_CLASS}>
      {products.map((p) => (
        <ProductCard key={p.id} product={p} vendor={vendor} hideVendor trackSource="store" />
      ))}
    </div>
  );
}

// Estadísticas claras (Bloque 22): promedio + desglose de 5→1 estrellas,
// calculado en el backend sobre reseñas reales (getVendorBySlug ->
// reviewStats) — nunca un número inventado.
function RatingBreakdown({ rating, stats }) {
  if (!stats || stats.total === 0) return null;
  return (
    <div className="mb-6 flex max-w-[720px] flex-col gap-5 rounded-md border border-surface-container-high bg-surface-container-lowest p-5 sm:flex-row sm:items-center">
      <div className="flex flex-shrink-0 flex-col items-center justify-center sm:w-[130px] sm:border-r sm:border-surface-container-high sm:pr-5">
        <div className="font-display text-3xl font-extrabold text-on-surface">{Number(rating).toFixed(1)}</div>
        <div className="my-1">
          <StarRating value={rating} size="h-4 w-4" />
        </div>
        <div className="text-label-sm text-outline">
          {stats.total} reseña{stats.total === 1 ? "" : "s"}
        </div>
      </div>
      <div className="flex-1 space-y-1.5">
        {[5, 4, 3, 2, 1].map((n) => {
          const count = stats.breakdown[n] ?? 0;
          const pct = stats.total ? Math.round((count / stats.total) * 100) : 0;
          return (
            <div key={n} className="flex items-center gap-2.5 text-[12px]">
              <span className="w-9 flex-shrink-0 font-semibold text-on-surface-variant">{n} ★</span>
              <div className="h-2 flex-1 overflow-hidden rounded-full bg-surface-container">
                <div className="h-full rounded-full bg-secondary-container" style={{ width: `${pct}%` }} />
              </div>
              <span className="w-6 flex-shrink-0 text-right text-outline">{count}</span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function imgUrl(path) {
  if (!path) return null;
  return /^https?:\/\//.test(path) ? path : `${api.defaults.baseURL}${path}`;
}

// Mismo umbral que LOW_STOCK_THRESHOLD en ProductCard.jsx/VendorProducts.jsx.
const LOW_STOCK_THRESHOLD = 3;

export default function Store() {
  const { slug } = useParams();
  const navigate = useNavigate();
  const { user } = useAuth();
  const { siteName, reviewDedupHours, maxReviewsPerStorePerPeriod } = usePlatformSettings();
  const queryClient = useQueryClient();
  // Bloque 208 (pedido explícito — "el menú no debe aparecer mezclado con
  // los productos de venta... debe aparecer un botón para cambiar de
  // sección"): antes ambas secciones se apilaban una debajo de la otra en
  // la misma página; ahora es un selector que muestra una sola a la vez.
  // Bloque 210 (pedido explícito — "el menú del local no debe ser visible a
  // la primera, primero deben verse los otros productos"): arranca en
  // "catalogo", no en "menu".
  const [catalogTab, setCatalogTab] = useState("catalogo");
  const [commentText, setCommentText] = useState("");
  const [commentTitle, setCommentTitle] = useState("");
  const [commentRating, setCommentRating] = useState(0);
  const [hoverRating, setHoverRating] = useState(0);
  // Bloque 52: fotos adjuntas al comentario — solo tiendas verificadas cuyo
  // plan las incluye (el selector ni se renderiza si no, ver más abajo).
  const [reviewImages, setReviewImages] = useState([]); // File[]
  // Vista previa de esas fotos. Antes se llamaba a URL.createObjectURL en cada render y nunca se liberaba: cada tecla
  // en el comentario dejaba una URL nueva retenida en memoria. Ahora se crean una vez por cambio de fotos y se liberan al
  // quitar una foto, al publicar o al salir de la página (el estado y el efecto aguantan el doble montaje de StrictMode).
  const [reviewPreviews, setReviewPreviews] = useState([]); // string[]
  useEffect(() => {
    const urls = reviewImages.map((file) => URL.createObjectURL(file));
    setReviewPreviews(urls);
    return () => urls.forEach((url) => URL.revokeObjectURL(url));
  }, [reviewImages]);
  const [lightboxSrc, setLightboxSrc] = useState(null);
  // Bloque 69 (pedido explícito): reportar un comentario — desde la cuenta
  // de cualquier cliente logueado (nunca el propio, ver ReviewsList.jsx).
  const [reportTarget, setReportTarget] = useState(null);
  const [reportReason, setReportReason] = useState("");
  const trackedVisitRef = useRef(null);
  const reviewsRef = useRef(null);

  const { zoneParams, zoneKey, provinceId: zoneProvinceId, loading: zoneLoading } = useZone();
  const { data, isLoading } = useQuery({
    // Clave propia ("store" y la semilla de la visita): el carrito y el pago leen la misma tienda sin semilla, y compartir la
    // clave mezclaría los dos órdenes. Las invalidaciones con ["vendor", slug] la siguen alcanzando.
    queryKey: ["vendor", slug, "store", VISIT_SEED, zoneKey],
    queryFn: async () => (await api.get(`/vendors/${slug}`, { params: { seed: VISIT_SEED, ...zoneParams } })).data.vendor,
  });

  // Las ofertas se revisan aparte, cada 20 segundos y al volver a la pestaña: si la tienda retira o pausa una, deja de verse
  // enseguida (la tienda entera se guarda unos minutos para ir rápido). Mientras esta consulta no responde, valen las de arriba.
  const liveOffers = useQuery({
    queryKey: ["vendor", slug, "live-offers"],
    queryFn: async () => (await api.get(`/vendors/${slug}/offers`)).data.storeOffers,
    enabled: !!data?.id,
    staleTime: 10_000,
    refetchInterval: 20_000,
    refetchOnWindowFocus: true,
  });

  // Secciones por punto de venta (solo con dos o más). Manda la dirección (?punto=, que viaja en el enlace compartido); sin
  // ella se abre en la del lugar del cliente si hay una sola allí. "Todos" (null) muestra cada producto una vez.
  const [searchParams, setSearchParams] = useSearchParams();
  const linkPoint = searchParams.get("punto");
  const sections = data?.salePoints?.length > 1 ? data.salePoints : [];
  const here = sections.filter((p) => zoneProvinceId && p.provinceId === zoneProvinceId);
  const linked = sections.some((p) => p.pointId === linkPoint) ? linkPoint : null;
  const activeSection = linkPoint === ALL_POINTS ? null : linked ?? (here.length === 1 ? here[0].pointId : null);
  const activePoint = sections.find((p) => p.pointId === activeSection) ?? null;
  // El enlace traía un punto que ya no está a la vista (borrado, apagado o sin productos).
  const linkPointGone = !!data && !!linkPoint && linkPoint !== ALL_POINTS && !linked;
  const choosePoint = (pointId) => {
    const next = new URLSearchParams(searchParams);
    if (pointId === undefined) next.delete("punto");
    else next.set("punto", pointId ?? ALL_POINTS);
    setSearchParams(next, { replace: true });
  };
  // Si el cliente cambia de lugar estando en la tienda, la sección vuelve a ser la de su lugar. La primera lectura (al
  // cargar la lista de lugares) no cuenta: el punto del enlace se respeta.
  const zoneSeen = useRef(null);
  useEffect(() => {
    if (zoneLoading) return;
    if (zoneSeen.current !== null && zoneSeen.current !== zoneKey && linkPoint) choosePoint(undefined);
    zoneSeen.current = zoneKey;
  }, [zoneKey, zoneLoading]); // eslint-disable-line react-hooks/exhaustive-deps
  // En el celular la fila de puntos se desliza: el elegido queda a la vista (sin mover la página).
  const sectionsRow = useRef(null);
  useEffect(() => {
    const row = sectionsRow.current;
    const chip = row?.querySelector('[aria-pressed="true"]');
    if (!chip) return;
    const gap = chip.getBoundingClientRect().left - row.getBoundingClientRect().left;
    row.scrollLeft += gap - (row.clientWidth - chip.offsetWidth) / 2;
  }, [activeSection, sections.length]);
  const sectionQuery = useQuery({
    queryKey: ["vendor", slug, "store-point", activeSection, zoneKey, VISIT_SEED],
    queryFn: async () => (await api.get(`/vendors/${data.slug}/products`, { params: { point: activeSection, rankSeed: data.productSeed || undefined, seed: VISIT_SEED, ...zoneParams } })).data,
    enabled: !!activeSection && !!data,
  });

  // "Ver más productos": /vendors/:slug trae la primera página (60). Las siguientes se piden con el productSeed de esa
  // respuesta, para que el orden no cambie entre páginas (ver listVendorProducts en vendors.controller.js).
  const [moreProducts, setMoreProducts] = useState([]);
  const [morePage, setMorePage] = useState(1);
  const [moreHasMore, setMoreHasMore] = useState(null);
  const [moreStatus, setMoreStatus] = useState("idle"); // idle | loading | error
  useEffect(() => {
    setMoreProducts([]);
    setMorePage(1);
    setMoreHasMore(null);
    setMoreStatus("idle");
  }, [data?.id, data?.productSeed, activeSection, zoneKey]);
  const loadMoreProducts = async () => {
    if (!data || moreStatus === "loading") return;
    setMoreStatus("loading");
    try {
      const next = morePage + 1;
      const res = (await api.get(`/vendors/${data.slug}/products`, { params: { page: next, rankSeed: data.productSeed || undefined, seed: VISIT_SEED, point: activeSection || undefined, ...zoneParams } })).data;
      setMoreProducts((prev) => {
        const seen = new Set([...((activeSection ? sectionQuery.data?.products : data.products) ?? []), ...prev].map((p) => p.id));
        return [...prev, ...res.products.filter((p) => !seen.has(p.id))];
      });
      setMorePage(next);
      setMoreHasMore(!!res.hasMore);
      setMoreStatus("idle");
    } catch {
      setMoreStatus("error");
    }
  };

  // Enlace anterior de la tienda (el servidor la encontró igual): la dirección pasa al enlace actual, sin sumar un paso al
  // botón de volver.
  useEffect(() => {
    if (data?.slug && data.slug !== slug) navigate(`/tienda/${data.slug}${window.location.search}${window.location.hash}`, { replace: true });
  }, [data?.slug, slug, navigate]);

  // Visita a la tienda (cualquier visitante, con o sin cuenta) para el resumen semanal de la tienda: una vez por tienda en
  // esta pestaña, igual que las vistas de producto (Product.jsx). Volver a cargar la página no la suma otra vez.
  useEffect(() => {
    if (!data?.id) return;
    const key = `zeudin_store_viewed_${data.id}`;
    try {
      if (sessionStorage.getItem(key)) return;
      sessionStorage.setItem(key, "1");
    } catch {
      /* sin almacenamiento: se cuenta igual */
    }
    api.post(`/vendors/${data.id}/track-view`).catch(() => {});
  }, [data?.id]);

  // Tracking mínimo para "clientes potenciales" del dashboard de vendedor —
  // solo clientes logueados, una vez por visita a la tienda, sin bloquear la
  // UI si falla.
  useEffect(() => {
    if (!data || user?.role !== "CUSTOMER" || trackedVisitRef.current === data.id) return;
    trackedVisitRef.current = data.id;
    api.post(`/vendors/${data.id}/engagement`, { type: "VISIT" }).catch(() => {});
  }, [data, user]);

  const postComment = useMutation({
    mutationFn: async () => {
      const form = new FormData();
      form.append("vendorId", data.id);
      if (commentTitle.trim()) form.append("title", commentTitle.trim());
      form.append("comment", commentText.trim());
      if (commentRating) form.append("rating", String(commentRating));
      reviewImages.forEach((file) => form.append("images", file));
      return (await api.post("/reviews", form, { headers: { "Content-Type": "multipart/form-data" } })).data;
    },
    onSuccess: () => {
      setCommentText("");
      setCommentTitle("");
      setCommentRating(0);
      setReviewImages([]);
      toast.success("¡Comentario publicado!");
      queryClient.invalidateQueries({ queryKey: ["vendor", slug] });
    },
    onError: (err) => toast.error(err.response?.data?.error ?? "No se pudo publicar el comentario."),
  });

  // Bloque 69 (pedido explícito): reportar oculta la reseña de inmediato
  // server-side — el refetch de "vendor" hace que ya no vuelva a aparecer.
  const reportReview = useMutation({
    mutationFn: async () => (await api.post(`/reviews/${reportTarget.id}/report`, { reason: reportReason.trim() || undefined })).data,
    onSuccess: () => {
      toast.success("Comentario reportado. El equipo lo va a revisar.");
      setReportTarget(null);
      setReportReason("");
      queryClient.invalidateQueries({ queryKey: ["vendor", slug] });
    },
    onError: (err) => {
      toast.error(err.response?.data?.error ?? "No se pudo reportar el comentario.");
      setReportTarget(null);
      setReportReason("");
    },
  });

  // Bloque 52: dejar una reseña (con o sin imagen) requiere estar logueado
  // como cliente — antes el input solo se deshabilitaba, ahora redirige a
  // /cuenta con retorno automático a esta misma tienda.
  function goToReviewLogin() {
    navigate(`/cuenta?next=${encodeURIComponent(`/tienda/${slug}#resenas`)}`);
  }

  function handleReviewImageSelect(e) {
    const files = Array.from(e.target.files ?? []);
    e.target.value = "";
    if (files.length === 0) return;
    setReviewImages((prev) => {
      const next = [...prev, ...files].slice(0, MAX_REVIEW_IMAGES);
      if (prev.length + files.length > MAX_REVIEW_IMAGES) {
        toast.error(`Hasta ${MAX_REVIEW_IMAGES} fotos por reseña.`);
      }
      return next;
    });
  }

  function removeReviewImage(index) {
    setReviewImages((prev) => prev.filter((_, i) => i !== index));
  }

  // Bloque 137 (pedido explícito — "cuando se comparte el enlace de una
  // tienda, debe previsualizarse en ese link los datos e imágenes de ESA
  // tienda, y no lo del sitio web en general"): antes copiaba
  // window.location.href tal cual — el link real de la SPA, cuyo
  // Si venimos de /cuenta?next=...#resenas tras loguearnos, llevar la vista
  // directo a la sección de comentarios.
  useEffect(() => {
    if (window.location.hash === "#resenas" && reviewsRef.current) {
      reviewsRef.current.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  }, [data]);

  useSeo(storeSeo(data, siteName), [data?.id, siteName]);

  if (isLoading) return <StorePageSkeleton />;
  if (!data) {
    return (
      <div className="container-app py-14">
        <EmptyState
          icon={StoreIcon}
          title="Tienda no encontrada"
          description="Puede que el enlace esté vencido o la tienda ya no exista."
          action={
            <Link to="/tiendas" className="rounded bg-primary-container px-5 py-2.5 text-label-md font-bold text-white hover:brightness-95">
              Ver todas las tiendas →
            </Link>
          }
        />
      </div>
    );
  }
  // Bloque 64 (regla de visibilidad, independiente de si está verificada):
  // la tienda existe pero no tiene ningún producto publicado — ni perfil
  // completo ni catálogo vacío con apariencia normal, un estado dedicado.
  if (data.hasPublishedProducts === false) {
    return (
      <div className="container-app py-14">
        <EmptyState
          icon={StoreIcon}
          title={`${data.companyName} aún no está disponible`}
          description="Esta tienda todavía no publicó ningún producto. Vuelve a visitarla más adelante."
          action={
            <Link to="/tiendas" className="rounded bg-primary-container px-5 py-2.5 text-label-md font-bold text-white hover:brightness-95">
              Ver todas las tiendas →
            </Link>
          }
        />
      </div>
    );
  }

  const v = liveOffers.data ? { ...data, storeOffers: liveOffers.data } : data;
  // Bloque 23: la grilla principal solo muestra lo que se puede comprar ya
  // mismo — lo agotado se separa en "Próximamente disponibles" más abajo,
  // con botón "Solicitar" en vez de "Agregar al carrito".
  // Bloque 56: "disponible siempre" siempre cae en "disponibles", sin
  // importar lo que tenga guardado en `stock` (no se le lleva seguimiento).
  const firstPage = activeSection ? sectionQuery.data?.products ?? [] : v.products ?? [];
  const allProducts = [...firstPage, ...moreProducts].map((p) => (activeSection ? { ...p, chosenPointId: activeSection } : p));
  const sectionPending = !!activeSection && !sectionQuery.data;
  const canLoadMore = !sectionPending && (moreHasMore ?? (activeSection ? !!sectionQuery.data?.hasMore : !!v.hasMoreProducts));
  const availableProducts = allProducts.filter((p) => p.unlimitedStock || p.stock > 0);
  const outOfStockProducts = allProducts.filter((p) => !p.unlimitedStock && p.stock <= 0);

  // Bloque 141: menú del local (availableForTableMenu, el mismo flag que ya
  // filtra qué se ve al escanear el QR de mesa — ver getTableByToken,
  // tables.controller.js) vs. cualquier otro producto fijo/externo. Splitea
  // en 2 secciones SOLO si la tienda es restaurante Y de verdad tiene AMBAS
  // cosas — si tiene solo una, seguir con la grilla única de siempre evita
  // una sección vacía al lado de otra para la mayoría de las tiendas.
  const menuProducts = availableProducts.filter((p) => p.availableForTableMenu);
  const catalogProducts = availableProducts.filter((p) => !p.availableForTableMenu);
  const isRestaurantWithMixedCatalog = v.isRestaurant && menuProducts.length > 0 && catalogProducts.length > 0;

  return (
    <div>
      <StoreHeaderBanner vendor={v} point={sections.length > 0 ? { id: activeSection, name: activePoint?.name ?? null } : null} />

      {/* HOJA DE CONTENIDO — esquinas superiores redondeadas (pedido
          explícito, con captura: "redondea más las esquinas" — 28px subió a
          40px), superpuesta sobre el "colchón" de color vacío que
          StoreHeaderBanner.jsx reserva de más al final de su último
          elemento visible (ver el comentario largo ahí — el colchón hereda
          el mismo fondo oscuro semitransparente de la franja de stats,
          para que no haya costura de color entre la franja y el colchón).
          -mt-10/rounded-t-[40px]: mismo valor en los 2 lados, siempre en
          sync — si uno cambia, el otro tiene que cambiar igual. Envuelve
          TODO el contenido de acá para abajo (Ofertas, Productos, Países de
          entrega, Comentarios) — un solo fondo, una sola
          curva, no una por sección. */}
      <div className="relative -mt-10 rounded-t-[40px] bg-background">
      {/* Bloque 66 (bug real reportado en vivo — fuga de seguridad): antes
          acá había un link directo a `/mesa/:qrToken` ("Menú de mesa con
          QR") — cualquier visitante de la tienda pública llegaba al pedido
          de mesa sin escanear ningún QR físico. Se quita del todo: el menú
          de mesa solo se alcanza escaneando el QR real o desde el panel del
          vendedor (VendorTables.jsx). El backend tampoco expone más
          `tables`/`qrToken` en este endpoint (ver getVendorBySlug). */}

      {/* OFERTAS DE TIENDA (Bloque 52, reubicada en Bloque 68 — pedido
          explícito: van ARRIBA de los productos, no abajo del todo) —
          distinta de la sección "Ofertas" del Home: esta vive DENTRO de
          cada tienda, solo visible si tiene al menos una StoreOffer activa. */}
      <StoreLoyaltyBanner vendorId={v.id} vendorName={v.companyName} vendorColor={v.color} />

      {/* Las ofertas se mezclan entre los productos (StoreCatalogFeed); solo el restaurante con menú y catálogo separados las conserva arriba. */}
      {isRestaurantWithMixedCatalog && v.storeOffers?.length > 0 && (
        <div className="container-app pt-8">
          <h2 className="mb-1 font-display text-title-lg text-on-surface">Ofertas</h2>
          <p className="mb-5 text-label-sm text-outline">Descuentos exclusivos de {v.companyName}: aplica el código en el carrito.</p>
          {/* Bloque 232: banners horizontales apilados, no una grilla — por
              default solo hay 1 oferta activa a la vez por tienda (el admin
              puede subir ese límite, ver AdminStoreOffers.jsx), así que un
              ancho completo la jerarquiza mejor que competir en columnas. */}
          <div className="flex flex-col gap-4">
            {v.storeOffers.map((offer) => (
              <StoreOfferCard key={offer.id} offer={offer} vendorName={v.companyName} />
            ))}
          </div>
        </div>
      )}

      {linkPointGone && (
        <div className="container-app pt-8">
          <p role="status" className="rounded-xl bg-surface-container px-4 py-3 text-body-md text-on-surface">
            El punto de venta de este enlace no está disponible ahora.{sections.length > 0 ? " Puedes ver los demás puntos de la tienda." : " Estos son los productos de la tienda."}
          </p>
        </div>
      )}

      {sections.length > 0 && (
        <div className="container-app pt-8">
          <p id="secciones-por-punto" className="mb-2 text-label-md font-semibold text-on-surface">Dónde quieres comprar</p>
          <div ref={sectionsRow} role="group" aria-labelledby="secciones-por-punto" className="flex gap-2 overflow-x-auto pb-1">
            {[{ pointId: null, name: "Todos" }, ...sections].map((p) => (
              <button
                key={p.pointId ?? "todos"}
                type="button"
                aria-pressed={activeSection === p.pointId}
                onClick={() => choosePoint(p.pointId)}
                className={`min-h-11 flex-shrink-0 whitespace-nowrap rounded-full border px-4 text-label-md font-bold transition-colors ${
                  activeSection === p.pointId ? "border-primary bg-primary text-on-primary" : "border-outline-variant bg-surface-container-lowest text-on-surface hover:bg-surface-container"
                }`}
              >
                {p.name}{p.pointId ? ` (${p.productCount})` : ""}
              </button>
            ))}
          </div>
        </div>
      )}

      {sectionPending ? (
        <div className="container-app pt-8">
          {sectionQuery.isError ? (
            <div className="flex flex-col items-start gap-2">
              <p role="alert" className="text-body-md text-error">No se pudieron cargar los productos de este punto.</p>
              <button type="button" onClick={() => sectionQuery.refetch()} className="min-h-11 rounded-lg border border-outline-variant px-4 text-label-md font-semibold">Reintentar</button>
            </div>
          ) : (
            <ProductGridSkeleton />
          )}
        </div>
      ) : (
      <>
      {/* PRODUCTOS — Bloque 141/208 (pedido explícito: secciones distintas
          para el menú de mesa (availableForTableMenu) y el catálogo fijo,
          SIN mezclarlos — Bloque 208 lo pasa de 2 secciones apiladas a un
          selector, así el cliente ve una sola grilla a la vez. Solo aplica
          si la tienda es restaurante Y de verdad tiene una mezcla real de
          las 2 (si tiene nada más que una, sería un selector con una sola
          opción real — se muestra como antes, una sola grilla). */}
      {isRestaurantWithMixedCatalog ? (
        <div className="container-app pt-8">
          <div className="mb-5 inline-flex rounded-full border border-surface-container-high bg-surface-container-lowest p-1">
            {/* Bloque 210 (pedido explícito): "Otros productos" pasa a
                llamarse "Productos de la tienda", y va primero (izquierda) —
                "Menú del local" queda segundo (derecha). */}
            <button
              onClick={() => setCatalogTab("catalogo")}
              className={`rounded-full px-4 py-2 text-label-md font-bold transition-colors ${
                catalogTab === "catalogo" ? "bg-primary text-on-primary" : "text-on-surface-variant"
              }`}
            >
              Productos de la tienda
            </button>
            <button
              onClick={() => setCatalogTab("menu")}
              className={`rounded-full px-4 py-2 text-label-md font-bold transition-colors ${
                catalogTab === "menu" ? "bg-primary text-on-primary" : "text-on-surface-variant"
              }`}
            >
              Menú del local
            </button>
          </div>
          {catalogTab === "menu" ? (
            <>
              <p className="mb-5 text-label-sm text-outline">Para comer en el local o pedir por aquí mismo.</p>
              <div className={DIGITAL_MENU_GRID_CLASS}>
                {menuProducts.map((p) => (
                  <DigitalMenuProductCard
                    key={p.id}
                    to={`/producto/${v.slug}/${p.slug}`}
                    image={p.images?.[0] ? imgUrl(p.images[0]) : null}
                    imageAlt={p.name}
                    name={p.name}
                    description={p.description}
                    rating={Number(p.rating)}
                    reviewCount={p.reviewCount}
                    badge={
                      !p.unlimitedStock && p.stock <= LOW_STOCK_THRESHOLD ? (
                        <span className="flex-shrink-0 rounded-full bg-secondary/10 px-2 py-0.5 text-[10px] font-bold text-secondary">
                          ¡Últimas {p.stock}!
                        </span>
                      ) : null
                    }
                    price={formatPrice(p.price, p.currency)}
                    // Precio anterior solo si de verdad es mayor que el actual (un dato mal cargado daba "-0 %" o un descuento negativo).
                    oldPrice={Number(p.oldPrice) > Number(p.price) ? formatPrice(p.oldPrice, p.currency) : null}
                    discountPercent={Number(p.oldPrice) > Number(p.price) && Math.round(100 - (Number(p.price) / Number(p.oldPrice)) * 100) > 0 ? Math.round(100 - (Number(p.price) / Number(p.oldPrice)) * 100) : null}
                    action={
                      <div onClick={(e) => { e.preventDefault(); e.stopPropagation(); }} onMouseDown={(e) => e.stopPropagation()}>
                        <AddToCartControl product={{ ...p, vendorId: v.id, vendor: v }} size="sm" variant="circle" />
                      </div>
                    }
                  />
                ))}
              </div>
            </>
          ) : (
            <>
              <p className="mb-5 text-label-sm text-outline">Catálogo aparte del menú del local.</p>
              <ProductGrid products={catalogProducts} vendor={v} />
            </>
          )}
        </div>
      ) : (
        <div className="container-app pt-8">
          <h2 className="mb-5 font-display text-title-lg text-on-surface">Productos de {v.companyName}</h2>
          {availableProducts.length ? (
            <StoreCatalogFeed products={availableProducts} vendor={v} offers={v.storeOffers ?? []} OfferCoupon={StoreOfferCoupon} OfferTag={StoreOfferTag} />
          ) : (
            <p className="text-body-md text-on-surface-variant">
              {outOfStockProducts.length
                ? "Todos los productos de esta tienda están agotados por ahora. Mira “Próximamente disponibles” más abajo."
                : "Esta tienda todavía no publicó productos."}
            </p>
          )}
        </div>
      )}

      {canLoadMore && (
        <div className="container-app flex flex-col items-center gap-2 pt-6">
          {moreStatus === "error" && (
            <p role="alert" className="text-body-md text-error">
              No se pudieron cargar más productos.
            </p>
          )}
          <button
            type="button"
            onClick={loadMoreProducts}
            disabled={moreStatus === "loading"}
            className="min-h-11 rounded-lg border border-outline-variant bg-surface-container-lowest px-5 text-label-md font-semibold text-on-surface hover:bg-surface-container disabled:opacity-60"
          >
            {moreStatus === "loading" ? "Cargando..." : moreStatus === "error" ? "Reintentar" : "Ver más productos"}
          </button>
        </div>
      )}

      </>
      )}

      {/* PRÓXIMAMENTE DISPONIBLES (Bloque 23) — productos sin stock, con
          botón "Solicitar" en vez de "Agregar al carrito". */}
      {outOfStockProducts.length > 0 && (
        <div className="container-app pt-11">
          <h2 className="mb-1 font-display text-title-lg text-on-surface">Próximamente disponibles</h2>
          <p className="mb-5 text-label-sm text-outline">Sin stock por ahora. Solicítalos y le avisamos a la tienda que te interesan.</p>
          <div className={PRODUCT_GRID_CLASS}>
            {outOfStockProducts.map((p) => (
              <ProductCard
                key={p.id}
                product={p}
                vendor={v}
                hideVendor
                trackSource="store"
                action={<RequestProductButton productId={p.id} size="sm" />}
              />
            ))}
          </div>
        </div>
      )}

      {/* FORMAS DE PAGO (Bloque 14 — informativo, ZeuDin no procesa nada) */}
      {v.acceptedPaymentMethods?.length > 0 && (
        <div className="container-app pt-11">
          <h2 className="mb-1 font-display text-title-lg text-on-surface">Formas de pago que acepta esta tienda</h2>
          <p className="mb-4 flex items-start gap-1.5 text-label-sm text-outline">
            <ShieldAlert className="mt-0.5 h-3.5 w-3.5 flex-shrink-0 text-tertiary-accent" />
            Coordinas el pago directo con {v.companyName}. {siteName} no cobra ni interviene en la transacción.
          </p>
          <div className="flex flex-wrap gap-2.5">
            {v.acceptedPaymentMethods.map((methodId) => {
              const method = resolvePaymentMethod(methodId);
              const Icon = method.icon;
              return (
                <span
                  key={methodId}
                  className="flex items-center gap-1.5 rounded-full border border-surface-container-high bg-surface-container-lowest px-3.5 py-2 text-[12.5px] font-semibold text-on-surface-variant"
                >
                  <Icon className="h-3.5 w-3.5 text-tertiary-accent" /> {method.label}
                </span>
              );
            })}
          </div>
        </div>
      )}

      {/* PAÍSES DE ENTREGA (Bloque 19) — además de Cuba, a qué otros países
          declaró esta tienda que entrega. */}
      {v.deliveryCountries?.length > 0 && (
        <div className="container-app pt-11">
          <h2 className="mb-1 font-display text-title-lg text-on-surface">Países de entrega</h2>
          <p className="mb-4 text-label-sm text-outline">Además de Cuba, {v.companyName} declara que entrega a:</p>
          <div className="flex flex-wrap gap-2.5">
            {v.deliveryCountries.map((dc) => (
              <span
                key={dc.id}
                className="flex items-center gap-2 rounded-full border border-surface-container-high bg-surface-container-lowest px-3.5 py-2 text-[13px] font-semibold text-on-surface-variant"
              >
                {dc.country?.code ? <Flag code={dc.country.code} /> : <Globe className="h-4 w-4 flex-shrink-0 text-outline" aria-hidden="true" />}
                {dc.country?.name}
              </span>
            ))}
          </div>
        </div>
      )}

      <section id="condiciones" aria-labelledby="condiciones-tienda" className="container-app pt-11">
        <h2 id="condiciones-tienda" className="mb-4 font-display text-title-lg text-on-surface">Entregas, devoluciones y garantía</h2>
        <div className="max-w-[720px]">
          <StorePolicyList policy={v} storeName={v.companyName} />
        </div>
      </section>

      {/* Programa de agentes de ventas: la solicitud llega a esta tienda (la página del programa lee ?tienda=). */}
      {v.acceptsAgents !== false && (
        <div className="container-app pt-9">
          <div className="flex flex-col items-start justify-between gap-2.5 rounded-xl border border-surface-container-high bg-surface-container-lowest px-4 py-3 sm:flex-row sm:items-center">
            <div className="min-w-0">
              <p className="text-[14px] font-bold text-on-surface">¿Quieres vender para {v.companyName}?</p>
              <p className="mt-0.5 text-[12.5px] text-on-surface-variant">Únete a su programa de agentes de ventas y cobra una comisión por cada venta.</p>
            </div>
            <Link
              to={`/agentes-de-ventas?tienda=${v.slug}`}
              className="inline-flex min-h-9 flex-shrink-0 items-center justify-center rounded-lg bg-primary px-3.5 text-[12.5px] font-bold text-white transition-colors hover:bg-primary-container"
            >
              Ser agente de {v.companyName}
            </Link>
          </div>
        </div>
      )}

      {/* COMENTARIOS */}
      <div ref={reviewsRef} id="resenas" className="container-app pb-16 pt-11">
        <h2 className="mb-1 font-display text-title-lg text-on-surface">Comentarios de compradores</h2>
        <p className="mb-5 text-label-sm text-outline">
          Públicos y visibles para todos. Solo compradores registrados pueden comentar:{" "}
          {describeReviewLimit(reviewDedupHours, maxReviewsPerStorePerPeriod, "tienda")}.
        </p>

        <RatingBreakdown rating={v.rating} stats={v.reviewStats} />

        <div className="mb-6 max-w-[720px] rounded-md border border-surface-container-high bg-surface-container-lowest p-4">
          {user && (
            <div className="mb-2.5 flex items-center gap-2.5">
              <span className="text-label-sm text-on-surface-variant">Tu calificación (opcional):</span>
              <div className="flex gap-0.5" onMouseLeave={() => setHoverRating(0)}>
                {[1, 2, 3, 4, 5].map((n) => (
                  <button key={n} type="button" onClick={() => setCommentRating(n === commentRating ? 0 : n)} onMouseEnter={() => setHoverRating(n)}>
                    <Star
                      className={`h-5 w-5 ${
                        n <= (hoverRating || commentRating) ? "fill-secondary-container text-secondary-container" : "fill-none text-outline-variant"
                      }`}
                    />
                  </button>
                ))}
              </div>
            </div>
          )}
          {user && (
            <input
              value={commentTitle}
              onChange={(e) => setCommentTitle(e.target.value.slice(0, 40))}
              maxLength={40}
              placeholder="Título corto (opcional)"
              aria-label="Título de tu comentario (opcional)"
              className="mb-2.5 h-11 w-full rounded border border-outline-variant bg-surface-container-lowest px-3.5 text-body-md outline-none"
            />
          )}
          <div className="flex gap-2.5">
            <input
              value={commentText}
              onChange={(e) => setCommentText(e.target.value)}
              onFocus={() => {
                if (!user) goToReviewLogin();
              }}
              placeholder={user ? "Escribe un comentario..." : "Inicia sesión para comentar"}
              className="h-11 min-w-0 flex-1 rounded border border-outline-variant bg-surface-container-lowest px-3.5 text-body-md outline-none"
            />
            <button
              onClick={() => {
                if (!user) return goToReviewLogin();
                if (commentText.trim()) postComment.mutate();
              }}
              disabled={(user && !commentText.trim()) || postComment.isPending}
              className="rounded bg-primary-container px-5 text-label-md font-bold text-white disabled:opacity-50"
            >
              Publicar
            </button>
          </div>

          {/* Bloque 52: fotos en la reseña — solo tiendas VERIFICADAS. En
              tiendas no verificadas el formulario sigue igual que antes, sin
              esta opción. Además el plan de la tienda tiene que incluir
              allowReviewPhotos: el servidor lo exige (reviews.controller) y,
              sin esto, el cliente elegía las fotos, escribía y recién al
              publicar recibía un 403. reviewPhotosAllowed lo calcula el
              servidor (insignia + plan); si todavía no viene, se mantiene la
              regla de antes (solo verificada). */}
          {user && (v.reviewPhotosAllowed ?? v.isVerified) && (
            <div className="mt-3 border-t border-surface-container-high pt-3">
              <div className="flex flex-wrap items-center gap-3">
                {reviewPreviews.map((src, i) => (
                  // El recorte (overflow-hidden) va en un envoltorio aparte para que el área táctil invisible del botón
                  // (before:, 44x44px) pueda salir de la miniatura de 56px: el círculo visible sigue siendo de 16px.
                  // Esa área sale 12px por arriba y por la derecha; por eso la separación es gap-3 (12px) y no pisa
                  // la miniatura ni el botón "Foto" de al lado.
                  <div key={src} className="relative h-14 w-14 flex-shrink-0">
                    <div className="h-full w-full overflow-hidden rounded-lg border border-outline-variant">
                      <img src={src} alt="" className="h-full w-full object-cover" />
                    </div>
                    <button
                      type="button"
                      aria-label="Quitar foto"
                      onClick={() => removeReviewImage(i)}
                      className="absolute right-0.5 top-0.5 rounded-full bg-black/60 p-0.5 text-white before:absolute before:-inset-[14px] before:content-[''] hover:bg-black/80"
                    >
                      <XIcon className="h-3 w-3" aria-hidden="true" />
                    </button>
                  </div>
                ))}
                {reviewImages.length < MAX_REVIEW_IMAGES && (
                  <label className="flex h-14 w-14 flex-shrink-0 cursor-pointer flex-col items-center justify-center gap-0.5 rounded-lg border border-dashed border-outline-variant text-outline hover:bg-surface-container">
                    <Camera className="h-4 w-4" />
                    <span className="text-[9px] font-semibold">Foto</span>
                    <input type="file" accept="image/jpeg,image/png,image/webp" multiple className="hidden" onChange={handleReviewImageSelect} />
                  </label>
                )}
              </div>
              <p className="mt-1.5 text-[11px] text-outline">Hasta {MAX_REVIEW_IMAGES} fotos reales tuyas del producto/pedido (opcional).</p>
            </div>
          )}
        </div>

        <ReviewsList
          reviews={v.reviews}
          vendorName={v.companyName}
          vendorSlug={v.slug}
          showContext
          onImageClick={(src) => setLightboxSrc(src)}
          currentUserId={user?.id}
          onReportClick={(review) => (user ? setReportTarget(review) : goToReviewLogin())}
        />
      </div>
      </div>

      {/* Bloque 25: aiAvailable = Gemini o Groq activo/configurado en
          AdminIntegrations — sin ninguno de los dos, el widget ni se monta
          (en vez de mostrar un botón que solo lleva a un error). */}
      {v.isVerified && v.aiAvailable && <GatedStoreChat vendor={v} />}

      <Lightbox src={lightboxSrc} onClose={() => setLightboxSrc(null)} />

      <ConfirmModal
        open={!!reportTarget}
        title="¿Reportar este comentario?"
        message={`El equipo de ${siteName} lo revisa antes de decidir. Mientras tanto deja de mostrarse.`}
        confirmLabel={reportReview.isPending ? "Reportando..." : "Reportar"}
        danger
        onConfirm={() => reportReview.mutate()}
        onCancel={() => {
          setReportTarget(null);
          setReportReason("");
        }}
      >
        <textarea
          value={reportReason}
          onChange={(e) => setReportReason(e.target.value)}
          placeholder="Motivo (opcional)..."
          rows={3}
          className="w-full rounded-lg border border-outline-variant bg-surface-container-lowest p-3 text-[13px] outline-none focus:border-tertiary-accent"
        />
      </ConfirmModal>
    </div>
  );
}

// Esqueleto de la tienda: la franja de color de arriba (StoreHeaderBanner) con logo redondo, nombre, etiquetas y descripción,
// y debajo la hoja redondeada con las pestañas y la grilla de productos, con las mismas medidas de la página cargada.
function StorePageSkeleton() {
  const onDark = { baseColor: "rgba(255,255,255,0.12)", highlightColor: "rgba(255,255,255,0.24)" };
  return (
    <SkeletonGroup label="Cargando tienda">
      <div className="-mt-[76px] bg-primary pt-[76px]" aria-hidden="true">
        <div className="container-app flex flex-col gap-4 pb-5 pt-5 sm:pt-6">
          <div className="flex items-center gap-3.5 sm:gap-5">
            <div className="h-[68px] w-[68px] flex-shrink-0 sm:h-[92px] sm:w-[92px]">
              <Skeleton circle height="100%" containerClassName="block h-full leading-none" {...onDark} />
            </div>
            <div className="min-w-0 flex-1">
              <Skeleton width="55%" height={26} {...onDark} />
              <div className="mt-2 flex gap-1.5">
                <Skeleton width={80} height={20} borderRadius={999} {...onDark} />
                <Skeleton width={96} height={20} borderRadius={999} {...onDark} />
              </div>
            </div>
          </div>
          <div className="max-w-[680px] sm:ml-[112px]">
            <Skeleton count={2} height={13} {...onDark} />
          </div>
        </div>
        <div className="h-10" />
      </div>
      <div className="relative -mt-10 rounded-t-[40px] bg-background" aria-hidden="true">
        <div className="container-app pt-8">
          <Skeleton width={220} height={42} borderRadius={999} className="mb-5" />
          <ProductGridSkeleton count={10} hideVendor />
        </div>
      </div>
    </SkeletonGroup>
  );
}
