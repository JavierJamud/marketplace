import { useQuery } from "@tanstack/react-query";
import { api } from "./api.js";
// Bloque 46 (pedido explícito — "vamos a eliminar esta parte del panel de
// admin de configuración y el logo lo cargaremos automáticamente desde la
// carpeta frontend, src, assets, images"): el logo de la PLATAFORMA (no el
// de cada tienda, ese sigue siendo Vendor.logoUrl, editable por el vendedor
// — sin cambios) deja de ser un archivo subido/link pegado desde Admin →
// Marca. Motivo real, no solo de comodidad: el logo subido se guardaba en
// SiteSettings.logoUrl y el propio backend tenía que volver a descargárselo
// a sí mismo por HTTP para incrustarlo en cada correo (ver antes
// inlineIfSmall() en templates/_shared.js) — ese fetch fallaba en silencio
// apenas el backend no podía alcanzarse a sí mismo por esa URL (típico en
// producción sin BACKEND_URL público todavía), y el correo caía al círculo
// con la inicial en vez del logo real, aunque estuviera bien configurado en
// Admin. Un asset estático empaquetado con el código nunca depende de una
// descarga en runtime — ni acá ni en el backend (ver _shared.js, que ahora
// lee el mismo archivo directo del disco).
import logo from "../assets/images/logo.png";

// Bloque 212 (pedido explícito, bug real reportado en vivo — el fallback
// decía "ZeuDin", la marca de la empresa de desarrollo de software del
// dueño, nunca el nombre de esta plataforma): "Baznova" es el nombre real
// configurado en SiteSettings — esto solo se ve en el instante antes de que
// la primera respuesta de /settings llegue, o si falla del todo.
const DEFAULT_SITE_NAME = "Baznova";

// Bloque 49: nombre y logo de la plataforma — antes "ZeuDin" hardcodeado en
// decenas de archivos, ahora vienen de SiteSettings (editable sin redeploy
// desde "Marca de la plataforma" en el admin). Mismo queryKey ["site-settings"]
// que ya usan AdminLocations/AdminSubscriptions/VendorVerification/etc., así
// que react-query comparte una sola copia en caché en vez de pedir /settings
// una vez por componente. El default acá solo cubre el instante antes de que
// la primera respuesta llegue (o un fallo de red) — no es una marca fija.
export function usePlatformSettings() {
  const { data, isLoading, isError } = useQuery({
    queryKey: ["site-settings"],
    queryFn: async () => (await api.get("/settings")).data.settings,
    staleTime: 5 * 60 * 1000,
  });
  const plans = data?.plans ?? [];
  const planNames = Object.fromEntries(plans.map((p) => [p.planType, p.displayName]));
  const defaultPlan = plans.find((p) => p.isDefault) ?? null;
  const trialPlan = plans.find((p) => p.isTrialPlan) ?? null;
  return {
    siteName: data?.siteName || DEFAULT_SITE_NAME,
    // Si el admin apagó la PWA no se ofrece instalar la app (botones del footer).
    pwaEnabled: data ? data.pwaEnabled !== false : false,
    // Bloque 290: zona horaria de la plataforma, para el saludo y la hora de los paneles.
    timezone: data?.timezone || null,
    // Bloque 294: tope de mesas por plan ({ CLAVE: 10, OTRA_CLAVE: null }); null = sin tope.
    maxTablesByPlan: data?.maxTablesByPlan ?? {},
    // Días de la prueba gratis (los configura el admin en Suscripciones).
    trialDays: data?.trialDays ?? 30,
    // Sin plan gratis: registro corto y pago antes de publicar. Lo enciende el admin en Activaciones.
    requirePaymentToActivate: data?.requirePaymentToActivate === true,
    activationReviewHours: data?.activationReviewHours ?? 24,
    // Planes: antes había 4 claves fijas con su nombre escrito acá ("Básico", "Premium"...) y un plan creado desde el admin
    // no tenía nombre. Ahora todo sale de la base: `plans` son las filas de /settings: completas para los públicos, el por
    // defecto, el de prueba y el plan propio de la tienda (todos para el admin); los demás ocultos llegan en versión mínima
    // (nombre y banderas) o no llegan sin sesión. /settings/plans solo trae los públicos.
    // `planNames` es { clave: nombre } y el plan por defecto y el de la prueba se reconocen por su bandera (isDefault,
    // isTrialPlan), nunca por su clave. Mientras /settings no responde, planNames está vacío y los nombres son null.
    plans,
    // Estado de la consulta, para que una pantalla distinga "cargando" y "falló" de "no hay planes".
    plansLoading: isLoading,
    plansError: isError,
    planNames,
    defaultPlanKey: defaultPlan?.planType ?? null,
    defaultPlanName: defaultPlan?.displayName ?? null,
    trialPlanKey: trialPlan?.planType ?? null,
    trialPlanName: trialPlan?.displayName ?? null,
    logoUrl: logo,
    // Bloque 75: número crudo (E.164) para el botón "Contactar soporte" del
    // vendedor bloqueado/suspendido — null si el admin nunca lo cargó.
    supportWhatsapp: data?.supportWhatsapp || null,
    // Bloque 223: mismos 3 links que ya usaba SOLO la fila de íconos del
    // pie de los correos (ver emailShell() en backend/_shared.js) — el
    // backend ya los devolvía en GET /settings, pero ningún componente del
    // sitio los pedía todavía. null si el admin nunca los cargó en Marca →
    // Redes sociales (el Footer los oculta uno por uno si vienen vacíos,
    // nunca un ícono que apunte a ningún lado).
    whatsappUrl: data?.whatsappUrl || null,
    instagramUrl: data?.instagramUrl || null,
    facebookUrl: data?.facebookUrl || null,
    // Bloque 118: política de comentarios/reseñas configurable desde el
    // admin (AdminReviews.jsx) — Product.jsx/Store.jsx la usan para mostrar
    // el texto real del límite en vez de un "1 por día" fijo que se
    // desactualiza si el admin lo cambia. Defaults = mismo comportamiento
    // de siempre (24h, 1 por producto, 1 por tienda) mientras no llega la
    // primera respuesta real.
    reviewDedupHours: data?.reviewDedupHours ?? 24,
    maxReviewsPerProductPerPeriod: data?.maxReviewsPerProductPerPeriod ?? 1,
    maxReviewsPerStorePerPeriod: data?.maxReviewsPerStorePerPeriod ?? 1,
  };
}
