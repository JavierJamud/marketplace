import { orderIsAtPoint, ownOrdersAgentId, staffPointOfRequest } from "../lib/staffPoint.js";
import { getActivationSettings, awaitingVendorData } from "../services/activation.service.js";
import { presentProducts, priceWhere, vendorPlaceWhere, zoneFromQuery } from "../lib/salePointPublic.js";
import { storeProductsWhere, storeSections } from "../lib/storeSections.js";
import { logVendorLifecycle, LIFECYCLE_ACTIONS } from "../lib/vendorLifecycle.js";
import { emailTakenInRealm } from "../lib/accountRealm.js";
import { assertVendorUnique, findVendorConflicts } from "../services/vendorUniqueness.service.js";
import { assertNotBlacklisted, findBlacklisted } from "../lib/blacklist.js";
import { Prisma } from "@prisma/client";
import { normalizeSocialLinks } from "../lib/socialLinks.js";
import { ratingSummary, ratingScore } from "../lib/ratings.js";
import { fixedShippingError } from "../lib/shipping.js";
import { touchStoreVisit } from "../services/loyalty.service.js";
import { toPublicVendor } from "../lib/publicVendor.js";
import { PUBLIC_REVIEW_SELECT } from "../lib/publicReview.js";
import { z } from "zod";
import { unlink, readFile } from "node:fs/promises";
import { deleteUploadedImages, brandingLogoDiskPath, BRANDING_LOGO_PATTERN } from "../lib/uploadFiles.js";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { KYC_UPLOAD_DIR } from "./verification.controller.js";
import { activeCodes, allCodes, assertActiveCurrency, assertActiveCheckoutPayments } from "../lib/catalog.js";
import { prisma } from "../lib/prisma.js";
import { MAX_POLICY_DAYS } from "../lib/storePolicy.js";
import { AppError } from "../utils/AppError.js";
import { emailField } from "../utils/emailField.js";
import { vendorZoneWhere } from "../lib/vendorZone.js";
import { syncVendorProvinceZone, countVendorProvinces } from "../services/vendorZoneSync.service.js";
import { resolveVendorSlug } from "../lib/vendorSlug.js";
import { normalizeUsername, suggestUsername, usernameTaken, usernameFormatError } from "../lib/username.js";
import { resolveMyVendor } from "../utils/resolveVendor.js";
import { getVendorInsights } from "../services/vendorInsights.service.js";
import { searchVendorPanel } from "../services/vendorSearch.service.js";
import { isVendorOpenNow } from "../services/schedule.service.js";
import { isAIAvailable } from "../lib/ai.js";
import { getBrandSettings, getTrialDays } from "./settings.controller.js";
import { expireStaleStoreOffers, storeOfferSummarySelect } from "./storeOffers.controller.js";
import { filterVisibleStoreOffers, publicStoreOfferWhere } from "../lib/storeOfferVisibility.js";
import { productPriceTiersInclude, expireNewBadges, attachBestSellerFlag } from "./products.controller.js";
import { rawSalesSeries, fillSeriesGaps, salesSeriesSchema, resolveSeriesRange } from "../lib/salesSeries.js";
import { withComputedVendorFields, withComputedVendorFieldsList, transitionVendorVerification } from "../services/vendorVerification.service.js";
import { cancelStripeSubscription, scheduleStripeSubscriptionCancellation } from "../lib/stripe.js";
import { logActivity, actorRoleForVendorAction } from "../lib/activityLog.js";
import { assertVendorLocationComplete, needsAddress } from "../services/registrationLocation.service.js";
import { recordLocationSuggestions } from "../services/locationSuggestions.service.js";
import { notifyAdminActionNeeded } from "../lib/adminNotify.js";
import { getPlanConfig, getPlanLimit, isPremiumActive, assertPlanAllows, planAllows, planFeaturesOf, getDefaultPlanKey, getTrialPlanKey, planDisplayName, recordPlanChange, PLAN_KEY_PATTERN } from "../lib/planConfig.js";
import { applyPlanDowngrade } from "../services/planDowngrade.service.js";
import { plansOffering, plansSentence } from "../lib/planUpsell.js";
import { getOrGenerateVendorDailyTips } from "../services/vendorDailyTips.service.js";
import { getTrialChecklist, maybeAutoActivateTrial, hasHadPremium } from "../services/trialEligibility.service.js";
import { LOW_STOCK_THRESHOLD } from "../constants/inventory.js";
import { lowButSellingWhere, placesOf, PLACES_SELECT } from "../lib/stockAlerts.js";
import { completenessScore, rankFeaturedProducts, rotationSeed, pageRankSeed } from "../lib/productRanking.js";
import { toPublicProduct } from "../lib/publicProduct.js";
import { loadRankingSignals } from "../services/productRankingSignals.service.js";
import { bumpVendorStat, isBotRequest } from "../lib/vendorDailyStats.js";
import { notifyAdminsNewVendor } from "../services/adminReports.service.js";
import { sendVendorAccessGuideEmail } from "../lib/email.js";
import { assertSupportVendorChanges, withoutEmptyProtected } from "../lib/supportAccess.js";
import { OWNER_ONLY_NOTIFICATION_TYPES } from "../lib/staffSupervision.js";

// E.164 laxo (+5355512345) — el frontend siempre arma el string completo con
// PhoneInput/toE164(), esto es solo una validación de forma del lado servidor.
const E164_REGEX = /^\+\d{7,15}$/;

const __dirname = dirname(fileURLToPath(import.meta.url));
export const VENDOR_AI_DOC_DIR = join(__dirname, "..", "..", "uploads", "vendor-ai-docs");
// Bloque 133 (pedido explícito): logo/portada que el vendedor sube para SU
// PROPIA tienda (distinto de logoUrl de SiteSettings — esa es la marca de
// la plataforma entera, ver settings.controller.js). Mismo criterio de
// carpeta que VENDOR_AI_DOC_DIR de arriba.
export const VENDOR_BRANDING_DIR = join(__dirname, "..", "..", "uploads", "vendor-branding");

// Moneda de la tienda o de su envío: solo las que el admin tiene activas (lib/catalog.js).
const assertCurrencyAllowed = (currency) => assertActiveCurrency(currency);

// Bloque 171 (pedido explícito — "al crear una cuenta se debe ingresar los
// horarios de la tienda... si hay varios horarios un mismo día"): mismo
// schema que usa updateSchedule (Configuración) — un día puede traer varios
// tramos (ej. 9-12 y 2-6, con cierre de mediodía), o ninguno si isClosed.
// Se define acá arriba (no solo cerca de updateSchedule) porque
// createVendor también lo necesita, para pedir el horario YA en el
// registro, no como un paso aparte después.
const scheduleRangeSchema = z.object({
  opensAt: z.string().regex(/^\d{2}:\d{2}$/, "Hora inválida."),
  closesAt: z.string().regex(/^\d{2}:\d{2}$/, "Hora inválida."),
});
const scheduleDaySchema = z.object({
  dayOfWeek: z.number().int().min(0).max(6),
  isClosed: z.boolean().default(false),
  ranges: z.array(scheduleRangeSchema).default([]),
});
const scheduleSchema = z.object({ days: z.array(scheduleDaySchema).length(7) });

// Aplana "un día con N tramos" a filas planas de VendorSchedule — un día
// cerrado (o sin ningún tramo real cargado) se guarda como UNA fila
// isClosed:true con horas de relleno (nunca se leen, isVendorOpenNow las
// ignora por completo en cuanto ve isClosed:true).
function flattenScheduleDays(days) {
  const rows = [];
  for (const d of days) {
    if (d.isClosed || d.ranges.length === 0) {
      rows.push({ dayOfWeek: d.dayOfWeek, opensAt: "00:00", closesAt: "00:00", isClosed: true });
    } else {
      for (const r of d.ranges) {
        rows.push({ dayOfWeek: d.dayOfWeek, opensAt: r.opensAt, closesAt: r.closesAt, isClosed: false });
      }
    }
  }
  return rows;
}

// Tope técnico del número de mesas, igual en todos los planes (el del plan, maxTables, decide cuántas se usan: ver
// lib/tableQuota.js). Sin este máximo nada frenaba un tableCount enorme, y createVendor/updateMyVendor crean una fila Table por mesa de una sola vez: 1.000.000 saturaba la base.
const MAX_TABLE_COUNT = 500;
const tableCountField = z.number().int().positive().max(MAX_TABLE_COUNT, `Puedes declarar hasta ${MAX_TABLE_COUNT} mesas.`);

const createVendorSchema = z.object({
  companyName: z.string().min(2),
  // Nombre de usuario = enlace de la tienda (lib/username.js). Si no viene, se arma con el nombre.
  username: z.string().trim().max(40).optional(),
  // Código del socio de la API (enlace baznova.com/vender?socio=CODIGO). Opcional; un código
  // desconocido o de un socio suspendido se ignora sin bloquear el registro.
  partnerCode: z.string().trim().toUpperCase().max(24).optional(),
  // Persona física responsable (KYC/contacto legal) — nunca se expone
  // públicamente, distinto del nombre de tienda que sí se muestra en Store.jsx.
  ownerName: z.string().min(2, "Falta el nombre del responsable del negocio."),
  // Bloque 29: datos de facturación — opcionales a nivel de zod (así un
  // vendedor viejo puede seguir haciendo PATCH parciales, ej. cancelPlan,
  // sin que le exijan estos campos) pero el formulario de registro/settings
  // los pide como obligatorios, y el gate que de verdad importa es
  // invoices.controller.js: sin esto no se puede generar ningún PDF.
  ownerIdNumber: z.string().trim().min(1).optional(),
  companyAddress: z.string().trim().min(1).optional(),
  // Pin del mapa al crear la tienda (opcional; las dos juntas).
  latitude: z.number().min(-90).max(90).optional(),
  longitude: z.number().min(-180).max(180).optional(),
  description: z.string().max(200, "La descripción de la tienda admite hasta 200 caracteres.").optional(),
  whatsapp: z.string().regex(E164_REGEX, "El WhatsApp debe incluir código de país (ej. +5355512345)."),
  // Bloque 11: obligatorio — puede ser el mismo correo personal de la cuenta,
  // el frontend lo prellena pero permite editarlo.
  email: emailField("El correo de la tienda es obligatorio."),
  isRestaurant: z.boolean().default(false),
  tableCount: tableCountField.optional(),
  // Bloque 18: obligatorio — el rubro/tipo de negocio se elige una sola vez
  // al registrar la tienda (se puede cambiar después desde VendorSettings.jsx).
  businessCategoryId: z.string().min(1, "Elige el tipo de negocio de tu tienda."),
  // La moneda de la tienda ahora es opcional en el registro — cada producto
  // tiene su propia moneda. Se mantiene en el modelo para referencia y
  // reportes, pero ya no controla los precios. Por defecto USD.
  currency: z.string().trim().min(1).max(12).optional(),
  // Bloque 114 (pedido explícito): countryId siempre requerido (antes se
  // inferría de provinceId, pero fuera de Cuba ya no hay provincia real de
  // la que inferirlo) — provinceId/municipalityId solo aplican a Cuba,
  // stateOther (texto libre) solo a cualquier otro país.
  locations: z
    .array(
      z.object({
        // Bloque 244: o un país del catálogo, o uno escrito a mano (se valida
        // en assertVendorLocationComplete que venga exactamente uno de los dos).
        countryId: z.string().min(1).optional(),
        countryOther: z.string().trim().min(2).max(80).optional(),
        provinceId: z.string().optional(),
        municipalityId: z.string().optional(),
        // Bloque 247: municipio escrito a mano cuando no está en la lista.
        municipalityOther: z.string().trim().max(80).optional(),
        stateOther: z.string().trim().max(80).optional(),
      })
    )
    // Sin plan gratis el registro es corto: el lugar donde opera se pide después del pago, al completar la tienda. Con el pago
    // previo apagado sigue siendo obligatorio (se valida abajo).
    // El tope de provincias del plan cuenta provincias distintas: sin este máximo se podían mandar cientos de ubicaciones
    // de la misma provincia y crearlas todas de una vez (lo mismo que pasaba con tableCount). El formulario manda una.
    .max(30, "Puedes indicar hasta 30 ubicaciones."),
  // Bloque 171 (pedido explícito — "al crear una cuenta se debe ingresar
  // los horarios de la tienda"): opcional a nivel de zod (un request directo
  // a la API sin este campo no debe romper). VendorOnboarding.jsx, que lo
  // mandaba, ya no existe: el alta de hoy (Account.jsx) no manda horario y la
  // tienda lo carga después desde su panel.
  schedule: scheduleSchema.optional(),
});

// Bloque 222 (pedido explícito — el color de marca del banner ya no lo
// elige el vendedor, lo asigna el sistema al crear la tienda): paleta fija
// de tonos oscuros/medios (dan buen contraste con el texto e íconos blancos
// del banner, ver StoreHeaderBanner.jsx, cuyo degradado además siempre
// oscurece hacia #111827 al final). Se elige por hash del slug — no es al
// azar en cada request, la MISMA tienda siempre cae en el MISMO color si
// alguna vez hiciera falta recalcularlo.
const VENDOR_AUTO_COLORS = ["#232F3E", "#337475", "#7B4FA6", "#0E6BA8", "#8A5100", "#5C4033", "#2F4858", "#6B4226", "#3D5A80", "#4A5859"];
function pickVendorColor(seed) {
  let hash = 0;
  for (let i = 0; i < seed.length; i++) hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
  return VENDOR_AUTO_COLORS[hash % VENDOR_AUTO_COLORS.length];
}

// Registro de tienda (el usuario ya debe existir y estar autenticado).
// Empieza siempre en el plan por defecto (isDefault, hoy el Básico); el KYC/verificación se pide aparte.
export async function createVendor(req, res) {
  const data = createVendorSchema.parse(req.body);
  // Toda tienda nueva arranca en el plan por defecto. Se busca por su bandera (isDefault), no por la clave "REGULAR": el
  // admin puede elegir otro plan como plan de registro.
  const defaultPlanKey = await getDefaultPlanKey();
  const defaultPlan = await getPlanConfig(defaultPlanKey);
  // El horario es una función del plan (updateSchedule ya la exige): si el admin la apaga en el plan de registro, no se
  // guarda y el registro sigue. Las mesas se crean todas, sin importar el plan: el plan decide cuántas se usan.
  const canSaveSchedule = await planAllows(defaultPlanKey, "allowSchedules");

  // Sin plan gratis: la tienda nueva nace oculta y sin activar hasta que el equipo apruebe su primer pago (activation.service.js).
  // Las tiendas que llegan por un socio de la API quedan fuera: el socio tiene su propio acuerdo de precios.
  const activationRequired = (await getActivationSettings()).required;

  if (!activationRequired && !data.locations.length) throw new AppError("Selecciona dónde va a operar tu tienda.", 400);
  const existing = await prisma.vendor.findUnique({ where: { userId: req.user.id } });
  if (existing) throw new AppError("Este usuario ya tiene una tienda registrada.", 409);
  // Lista negra: ni con el correo, el WhatsApp ni el documento de alguien eliminado por fraude.
  // También el nombre de la tienda y el usuario de una tienda que está en la lista negra.
  await assertNotBlacklisted({ email: data.email ?? req.user.email, phone: data.whatsapp, idNumber: data.ownerIdNumber, storeName: data.companyName, username: data.username }, { userId: req.user.id });
  await assertVendorUnique({ companyName: data.companyName, whatsapp: data.whatsapp, email: data.email, ownerIdNumber: data.ownerIdNumber, username: data.username || undefined, ownerUserId: req.user.id });

  const businessCategory = await prisma.businessCategory.findUnique({ where: { id: data.businessCategoryId } });
  if (!businessCategory) throw new AppError("Ese tipo de negocio no existe.", 400);

  // Bloque 113/114 (pedido explícito — "antes de empezar a vender"): si el
  // país elegido es Cuba, provincia Y municipio pasan a ser obligatorios de
  // verdad (antes lo dejaba `.optional()` a nivel zod) contra el catálogo
  // real; si es cualquier otro país, no aplica provincia/municipio del
  // catálogo — hace falta un estado de texto libre (stateOther) y una
  // dirección real de la tienda (companyAddress, "el país, el estado y la
  // dirección" tal cual se pidió). resolvedLocations reemplaza data.locations
  // con el countryId ya confirmado real (nunca se confía en el que mandó el
  // cliente sin validar).
  // Bloque 244: la dirección escrita hace falta siempre que alguna ubicación
  // no tenga un municipio real con el que ubicar la tienda (cualquier país que
  // no sea Cuba, o una provincia o país escritos a mano) — antes bastaba con
  // "alguna fuera de Cuba".
  let anyWithoutMunicipality = false;
  const resolvedLocations = [];
  const locationSuggestions = [];
  for (const loc of data.locations) {
    const resolved = await assertVendorLocationComplete(loc);
    // Un país escrito a mano no pide dirección (no hay contra qué ubicarla;
    // la dirección de la empresa se pide de todos modos al verificar la
    // tienda) — misma regla que el formulario de registro (LocationPicker).
    if (needsAddress(resolved)) anyWithoutMunicipality = true;
    locationSuggestions.push(...(resolved.suggestions ?? []));
    resolvedLocations.push({
      countryId: resolved.country?.id ?? null,
      countryOther: resolved.countryOther ?? null,
      provinceId: resolved.province?.id,
      municipalityId: resolved.municipality?.id,
      municipalityOther: resolved.municipalityOther ?? null,
      stateOther: resolved.stateOther,
    });
  }
  if (anyWithoutMunicipality && !data.companyAddress?.trim()) {
    throw new AppError("Indica la dirección de tu tienda.", 400);
  }
  // Mismo tope de provincias que addMyLocation y syncVendorProvinceZone: el registro creaba todas las ubicaciones que
  // llegaran y una tienda nueva podía empezar con más provincias de las que su plan permite.
  const maxProvinces = defaultPlan?.maxProvinces ?? null;
  if (maxProvinces !== null && countVendorProvinces(resolvedLocations) > maxProvinces) {
    const unit = maxProvinces === 1 ? "provincia" : "provincias";
    throw new AppError(`Las tiendas nuevas empiezan en el plan ${defaultPlan.displayName}, que permite vender en hasta ${maxProvinces} ${unit}. Elige ${maxProvinces} ${unit} o menos; podrás agregar más al cambiar de plan.`, 400);
  }

  data.currency = data.currency ?? (await activeCodes("CURRENCY"))[0];
  await assertCurrencyAllowed(data.currency);

  // El enlace es el nombre de usuario que eligió (ya validado arriba) o uno armado con el nombre de la tienda.
  const slug = data.username ? normalizeUsername(data.username) : await suggestUsername(data.companyName);
  delete data.username;

  // El pedido entra siempre al panel. Los restaurantes arrancan sin el botón de WhatsApp (atienden en el local); las demás
  // tiendas con él. Se cambia en Configuración (VendorSettings.jsx).
  const orderDestination = data.isRestaurant ? "PANEL" : "BOTH";

  // Atribución a un socio de la API: queda fija de por vida en la tienda.
  const partner = data.partnerCode
    ? await prisma.partner.findFirst({ where: { code: data.partnerCode, status: "ACTIVE" }, select: { id: true, listInMarketplace: true } })
    : null;

  // La tienda y su primera entrada en el historial de planes (VendorPlanChange, "registration") van juntas en una
  // transacción: de ese historial salen las altas de cada plan en las estadísticas, y nunca debe quedar una sin la otra.
  const vendor = await prisma.$transaction(async (tx) => {
    const created = await tx.vendor.create({
      data: {
        userId: req.user.id,
        partnerId: partner?.id ?? null,
        // El socio decide si sus tiendas salen también en el marketplace de Baznova.
        isPrivate: partner ? !partner.listInMarketplace : undefined,
        companyName: data.companyName,
        ownerName: data.ownerName,
        ownerIdNumber: data.ownerIdNumber,
        companyAddress: data.companyAddress,
        latitude: data.latitude !== undefined && data.longitude !== undefined ? data.latitude : undefined,
        longitude: data.latitude !== undefined && data.longitude !== undefined ? data.longitude : undefined,
        slug,
        description: data.description,
        whatsapp: data.whatsapp,
        email: data.email,
        color: pickVendorColor(slug),
        isRestaurant: data.isRestaurant,
        tableCount: data.tableCount,
        businessCategoryId: data.businessCategoryId,
        currency: data.currency,
        planType: defaultPlanKey,
        ...(activationRequired && !partner ? awaitingVendorData() : {}),
        orderDestination,
        locations: { create: resolvedLocations },
        verification: { create: {} },
        // Un restaurante con N mesas declaradas en el registro arranca con N
        // QRs ya generados (mismo mecanismo de Table.qrToken que VendorTables.jsx)
        // — no hace falta pasar por "+ Agregar mesa" una por una después.
        // Las que pasen del cupo del plan quedan guardadas (lib/tableQuota.js).
        tables:
          data.isRestaurant && data.tableCount
            ? { create: Array.from({ length: data.tableCount }, (_, i) => ({ tableNumber: i + 1 })) }
            : undefined,
        // Bloque 171: horario cargado desde el registro mismo, si el
        // formulario lo mandó — mismo aplanado que updateSchedule. Solo si el plan incluye horario (canSaveSchedule).
        schedules: data.schedule && canSaveSchedule ? { create: flattenScheduleDays(data.schedule.days) } : undefined,
      },
      include: { locations: true, tables: true },
    });
    await recordPlanChange(tx, { vendorId: created.id, fromPlan: null, toPlan: defaultPlanKey, reason: "registration", actorId: req.user.id });
    return created;
  });

  // La cuenta ya es de vendedor desde el registro (verifyRegistration con forStore): cliente y vendedor son cuentas
  // separadas y aquí nunca se cambia el rol.

  // Historial para el admin (Tiendas > Eliminadas y la ficha de la tienda): quién la creó, con qué datos y desde dónde. Queda
  // aunque la tienda se elimine después.
  void logVendorLifecycle({
    vendorId: vendor.id,
    actorId: req.user.id,
    actorRole: "VENDOR",
    action: LIFECYCLE_ACTIONS.created,
    description: `Creó la tienda ${vendor.companyName}.`,
    req,
    clientInfo: req.body?.clientInfo,
    extra: {
      companyName: vendor.companyName, slug: vendor.slug, ownerName: vendor.ownerName ?? null, whatsapp: vendor.whatsapp,
      email: vendor.email ?? null, ownerEmail: req.user.email ?? null, planType: vendor.planType, partnerId: vendor.partnerId ?? null,
    },
  });

  // Bloque 244: país/provincia escritos a mano -> solicitud para el admin.
  void recordLocationSuggestions(locationSuggestions);
  // Correo al admin con el resumen de la tienda nueva (además del aviso en el panel).
  void notifyAdminsNewVendor(vendor.id);
  // A la tienda: cómo volver a entrar (muchas se creaban y no volvían). Un restaurante puede no tener productos aún.
  void prisma.user
    .findUnique({ where: { id: req.user.id }, select: { email: true } })
    .then((owner) => sendVendorAccessGuideEmail({ vendor, email: owner?.email, welcome: true, hasProducts: false }))
    .catch((err) => console.error("[createVendor] correo de acceso:", err?.message ?? err));

  res.status(201).json({ vendor });
}

// Campos públicos de una reseña: lista cerrada compartida con la ficha del producto (lib/publicReview.js).

// POST /vendors/:id/track-view — la página de la tienda avisa una vez por visita (resumen semanal de la tienda).
export async function trackStoreView(req, res) {
  if (!isBotRequest(req)) {
    const v = await prisma.vendor.findFirst({ where: { id: req.params.id, deletedAt: null }, select: { id: true } }).catch(() => null);
    if (v) void bumpVendorStat(v.id, "storeViews");
  }
  res.status(204).end();
}

export async function getVendorBySlug(req, res) {
  // Un enlace anterior de la tienda trae la tienda igual; la página cambia la dirección al enlace actual.
  const slug = await resolveVendorSlug(req.params.slug);
  // Bloque 52: chequeo perezoso ANTES de leer — mismo criterio que
  // expireStaleOffers en offers.controller.js, así la sección "Ofertas" de
  // Store.jsx nunca muestra una vencida que todavía no pasó por este check.
  await expireStaleStoreOffers();
  // Bloque 66: hay que vencer "Nuevo" ANTES de traer los productos de abajo
  // (a diferencia de expireStaleStoreOffers, que vence un modelo aparte) —
  // por eso esta consulta liviana primero, para no devolver un badge recién
  // vencido como si siguiera vigente en esta misma respuesta.
  const vendorIdLookup = await prisma.vendor.findUnique({ where: { slug }, select: { id: true } });
  if (vendorIdLookup) await expireNewBadges(vendorIdLookup.id);
  const vendor = await prisma.vendor.findUnique({
    where: { slug },
    include: {
      locations: { include: { province: { include: { country: true } }, municipality: true } },
      schedules: true,
      category: true,
      businessCategory: true,
      deliveryCountries: { include: { country: true } },
      // Los productos ya no vienen en esta consulta: los pagina rankedStoreProducts (más abajo), igual que
      // GET /vendors/:slug/products para "Ver más".
      // Comentarios públicos de la tienda: los que se le hicieron a la tienda (sin producto) y también las reseñas de sus
      // productos, que traen `product` para que la página las identifique como reseña de ese producto. Un comentario oculto por
      // el admin (isHidden) nunca llega acá.
      reviews: {
        where: { isHidden: false },
        orderBy: { createdAt: "desc" },
        take: 100,
        select: PUBLIC_REVIEW_SELECT,
      },
      // Bloque 66 (bug real reportado en vivo — fuga de seguridad): antes se
      // incluía `tables` (con su `qrToken` real) acá, y Store.jsx armaba un
      // link directo a `/mesa/:qrToken` — cualquier visitante llegaba al
      // pedido de mesa sin escanear ningún QR físico. El menú de mesa NUNCA
      // debe ser alcanzable desde la tienda pública — solo escaneando el QR
      // real (que apunta directo a esa URL) o desde el panel del vendedor
      // (VendorTables.jsx, que sí lista sus propios QRs).
      // Bloque 52: ofertas de ESTA tienda (distintas de Offer/Home) — Store.jsx
      // solo renderiza la sección si esta lista no viene vacía. Bloque 232
      // (pedido explícito — "se puede programar cuándo empieza una y cuándo
      // termina"): active:true por sí solo ya no basta — una oferta puede
      // estar "encendida" por el vendedor pero programada para arrancar más
      // adelante (startsAt futuro) o ya vencida (defensivo, sin depender de
      // que expireStaleStoreOffers haya corrido antes que esta consulta).
      // El filtro vive en publicStoreOfferWhere (también excluye lo que el
      // admin suspendió y las ofertas con el código apagado), y después de
      // la consulta se recorta según el plan con filterVisibleStoreOffers.
      storeOffers: {
        where: publicStoreOfferWhere(),
        orderBy: { createdAt: "desc" },
        select: storeOfferSummarySelect,
      },
    },
  });
  if (!vendor || vendor.isBlocked || vendor.status !== "ACTIVE") throw new AppError("Tienda no encontrada.", 404);
  // Una tienda que bajó de plan o perdió la verificación no publica ofertas, y nunca más que su tope (las más recientes).
  vendor.storeOffers = await filterVisibleStoreOffers(vendor, vendor.storeOffers);

  // Primera página de productos, ya ordenada (ver rankedStoreProducts). productCount es el total que el visitante puede ver,
  // no solo esta página: el banner de la tienda contaba v.products.length y decía 60 en una tienda de 150.
  // La semilla completa (visita + hora) se calcula una sola vez y se devuelve como productSeed: "Ver más" la reenvía en
  // rankSeed y las páginas siguientes usan el mismo orden aunque entre medio cambie la hora.
  const productSeed = rotationSeed(req.query.seed);
  const zone = zoneFromQuery(req.query);
  const firstPage = await rankedStoreProducts(vendor, { page: 1, rankSeed: productSeed, zone });
  vendor.products = firstPage.products;
  // Secciones de la tienda cuando vende desde dos puntos o más: cada punto visible con cuántos productos tiene.
  const storePoints = await storeSections(vendor);

  // Bloque 64 (regla de visibilidad, independiente de verificationStatus):
  // una tienda sin ningún producto publicado no muestra su perfil completo
  // ni un catálogo vacío con apariencia normal — Store.jsx recibe esta forma
  // reducida y renderiza el estado "Tienda aún no disponible" en su lugar.
  if (vendor.products.length === 0) {
    // hasPublishedProducts va DENTRO de vendor (no como hermano) para que
    // Store.jsx pueda chequearlo sin cambiar la forma `data = res.vendor` que
    // ya usa en el resto del archivo.
    return res.json({
      vendor: { companyName: vendor.companyName, slug: vendor.slug, color: vendor.color, logoUrl: vendor.logoUrl, hasPublishedProducts: false },
    });
  }

  const { isOpen, nextOpenLabel } = isVendorOpenNow(vendor.schedules, vendor.timezone);
  // ownerName/ownerIdNumber/companyAddress son privados (KYC/contacto
  // legal/facturación) — nunca se exponen en un endpoint público, a
  // diferencia de companyName que sí es la marca visible. (`omit` de Prisma
  // no está disponible en esta versión del cliente — se sacan los campos a
  // mano antes de responder.) Bloque 108 (pedido explícito): salesCount se
  // suma a esta lista — es un dato interno de la tienda (visible en su
  // propio panel), no algo para mostrarle a un visitante anónimo por ahora.
  const publicVendor = toPublicVendor(vendor);

  // Bloque 22: desglose de calificaciones (cuántas reseñas de 5/4/3/2/1
  // estrellas) para el widget de estadísticas de Store.jsx. Mismo universo
  // que recalculateVendorRating (reviews.controller.js): CUALQUIER reseña de
  // esta tienda con rating, tenga o no producto asociado — así el desglose
  // siempre suma exactamente al promedio ya mostrado en vendor.rating.
  const grouped = await prisma.review.groupBy({
    by: ["rating"],
    where: { vendorId: vendor.id, rating: { not: null }, isHidden: false },
    _count: true,
  });
  const breakdown = { 5: 0, 4: 0, 3: 0, 2: 0, 1: 0 };
  let total = 0;
  for (const g of grouped) {
    breakdown[g.rating] = g._count;
    total += g._count;
  }

  // Bloque 25: le dice al frontend si tiene sentido mostrar StoreChatWidget
  // — con Gemini y Groq desactivados/sin configurar, el botón llevaría a un
  // error 503 apenas el cliente escribiera algo. Solo se chequea para
  // tiendas verificadas (el widget nunca se monta si no lo está de todas
  // formas, ver Store.jsx/Product.jsx).
  // También el plan: si no incluye el chat con IA, el chat respondería 403 a cada mensaje (caso real: tienda verificada en plan Regular).
  // planAllows con la tienda exige además la insignia (allowAiChatbot es requiresBadge en FEATURE_REGISTRY).
  const aiAvailable = (await planAllows(vendor, "allowAiChatbot")) ? await isAIAvailable() : false;
  // Fotos en las reseñas: misma regla que exige reviews.controller.js al publicar (tienda verificada y plan que las
  // incluya). Sin esto, el selector salía en una tienda cuyo plan no las admite y el cliente recibía un 403 al publicar.
  const reviewPhotosAllowed = vendor.verificationStatus === "VERIFIED" && (await planAllows(vendor, "allowReviewPhotos"));

  res.json({
    vendor: withComputedVendorFields({
      ...publicVendor,
      products: publicVendor.products.map(toPublicProduct),
      isOpenNow: isOpen,
      nextOpenLabel,
      reviewStats: { total, breakdown },
      aiAvailable,
      reviewPhotosAllowed,
      productCount: firstPage.total,
      hasMoreProducts: firstPage.hasMore,
      productSeed,
      salePoints: storePoints,
    }),
  });
}

// Página de productos de la tienda pública, para "Ver más" (GET /vendors/:slug/products?page=2&rankSeed=...). Mismas
// reglas de visibilidad y mismo orden que la primera página que trae getVendorBySlug. rankSeed es el vendor.productSeed
// de esa primera respuesta, que ya trae la hora: si se recalculara aquí, al cambiar la hora entre una página y otra el
// orden cambiaba y algunos productos no salían en ninguna página. Sin rankSeed (o con uno mal formado) se usa ?seed= con
// la hora actual, como antes.
export async function listVendorProducts(req, res) {
  const slug = await resolveVendorSlug(req.params.slug);
  const vendor = await prisma.vendor.findUnique({
    where: { slug },
    select: { id: true, isBlocked: true, status: true, menuPublic: true, verificationStatus: true },
  });
  if (!vendor || vendor.isBlocked || vendor.status !== "ACTIVE") throw new AppError("Tienda no encontrada.", 404);
  await expireNewBadges(vendor.id);
  const page = Math.min(STORE_MAX_PAGE, Math.max(1, Number.parseInt(req.query.page, 10) || 1));
  const rankSeed = pageRankSeed(req.query);
  // ?point=<id>: la sección de un punto de venta. Sin él, "Todos": cada producto una sola vez.
  let point = null;
  if (req.query.point) {
    point = await prisma.salePoint.findFirst({ where: { id: String(req.query.point), vendorId: vendor.id, OR: [{ isMain: true }, { isActive: true, pausedByPlan: false }] }, select: { id: true, isMain: true } });
    if (!point) throw new AppError("Ese punto de venta ya no está disponible.", 404);
  }
  const { products, total, hasMore } = await rankedStoreProducts(vendor, { page, rankSeed, zone: zoneFromQuery(req.query), point });
  res.json({ products: products.map(toPublicProduct), page, pageSize: STORE_PAGE_SIZE, total, hasMore });
}

// Un producto del inventario sumando todos los sitios donde se vende. `lowAt`: texto de dónde queda poco ("" = tienda sin
// puntos) o null si no queda poco en ninguno.
function withPlaces({ soldAtMain, stock, unlimitedStock, pointOffers, ...p }, mainName) {
  const places = placesOf({ soldAtMain, stock, unlimitedStock, pointOffers }, mainName);
  const low = places.filter((x) => !x.unlimited && x.stock <= LOW_STOCK_THRESHOLD);
  return {
    ...p,
    stock: places.reduce((sum, x) => sum + (x.unlimited ? 0 : x.stock), 0),
    unlimitedStock: places.some((x) => x.unlimited),
    lowAt: low.length ? low.filter((x) => x.name).map((x) => (x.stock <= 0 ? `agotado en ${x.name}` : `${x.stock} en ${x.name}`)).join(", ") : null,
  };
}

async function lowStockWithPlaces(vendorId, products) {
  if (!products.length) return [];
  const mainName = (await prisma.salePoint.findFirst({ where: { vendorId, isMain: true }, select: { name: true } }))?.name ?? null;
  return products.map((p) => withPlaces(p, mainName)).filter((p) => p.lowAt !== null);
}

// Con puntos de venta, un producto no está agotado si otro punto tiene más de `n` unidades.
const noPointAbove = (n) => ({ pointOffers: { none: { OR: [{ unlimitedStock: true }, { stock: { gt: n } }] } } });

// 60 por página, como el corte de antes. El ranking compara hasta 200 candidatos (los más nuevos) para que un producto
// viejo que vende bien no quede fuera por su fecha (2026-10-24, pedido del dueño) sin rankear el catálogo entero en cada
// visita. Lo que pasa de esos 200 sigue después, del más nuevo al más viejo: antes no se podía ver de ninguna forma.
const STORE_PAGE_SIZE = 60;
const STORE_RANK_CANDIDATES = 200;
const STORE_MAX_PAGE = 200;
const STORE_PRODUCT_ORDER = [{ createdAt: "desc" }, { id: "desc" }];

// `vendor` necesita id, menuPublic y verificationStatus. `rankSeed` es la semilla ya armada por rotationSeed (visita + hora).
// Devuelve la página pedida, el total visible y si hay más.
async function rankedStoreProducts(vendor, { page = 1, rankSeed, zone = {}, point = null } = {}) {
  const where = storeProductsWhere(vendor, point);
  const total = await prisma.product.count({ where });
  const start = (page - 1) * STORE_PAGE_SIZE;
  const end = start + STORE_PAGE_SIZE;
  const rankedCount = Math.min(total, STORE_RANK_CANDIDATES);

  let products = [];
  if (start < rankedCount) {
    let candidates = await prisma.product.findMany({ where, take: STORE_RANK_CANDIDATES, orderBy: STORE_PRODUCT_ORDER, include: productPriceTiersInclude });
    // Mismo algoritmo que la portada (lib/productRanking.js), comparando los productos de esta tienda entre sí, y con la
    // misma rotación por visita: lo que más interesa a los clientes sale arriba y el orden no queda fijo. El algoritmo
    // necesita saber si la tienda está verificada (piso de calidad) y lo lee de product.vendor: se agrega solo para rankear.
    if (candidates.length > 1) {
      const { reviewStats, engagement } = await loadRankingSignals(candidates.map((p) => p.id));
      const withVendor = candidates.map((p) => ({ ...p, vendor: { verificationStatus: vendor.verificationStatus } }));
      candidates = rankFeaturedProducts(withVendor, reviewStats, engagement, { seed: rankSeed }).map(({ vendor: _vendor, ...p }) => p);
    }
    products = candidates.slice(start, end);
  }
  // La parte de la página que cae después de los candidatos rankeados.
  if (end > rankedCount && total > rankedCount) {
    const from = Math.max(start, rankedCount);
    const rest = await prisma.product.findMany({ where, orderBy: STORE_PRODUCT_ORDER, skip: from, take: end - from, include: productPriceTiersInclude });
    products = products.concat(rest);
  }
  // Precio, moneda y existencias del punto de la sección, o del que le toca a este comprador.
  products = await presentProducts(products, zone, { pointId: point?.id ?? null });
  // "Más vendido" (el de más unidades en 30 días): la tienda lo muestra arriba como destacado y en su tarjeta.
  products = await attachBestSellerFlag(products);
  return { products, total, hasMore: end < total };
}

// Solo las ofertas vigentes de una tienda, liviano, para que su página las revise cada pocos segundos: si la tienda retira o pausa
// una oferta, el cliente deja de verla enseguida sin recargar toda la tienda.
export async function getPublicStoreOffers(req, res) {
  const vendor = await prisma.vendor.findFirst({
    where: { slug: req.params.slug, deletedAt: null },
    select: { id: true, planType: true, verificationStatus: true, isBlocked: true, status: true },
  });
  if (!vendor || vendor.isBlocked || vendor.status !== "ACTIVE") throw new AppError("Tienda no encontrada.", 404);
  await expireStaleStoreOffers();
  const offers = await prisma.storeOffer.findMany({ where: { vendorId: vendor.id, ...publicStoreOfferWhere() }, orderBy: { createdAt: "desc" }, select: storeOfferSummarySelect });
  res.setHeader("Cache-Control", "no-store");
  res.json({ storeOffers: await filterVisibleStoreOffers(vendor, offers) });
}

// Lista pública de tiendas. Filtros (todos opcionales y combinables): zona (país, provincia o estado, municipio), tipo de
// establecimiento (restaurante o tienda), tipos de negocio, verificadas, formas de coordinar el pago, métodos que acepta,
// rango de precios de sus productos (en una moneda), valoración mínima y orden. Los precios miran los productos que el cliente
// realmente puede ver en la tienda.
const STORE_SORTS = new Set(["recent", "rating", "products"]);
const STORE_LIST_MAX_PAGE_SIZE = 100;
// Lo mismo que storeProductsWhere, pero escrito para consultar varias tiendas a la vez: el menú solo por QR se excluye
// mirando product.vendor.menuPublic (el mismo criterio que PUBLIC_PRODUCT_WHERE de search.controller.js). Sin esto la
// tarjeta contaba los platos del menú oculto (150 en la tarjeta, 130 en el banner) y un restaurante que solo tenía esos
// platos salía en el listado y al abrirlo decía "Tienda aún no disponible".
const LIST_VISIBLE_PRODUCT_WHERE = {
  isActive: true,
  hiddenFromStore: false,
  overQuota: false,
  NOT: { availableForTableMenu: true, vendor: { menuPublic: false } },
};
// Mapa público: tiendas visibles que fijaron su pin, con lo mínimo para dibujarlas. Mismas reglas de visibilidad que el listado
// (activa, no privada, con al menos un producto a la vista). Filtros opcionales: tipos de negocio y caja visible del mapa.
const MAP_MAX_PINS = 500;
export async function listMapVendors(req, res) {
  const list = (v) => (v ? [...new Set(String(v).split(",").map((s) => s.trim()).filter(Boolean))].slice(0, 12) : []);
  const ids = list(req.query.businessCategoryId);
  const num = (v) => (v !== undefined && v !== "" && Number.isFinite(Number(v)) ? Number(v) : undefined);
  const [south, north, west, east] = [num(req.query.south), num(req.query.north), num(req.query.west), num(req.query.east)];
  const inBox = south !== undefined && north !== undefined && west !== undefined && east !== undefined;
  const vendors = await prisma.vendor.findMany({
    where: {
      isBlocked: false,
      deletedAt: null,
      status: "ACTIVE",
      isPrivate: false,
      latitude: inBox ? { gte: south, lte: north } : { not: null },
      longitude: inBox ? { gte: west, lte: east } : { not: null },
      businessCategoryId: ids.length ? { in: ids } : undefined,
      products: { some: LIST_VISIBLE_PRODUCT_WHERE },
    },
    select: {
      id: true,
      slug: true,
      companyName: true,
      logoUrl: true,
      latitude: true,
      longitude: true,
      verificationStatus: true,
      isRestaurant: true,
      businessCategory: { select: { id: true, name: true, icon: true } },
      locations: { take: 1, select: { province: { select: { name: true } }, municipality: { select: { name: true } } } },
    },
    orderBy: { createdAt: "desc" },
    take: MAP_MAX_PINS,
  });
  res.json({
    vendors: vendors.map((v) => ({
      id: v.id,
      slug: v.slug,
      companyName: v.companyName,
      logoUrl: v.logoUrl,
      latitude: v.latitude,
      longitude: v.longitude,
      isVerified: v.verificationStatus === "VERIFIED",
      isRestaurant: v.isRestaurant,
      businessCategory: v.businessCategory,
      place: v.locations[0]?.municipality?.name ?? v.locations[0]?.province?.name ?? null,
    })),
    limited: vendors.length >= MAP_MAX_PINS,
  });
}

export async function listVendors(req, res) {
  const { countryId, provinceId, municipalityId, isRestaurant, isVerified, q, businessCategoryId, payment, accepts, minPrice, maxPrice, currency, minRating, sort } = req.query;

  const list = (v, max = 12) => (v ? [...new Set(String(v).split(",").map((s) => s.trim()).filter(Boolean))].slice(0, max) : []);
  const businessCategoryIds = list(businessCategoryId);
  const checkoutOptions = list(payment).filter((m) => /^[a-z0-9_]{1,40}$/.test(m));
  const acceptedMethods = list(accepts);
  const currencyFilter = (await allCodes("CURRENCY")).includes(String(currency)) ? String(currency) : undefined;
  const min = Number(minPrice) > 0 ? Number(minPrice) : undefined;
  const max = Number(maxPrice) > 0 ? Number(maxPrice) : undefined;
  const ratingMin = Number(minRating) > 0 ? Math.min(5, Number(minRating)) : undefined;
  const sortBy = STORE_SORTS.has(String(sort)) ? String(sort) : "recent";
  // Página y tamaño. Sin parámetros responde como antes (las primeras 100), así Home.jsx no cambia.
  const pageSize = Math.min(STORE_LIST_MAX_PAGE_SIZE, Math.max(1, Number.parseInt(req.query.pageSize, 10) || STORE_LIST_MAX_PAGE_SIZE));
  const page = Math.max(1, Number.parseInt(req.query.page, 10) || 1);

  const where = {
    isBlocked: false,
    status: "ACTIVE",
    // Bloque 77 (pedido explícito): una tienda privada nunca aparece en
    // este catálogo público (Home.jsx/StoresPage) — sigue 100% accesible
    // por su link directo, ver getVendorBySlug, que NO chequea esto.
    isPrivate: false,
    // Bloque 64 (regla de visibilidad, INDEPENDIENTE de verificationStatus
    // de arriba): una tienda sin ningún producto publicado no aparece acá,
    // verificada o no, Plan Business o Regular. Si además se pide un rango de precios, basta con que UN producto visible
    // esté dentro del rango.
    // Con puntos de venta vale el precio general o el de cualquiera de sus puntos.
    products: {
      some: {
        ...LIST_VISIBLE_PRODUCT_WHERE,
        AND: priceWhere({ minPrice: min, maxPrice: max, currency: currencyFilter }),
      },
    },
    isRestaurant: isRestaurant !== undefined ? isRestaurant === "true" : undefined,
    verificationStatus: isVerified !== undefined ? (isVerified === "true" ? "VERIFIED" : { not: "VERIFIED" }) : undefined,
    companyName: q ? { contains: String(q), mode: "insensitive" } : undefined,
    businessCategoryId: businessCategoryIds.length ? { in: businessCategoryIds } : undefined,
    checkoutPaymentOptions: checkoutOptions.length ? { hasSome: checkoutOptions } : undefined,
    acceptedPaymentMethods: acceptedMethods.length ? { hasSome: acceptedMethods } : undefined,
    rating: ratingMin ? { gte: ratingMin } : undefined,
    locations: vendorZoneWhere({ countryId, provinceId, municipalityId }),
    // Con puntos de venta, la tienda sale en un lugar solo si algún producto suyo se vende en un punto que sirve allí.
    AND: [vendorPlaceWhere({ countryId, provinceId, municipalityId }, LIST_VISIBLE_PRODUCT_WHERE) ?? {}],
  };
  // Bloque 23: cantidad de productos/servicios activos — se muestra en
  // StoreCard.jsx. Filtrado por isActive (no cuenta lo pausado/oculto,
  // que el cliente no puede ver de todas formas).
  const visibleProductsCount = { _count: { select: { products: { where: LIST_VISIBLE_PRODUCT_WHERE } } } };

  // El orden se decide sobre TODAS las tiendas que cumplen los filtros y recién después se corta la página. Antes se traían
  // las 100 más nuevas y se ordenaban esas: con más de 100 tiendas, una verificada antigua desaparecía, "Mejor valoradas"
  // solo comparaba las 100 más nuevas y Stores.jsx decía "100 tiendas en total". Esta primera consulta trae solo lo que
  // hace falta para ordenar (sin ubicaciones ni categorías), y la segunda trae completas solo las de la página.
  const keys = await prisma.vendor.findMany({
    where,
    select: { id: true, verificationStatus: true, createdAt: true, rating: true, reviewCount: true, ...(sortBy === "products" ? visibleProductsCount : {}) },
  });

  // Bloque 64: verificadas primero — ya no se puede ordenar por isVerified
  // en la propia query (es un enum de 8 valores, no un booleano), se
  // reordena acá con el mismo criterio de siempre. Dentro de cada grupo manda el orden elegido (el de base es "recientes").
  const verifiedFirst = (a, b) => (b.verificationStatus === "VERIFIED" ? 1 : 0) - (a.verificationStatus === "VERIFIED" ? 1 : 0);
  // "Mejor valoradas": puntaje ponderado (promedio + cantidad de reseñas), no el promedio a secas (ver lib/ratings.js). No
  // se puede pedir a la base con orderBy, por eso se ordena aquí.
  const secondary = sortBy === "rating" ? (a, b) => ratingScore(b.rating, b.reviewCount) - ratingScore(a.rating, a.reviewCount) : sortBy === "products" ? (a, b) => b._count.products - a._count.products : () => 0;
  // Desempate: la más nueva primero (el orden de antes), y el id para que dos páginas nunca repitan ni salten una tienda.
  const newestFirst = (a, b) => b.createdAt - a.createdAt || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0);
  keys.sort((a, b) => verifiedFirst(a, b) || secondary(a, b) || newestFirst(a, b));

  const total = keys.length;
  const pageIds = keys.slice((page - 1) * pageSize, page * pageSize).map((k) => k.id);
  const rows = pageIds.length
    ? await prisma.vendor.findMany({
        where: { id: { in: pageIds } },
        include: {
          locations: { include: { province: true, municipality: true } },
          category: true,
          businessCategory: true,
          ...visibleProductsCount,
        },
      })
    : [];
  const byId = new Map(rows.map((v) => [v.id, v]));
  const vendors = pageIds.map((id) => byId.get(id)).filter(Boolean);

  // ownerName es privado — ver nota en getVendorBySlug.
  // total es el número real de tiendas con estos filtros (para "N tiendas en total"), no el largo de esta página.
  res.json({ vendors: withComputedVendorFieldsList(vendors.map(toPublicVendor)), total, page, pageSize, hasMore: page * pageSize < total });
}

// Bloque 183: resolveMyVendor (no un findUnique directo por userId) — es lo
// que hace que esto también funcione para un usuario de sistema
// (VENDOR_STAFF), que nunca tiene su propia fila en Vendor. Esta es la
// primera consulta que hace el panel al cargar (VendorLayout.jsx), así que
// si esto no soporta staff, nada del panel arranca para ellos.
export async function getMyVendor(req, res) {
  const resolved = await resolveMyVendor(req.user.id);
  const vendor = await prisma.vendor.findUnique({
    where: { id: resolved.id },
    include: {
      locations: { include: { province: { include: { country: true } }, municipality: true } },
      schedules: true,
      verification: true,
      tables: true,
      businessCategory: true,
      deliveryCountries: { include: { country: true } },
    },
  });
  // planFeatures va también al personal: su menú se recorta igual que el del dueño (VendorLayout.jsx).
  const planFeatures = planFeaturesOf(await getPlanConfig(vendor.planType));
  // Plan que el equipo asignó y espera a que la tienda complete su verificación: solo el nombre y si estaba pausado (el
  // registro completo, con quién lo pidió y su motivo, es para el admin).
  const { pendingActivation, ...rest } = vendor;
  const pendingPlan = pendingActivation?.planType
    ? { name: await planDisplayName(pendingActivation.planType), paused: pendingActivation.kind === "PAUSED" }
    : null;
  // Cuántos productos tiene y cuántos ve un cliente en su tienda: con cero a la vista, la tienda no se muestra.
  const [total, visible] = await Promise.all([
    prisma.product.count({ where: { vendorId: vendor.id } }),
    prisma.product.count({ where: storeProductsWhere(vendor) }),
  ]);
  // Soporte ve la tienda como la ve el equipo: sin el expediente de verificación ni los datos privados del dueño.
  const role = req.user.support ? "VENDOR_STAFF" : req.user.role;
  res.json({ vendor: { ...withComputedVendorFields(stripOwnerPrivateFields(rest, role)), planFeatures, pendingPlan, catalog: { total, visible } } });
}

// Bloque 184 (auditoría de seguridad): /vendors/me es la única ruta del
// panel abierta a CUALQUIER usuario de sistema activo (requireVendorAccess()
// sin secciones) — la necesita VendorLayout.jsx para arrancar. Pero la fila
// Vendor + la relación `verification` traen el KYC y los datos legales del
// DUEÑO: su número de carnet/pasaporte, el NIT de la empresa, su dirección
// legal, su número de cuenta bancaria y los ids de Stripe. Un camarero con
// la sección "pedidos" no tiene por qué leer nada de eso: el resto de las
// rutas de verificación ya usan requireRole("VENDOR","ADMIN") justamente
// para excluirlo, esta era la filtración que quedaba por esa puerta.
const OWNER_PRIVATE_VENDOR_FIELDS = [
  "ownerName",
  "ownerIdNumber",
  "companyTaxId",
  "companyAddress",
  "stripeCustomerId",
  "stripeSubscriptionId",
  "blockReason",
];

export function stripOwnerPrivateFields(vendor, role) {
  if (!vendor || role !== "VENDOR_STAFF") return vendor;
  const safe = { ...vendor };
  for (const field of OWNER_PRIVATE_VENDOR_FIELDS) delete safe[field];
  // El sello de "tienda verificada" que muestra el panel NO sale de acá: se
  // calcula en withComputedVendorFields a partir de Vendor.verificationStatus
  // (ver Bloque 64), que sí se conserva. La relación `verification` es
  // únicamente el expediente (documentos + datos del pagador), así que se va
  // entera. KycDocumentsCard (VendorProfile.jsx) ya hace `if
  // (!vendor?.verification) return null`, y de todas formas un staff nunca
  // llega a esa pantalla — /vendedor/perfil le renderiza StaffProfile.jsx.
  safe.verification = null;
  return safe;
}

// Bloque 175 (pedido explícito — "vamos a agregar en el panel de vendedor
// una barra de búsqueda para buscar clientes o pedidos o todo lo que se
// registre, hasta secciones o configuraciones dentro del panel"): las
// secciones/configuraciones fijas del panel se buscan del lado del
// frontend (son una lista estática de rutas, VendorSearchBar.jsx) — esto
// solo cubre lo que vive en la base de datos: pedidos (código o número de
// mesa), el nombre/teléfono del cliente que hizo ese pedido, y productos
// por nombre. Buscar "un cliente" es, en la práctica, encontrar SUS
// pedidos (no hay una entidad Customer propia en este proyecto — ver
// Order.customerName/Phone/Email).
export async function searchMyVendor(req, res) {
  const vendor = await resolveMyVendor(req.user.id);
  // Un usuario del equipo solo encuentra lo de las secciones que tiene asignadas (el dueño, todo).
  const sections = req.vendorStaff ? req.vendorStaff.allowedSections : null;
  res.json(await searchVendorPanel(vendor, req.query.q, sections, await staffPointOfRequest(req), await ownOrdersAgentId(req.user)));
}

// Bloque 17 (auditoría de seguridad): este endpoint era el único de todo el
// backend que leía campos de req.body directo, sin z.object(...).parse() —
// inconsistente con el resto del código (createVendor, products, orders,
// verification, etc. siempre validan). No es un problema de permisos (el
// vendor ya se resuelve por userId, nunca por un id que mande el cliente),
// pero sin validar, un whatsapp/email con formato inválido rompía el deep
// link de WhatsApp en Store.jsx/Product.jsx más adelante sin ningún aviso.
const policyDays = (min) => z.number().int("Escribe días enteros.").min(min, `El mínimo es ${min}.`).max(MAX_POLICY_DAYS, `El máximo es ${MAX_POLICY_DAYS} días.`);

const updateVendorSchema = z.object({
  companyName: z.string().min(2).optional(),
  username: z.string().trim().max(40).optional(),
  ownerName: z.string().min(2).optional(),
  // Bloque 29: ver nota en createVendorSchema — opcional acá también, por
  // la misma razón (PATCH parciales existentes como cancelPlan no deben
  // romper por no mandar estos campos).
  // Bloque 165 (bug real reportado en vivo — "Expected string, received
  // null"): faltaba .nullable() acá — VendorSettings.jsx manda `null`
  // (nunca "") a propósito para poder BORRAR el campo, mismo criterio que
  // warrantyTerms un poco más abajo, que sí lo tenía. Sin esto, cualquier
  // guardado con uno de estos 2 campos vacío fallaba con el mensaje crudo
  // de zod tal cual, en vez de guardar null como corresponde.
  ownerIdNumber: z.string().trim().min(1).optional().nullable(),
  companyAddress: z.string().trim().min(1).optional().nullable(),
  // Pin del mapa: las dos juntas o ninguna (null en las dos = quitarlo).
  latitude: z.number().min(-90).max(90).optional().nullable(),
  longitude: z.number().min(-180).max(180).optional().nullable(),
  // Pausar o reanudar los pedidos con entrega (la configuración no se toca).
  deliveryPaused: z.boolean().optional(),
  deliveryPausedNote: z.string().trim().max(200, "Hasta 200 caracteres.").optional().nullable(),
  description: z.string().max(200, "La descripción de la tienda admite hasta 200 caracteres.").optional().nullable(),
  whatsapp: z.string().regex(E164_REGEX, "El WhatsApp debe incluir código de país (ej. +5355512345).").optional(),
  email: emailField().optional(),
  // Solo un enlace https externo o un logo ya subido a /uploads/vendor-branding: cualquier otra ruta del servidor
  // terminaría tratada como "el logo anterior" al subir uno nuevo (auditoría run-2).
  logoUrl: z
    .string()
    .trim()
    .max(500)
    .refine((v) => v === "" || BRANDING_LOGO_PATTERN.test(v) || /^https:\/\/[^\s/]+\.[^\s/]+/.test(v), "El logo debe ser un enlace https o un archivo subido.")
    .optional()
    .nullable(),
  // Bloque 222 (pedido explícito — "elimina que los vendedores puedan
  // cambiar el color de su tienda... ese color lo define el sistema
  // automáticamente y solo el admin puede cambiar el color de una tienda"):
  // `color` se saca del self-service. El sistema lo asigna solo al crear la
  // tienda (ver pickVendorColor en createVendor, más abajo) y de ahí en
  // adelante solo un admin lo puede tocar (updateVendor, admin.controller.js).
  // Bloque 206 (pedido explícito): antes solo se elegía una vez al
  // registrar la tienda — ver createVendorSchema arriba, mismo criterio de
  // sembrado de mesas al prenderlo acá.
  isRestaurant: z.boolean().optional(),
  tableCount: tableCountField.optional(),
  // Bloque 208 (pedido explícito): si el menú digital se ve en la tienda
  // pública o solo escaneando el QR de la mesa.
  menuPublic: z.boolean().optional(),
  // Solo sirve para BAJAR al plan por defecto (ver updateVendor). Ya no es una lista fija de claves: se acepta cualquier
  // clave bien formada y updateVendor decide; subir de plan nunca pasa por aquí (se paga desde Verificación o Suscripción).
  planType: z.string().trim().regex(PLAN_KEY_PATTERN, "Ese plan no existe.").optional(),
  // Bloque 68: 3ra opción — BOTH (WhatsApp + panel). Ver el enum en
  // schema.prisma para lo que decide cada valor ahora (ya no gatea si se
  // crea el Order, eso siempre pasa; solo qué le ofrece la confirmación).
  // WHATSAPP era "Solo WhatsApp"; si llega de una pantalla vieja se guarda como BOTH (el pedido igual entra al panel).
  orderDestination: z.enum(["WHATSAPP", "PANEL", "BOTH"]).transform((v) => (v === "WHATSAPP" ? "BOTH" : v)).optional(),
  // Bloque 302: correo a la tienda por cada pedido nuevo (web o API de un socio).
  notifyNewOrderEmail: z.boolean().optional(),
  checkoutPaymentOptions: z.array(z.string().trim().min(1).max(40)).min(1, "Deja al menos una forma de coordinar el pago.").optional(),
  acceptedPaymentMethods: z.array(z.string().trim().min(1)).optional(),
  // Bloque 65: cambiar la moneda operativa de la tienda DESPUÉS del registro
  // — a propósito nunca convierte los precios de los productos ya cargados
  // (VendorSettings.jsx avisa esto explícito), solo cambia la etiqueta de
  // los productos nuevos/editados en adelante (ver products.controller.js).
  currency: z.string().trim().min(1).max(12).optional(),
  provinceId: z.string().optional(),
  municipalityId: z.string().optional().nullable(),
  // Bloque 18: el vendedor puede cambiar su tipo de negocio después del
  // registro desde VendorSettings.jsx.
  businessCategoryId: z.string().optional(),
  // Sección "Garantías" — ver nota en schema.prisma. Opcionales acá (mismo
  // criterio que ownerIdNumber/companyAddress) porque el gate real que
  // importa es invoices.controller.js justo antes de generar el PDF.
  warrantyTerms: z.string().trim().min(1).optional().nullable(),
  warrantyDefaultDays: z.number().int().positive().optional().nullable(),
  // Entregas y devoluciones de la tienda (lib/storePolicy.js). La coherencia entre campos la revisa storePolicyData.
  deliveryPrepDays: policyDays(0).optional().nullable(),
  deliveryMinDays: policyDays(0).optional().nullable(),
  deliveryMaxDays: policyDays(0).optional().nullable(),
  returnsAccepted: z.boolean().optional().nullable(),
  returnDays: policyDays(1).optional().nullable(),
  returnCondition: z.enum(["UNUSED", "USED", "DEFECT"]).optional().nullable(),
  returnRefundType: z.enum(["MONEY", "EXCHANGE", "CREDIT"]).optional().nullable(),
  returnShippingBy: z.enum(["STORE", "CUSTOMER"]).optional().nullable(),
  returnMethod: z.enum(["STORE", "COURIER", "BOTH"]).optional().nullable(),
  returnTerms: z.string().trim().max(2000, "Hasta 2000 caracteres.").optional().nullable(),
  // Bloque 77 (pedido explícito): el vendedor la prende/apaga desde
  // VendorSettings.jsx — nunca afecta si la tienda funciona (sigue
  // aceptando pedidos, reseñas, etc.), solo si aparece en el catálogo
  // público/buscador/recomendaciones de IA (ver los ~9 puntos filtrados en
  // vendors/search/businessCategories/assistant.controller.js).
  isPrivate: z.boolean().optional(),
  // Envío de toda la tienda (ver lib/shipping.js). null = cada producto define el suyo.
  storeShippingMode: z.enum(["FIXED", "COORDINATE"]).nullable().optional(),
  storeShippingLocal: z.number().min(0).max(1_000_000).nullable().optional(),
  storeShippingOther: z.number().min(0).max(1_000_000).nullable().optional(),
  storeShippingCurrency: z.string().trim().min(1).max(12).nullable().optional(),
  shippingOriginProvinceId: z.string().min(1).nullable().optional(),
  // Redes de la tienda: texto libre por red, se valida y normaliza en normalizeSocialLinks.
  socialLinks: z.record(z.object({ url: z.string().max(300), enabled: z.boolean().optional() })).nullable().optional(),
});

// Envío de tienda al guardar la configuración: el fijo exige los dos precios y una moneda habilitada; "a coordinar" y "por
// producto" no guardan precios. Activarlo suspende el envío de cada producto (sin borrarlo).
// Plazos y devoluciones: se guardan completos o vacíos. A medias, el cliente leería una condición que no dice nada.
function storePolicyData(data, vendor) {
  const out = {};
  const has = (v) => v !== null && v !== undefined;
  const delivery = ["deliveryPrepDays", "deliveryMinDays", "deliveryMaxDays"];
  if (delivery.some((f) => data[f] !== undefined)) {
    const next = Object.fromEntries(delivery.map((f) => [f, data[f] === undefined ? vendor[f] : data[f]]));
    const filled = delivery.filter((f) => has(next[f])).length;
    if (filled > 0 && filled < 3) throw new AppError("Completa los tres datos del plazo de entrega o déjalos todos vacíos.", 400);
    if (filled === 3 && next.deliveryMinDays > next.deliveryMaxDays) throw new AppError("En el plazo de entrega, el primer número no puede ser mayor que el segundo.", 400);
    Object.assign(out, next);
  }
  if (data.returnsAccepted !== undefined) {
    if (data.returnsAccepted) {
      const next = Object.fromEntries(["returnDays", "returnCondition", "returnRefundType", "returnShippingBy", "returnMethod"].map((f) => [f, data[f] === undefined ? vendor[f] : data[f]]));
      if (!has(next.returnDays)) throw new AppError("Indica cuántos días tiene el cliente para devolver un producto.", 400);
      if (Object.values(next).some((v) => !has(v))) throw new AppError("Completa cómo son tus devoluciones: en qué estado aceptas el producto, qué recibe el cliente, cómo lo devuelve y quién paga.", 400);
      const warranty = (f) => (data[f] === undefined ? vendor[f] : data[f]);
      if (next.returnCondition === "DEFECT" && !warranty("warrantyDefaultDays") && !warranty("warrantyTerms")) throw new AppError("Si solo aceptas devoluciones por defectos que cubre la garantía, completa también la garantía.", 400);
      Object.assign(out, { returnsAccepted: true, ...next });
    } else {
      Object.assign(out, { returnsAccepted: data.returnsAccepted, returnDays: null, returnCondition: null, returnRefundType: null, returnShippingBy: null, returnMethod: null });
    }
  }
  if (data.returnTerms !== undefined) out.returnTerms = data.returnTerms || null;
  return out;
}

async function storeShippingData(data, vendor = null) {
  const out = {};
  if (data.shippingOriginProvinceId !== undefined) {
    if (data.shippingOriginProvinceId && !(await prisma.province.findUnique({ where: { id: data.shippingOriginProvinceId }, select: { id: true } }))) {
      throw new AppError("La provincia desde donde envías no existe.", 400);
    }
    out.shippingOriginProvinceId = data.shippingOriginProvinceId;
  }
  if (data.storeShippingMode === undefined) return out;
  const mode = data.storeShippingMode;
  if (mode !== "FIXED") return { ...out, storeShippingMode: mode, storeShippingLocal: null, storeShippingOther: null, storeShippingCurrency: null };
  const error = fixedShippingError({ mode, local: data.storeShippingLocal, other: data.storeShippingOther, currency: data.storeShippingCurrency });
  if (error) throw new AppError(error, 400);
  if (data.storeShippingCurrency !== vendor?.storeShippingCurrency) await assertCurrencyAllowed(data.storeShippingCurrency);
  return { ...out, storeShippingMode: mode, storeShippingLocal: data.storeShippingLocal, storeShippingOther: data.storeShippingOther, storeShippingCurrency: data.storeShippingCurrency };
}

export async function updateMyVendor(req, res) {
  const vendor = await prisma.vendor.findUnique({ where: { userId: req.user.id } });
  if (!vendor) throw new AppError("No tienes una tienda registrada.", 404);

  const data = updateVendorSchema.parse(req.user.support ? withoutEmptyProtected(req.body) : req.body);
  if (req.user.support) assertSupportVendorChanges(data, vendor, normalizeSocialLinks);
  // "" llega seguido desde formularios que mandan el form entero con
  // spread (VendorSettings.jsx) — tratarlo como "no cambiar" en vez de
  // intentar guardar un id vacío (rompería la foreign key).
  if (data.businessCategoryId === "") data.businessCategoryId = undefined;
  if ((data.latitude === undefined) !== (data.longitude === undefined) || (data.latitude === null) !== (data.longitude === null)) throw new AppError("La ubicación necesita latitud y longitud juntas.", 400);

  if (data.businessCategoryId) {
    const businessCategory = await prisma.businessCategory.findUnique({ where: { id: data.businessCategoryId } });
    if (!businessCategory) throw new AppError("Ese tipo de negocio no existe.", 400);
  }

  if (data.currency && data.currency !== vendor.currency) await assertCurrencyAllowed(data.currency);
  // Formas de cobro: las nuevas tienen que estar activas; las que la tienda ya tenía se pueden conservar.
  if (data.checkoutPaymentOptions) {
    const kept = new Set(vendor.checkoutPaymentOptions ?? []);
    await assertActiveCheckoutPayments(data.checkoutPaymentOptions.filter((c) => !kept.has(c)));
  }

  // Nombre, WhatsApp, correo y documento del responsable no pueden ser los de otra tienda. Solo se comprueba lo que cambia: el
  // formulario manda todo en cada guardado y una coincidencia vieja no debe impedir guardar otra cosa.
  const changed = (key) => data[key] != null && String(data[key]).trim() !== String(vendor[key] ?? "").trim();
  const newUsername = data.username !== undefined && normalizeUsername(data.username) !== vendor.slug ? normalizeUsername(data.username) : undefined;
  await assertVendorUnique(
    {
      companyName: changed("companyName") ? data.companyName : undefined,
      whatsapp: changed("whatsapp") ? data.whatsapp : undefined,
      email: changed("email") ? data.email : undefined,
      ownerIdNumber: changed("ownerIdNumber") ? data.ownerIdNumber : undefined,
      username: newUsername,
      ownerUserId: vendor.userId,
    },
    vendor.id
  );
  // Lo que cambia tampoco puede ser un dato de la lista negra (de otra persona).
  await assertNotBlacklisted(
    {
      email: changed("email") ? data.email : undefined,
      phone: changed("whatsapp") ? data.whatsapp : undefined,
      idNumber: changed("ownerIdNumber") ? data.ownerIdNumber : undefined,
      storeName: changed("companyName") ? data.companyName : undefined,
      username: newUsername,
    },
    { userId: vendor.userId, vendorId: vendor.id }
  );

  // Bloque 153 (pedido explícito — "todos los datos de la tienda no se
  // pueden modificar después de estar verificadas sin aprobación del
  // admin... para prevenir fraudes"): candado sobre los 4 datos de
  // IDENTIDAD (nunca los operativos — descripción, WhatsApp, logo, métodos
  // de pago, etc. siguen editables libremente) una vez que la tienda ya
  // tiene el badge. Solo bloquea si de verdad se intenta CAMBIAR el valor
  // — VendorSettings.jsx/VendorProfile.jsx mandan el formulario entero con
  // spread en cada guardado, así que estos campos siempre viajan en el
  // body aunque el vendedor solo haya tocado otro campo; comparar contra
  // el valor actual evita romper ese guardado normal. Corregirlos de
  // verdad requiere la nueva solicitud de cambio (ver
  // requestVendorChange más abajo).
  if (vendor.verificationStatus === "VERIFIED") {
    const locked = { companyName: vendor.companyName, ownerName: vendor.ownerName, ownerIdNumber: vendor.ownerIdNumber, companyAddress: vendor.companyAddress };
    // Bloque 165 (bug real reportado en vivo — con captura): `current &&`
    // es lo que faltaba acá. Sin esto, una tienda verificada CON un campo
    // de identidad vacío (nunca se lo pidieron al registrarse — bug
    // aparte, ya corregido en submitVerification/createVendorSchema, pero
    // esto sigue haciendo falta para las tiendas viejas que ya quedaron
    // así) quedaba en un callejón sin salida: no podía completarlo ella
    // misma (este candado lo rechazaba igual, tratándolo como "cambiar" un
    // valor que en realidad nunca existió) NI vía la solicitud de cambio
    // (pensada para CORREGIR un dato ya cargado, no para cargar uno por
    // primera vez). Ahora el candado solo aplica cuando hay algo real que
    // proteger — completar un campo vacío nunca cuenta como fraude.
    const attempted = Object.entries(locked).find(([key, current]) => current && data[key] !== undefined && data[key] !== current);
    if (attempted) {
      throw new AppError(
        "Tu tienda ya está verificada — el nombre, el responsable, su ID y la dirección no se pueden cambiar sin aprobación del admin. Envía una solicitud de cambio desde tu perfil.",
        409
      );
    }
  }

  // El upgrade a un plan de pago solo lo otorga una verificación KYC aprobada o un pago (ver
  // verification.controller.js) — acá solo se permite bajar al plan por defecto (isDefault, hoy el Básico).
  // Bloque 66 (pedido explícito): si la tienda tiene un ciclo pagado en curso (VERIFIED o un plan de pago
  // sin insignia con su periodo vigente), bajar al plan por defecto queda DIFERIDO (ver más abajo) — planType se mantiene en el plan de pago
  // acá, el cron/webhook lo cambia recién al llegar la fecha real de
  // vencimiento (Vendor.nextPaymentDueDate).
  // Cualquier otra clave (un plan de pago, inexistente o archivado) se ignora igual que antes se ignoraba "BUSINESS".
  const defaultPlanKey = await getDefaultPlanKey();
  const wantsDefaultPlan = data.planType !== undefined && data.planType === defaultPlanKey;
  // Ciclo pagado en curso: la insignia (VERIFIED) o un plan de pago con su periodo vigente (isPremiumActive cubre los
  // planes de pago sin insignia, que se pagan desde Suscripción sin pasar por la verificación). Con un ciclo en curso la
  // bajada se difiere al final de lo pagado, como en cancelMySubscription; bajarla al momento le quitaba días ya pagados.
  const paidRunning = vendor.verificationStatus === "VERIFIED" || isPremiumActive(vendor);
  const planType = wantsDefaultPlan && !paidRunning && vendor.planType !== defaultPlanKey ? defaultPlanKey : undefined;

  // Bloque 206: mismo sembrado de mesas que createVendor, para el caso de
  // "se hace restaurante recién ahora" — el chequeo de 0 mesas existentes
  // evita chocar con @@unique([vendorId, tableNumber]) si ya tuvo mesas
  // antes (se desactivó y se vuelve a activar).
  // Igual que en createVendor: se crean todas y el plan decide cuántas se usan.
  let seedTables;
  if (data.isRestaurant === true && !vendor.isRestaurant && data.tableCount) {
    const existingTableCount = await prisma.table.count({ where: { vendorId: vendor.id } });
    if (existingTableCount === 0) {
      seedTables = Array.from({ length: data.tableCount }, (_, i) => ({ tableNumber: i + 1 }));
    }
  }

  // Bloque 52 (pedido explícito — "si el perfil de la tienda van a ser
  // públicos o privados... si los pedidos pueden ser por WhatsApp o solo el
  // panel... configuraciones que llevarán las tiendas"): antes estos 3
  // campos se guardaban tal cual los mandara el vendedor, sin ningún gate de
  // plan — ahora se recortan contra lo que PlanConfig habilita para el plan
  // ACTUAL de la tienda (nunca el que está pidiendo, si está cambiando de
  // plan en este mismo guardado).
  const planConfig = await getPlanConfig(planType ?? vendor.planType);
  const isPrivate = data.isPrivate !== undefined ? (planConfig?.allowPublicProfile ? data.isPrivate : false) : undefined;
  let orderDestination = data.orderDestination;
  // El panel lo tiene toda tienda; el plan solo decide si puede ofrecer además el botón de WhatsApp.
  if (orderDestination === "BOTH" && planConfig && !planConfig.allowWhatsappOrders) {
    throw new AppError(`Tu plan ${planConfig.displayName ?? vendor.planType} no incluye el botón para enviar el pedido por WhatsApp.`, 403);
  }

  let updated = await prisma.vendor.update({
    where: { id: vendor.id },
    data: {
      companyName: data.companyName,
      ownerName: data.ownerName,
      ownerIdNumber: data.ownerIdNumber,
      companyAddress: data.companyAddress,
      latitude: data.latitude,
      longitude: data.longitude,
      deliveryPausedAt: data.deliveryPaused === undefined ? undefined : data.deliveryPaused ? vendor.deliveryPausedAt ?? new Date() : null,
      deliveryPausedNote: data.deliveryPaused === false ? null : data.deliveryPausedNote === undefined ? undefined : data.deliveryPausedNote || null,
      description: data.description,
      whatsapp: data.whatsapp,
      email: data.email,
      logoUrl: data.logoUrl,
      isRestaurant: data.isRestaurant,
      tableCount: data.tableCount,
      // Sin mesas no hay "menú oculto": dejarlo apagado escondía esos productos de la tienda sin forma de cambiarlo.
      menuPublic: (data.isRestaurant ?? vendor.isRestaurant) ? data.menuPublic : true,
      tables: seedTables ? { create: seedTables } : undefined,
      // planType no se escribe aquí: la bajada va por applyPlanDowngrade (más abajo).
      orderDestination,
      notifyNewOrderEmail: data.notifyNewOrderEmail,
      checkoutPaymentOptions: data.checkoutPaymentOptions ? [...new Set(data.checkoutPaymentOptions)] : undefined,
      acceptedPaymentMethods: data.acceptedPaymentMethods,
      currency: data.currency,
      businessCategoryId: data.businessCategoryId,
      warrantyTerms: data.warrantyTerms,
      warrantyDefaultDays: data.warrantyDefaultDays,
      isPrivate,
      ...(await storeShippingData(data, vendor)),
      ...storePolicyData(data, vendor),
      // Usuario nuevo: pasa a ser el enlace y el anterior sigue llevando a la tienda.
      ...(newUsername ? { slug: newUsername, previousSlugs: [...new Set([...(vendor.previousSlugs ?? []), vendor.slug])].filter((x) => x !== newUsername) } : {}),
      socialLinks: data.socialLinks === undefined ? undefined : normalizeSocialLinks(data.socialLinks, vendor.socialLinks) ?? Prisma.DbNull,
    },
  });

  // Bajada inmediata al plan por defecto (sin ciclo pagado vigente): la misma función que usan el admin, la tarea diaria y
  // el aviso de Stripe. Antes aquí solo se escribía planType y se recalculaba el cupo de productos; applyPlanDowngrade además
  // cancela la suscripción de tarjeta que quedara viva (si no, Stripe seguía cobrando y su renovación volvía a subir el
  // plan), limpia la fecha de cobro y la etapa del cobro de planes sin insignia, apaga las ofertas de tienda que el plan
  // por defecto no permite, levanta una suspensión por falta de pago y anota el cambio ("vendor_request") en el historial.
  // No avisa a la tienda: adminNoticeToVendor solo escribe cuando un admin marca "Avisar a la tienda", y aquí lo pidió ella.
  if (planType) {
    const defaultName = await planDisplayName(planType);
    updated =
      (await applyPlanDowngrade(vendor.id, {
        actorId: req.user.id,
        source: "VENDOR_ACTION",
        reason: `La tienda eligió el plan ${defaultName}.`,
        planChangeReason: "vendor_request",
      })) ?? updated;
  }

  if (wantsDefaultPlan && paidRunning) {
    // Bloque 66 (pedido explícito): "Cancelar suscripción" ya NO revoca el
    // acceso de inmediato — la tienda sigue con su plan de pago hasta
    // Vendor.nextPaymentDueDate. Se registra la intención (cancelAtPeriodEnd)
    // y, si paga con Stripe, se agenda su cancelación NATIVA
    // (cancel_at_period_end) — Stripe sigue facturando/vigente hasta el
    // final del ciclo ya pagado y recién ahí dispara
    // customer.subscription.deleted (handleSubscriptionDeleted), que revoca
    // el badge de verdad. El cron de verificationPayment.job.js cubre el
    // caso CUP (sin Stripe de por medio).
    if (!vendor.cancelAtPeriodEnd) {
      if (vendor.stripeSubscriptionId) await scheduleStripeSubscriptionCancellation(vendor.stripeSubscriptionId);
      updated = await prisma.vendor.update({ where: { id: vendor.id }, data: { cancelAtPeriodEnd: true } });
    }
    // Un plan de pago sin insignia con su periodo vigente puede tener además una verificación en curso (por ejemplo, el
    // pago pendiente para subir de plan). Antes esta rama era solo para VERIFIED y ese caso caía en la de abajo, que la
    // cerraba; si quedara abierta, el admin podría aprobarla y subirle el plan a una tienda que pidió bajar. Se cierra
    // igual que abajo, pero sin tocar stripeSubscriptionId: es el cobro del plan vigente y Stripe lo cancela al final del
    // periodo (agendado arriba).
    if (vendor.verificationStatus !== "VERIFIED" && !["NOT_STARTED", "REJECTED", "PLAN_ENDED"].includes(vendor.verificationStatus)) {
      updated = await transitionVendorVerification(vendor.id, "NOT_STARTED", { actorId: req.user.id, source: "VENDOR_ACTION" });
    }
  } else if (wantsDefaultPlan && !["NOT_STARTED", "REJECTED", "PLAN_ENDED"].includes(vendor.verificationStatus)) {
    // Bloque 64 (mismo criterio que revoke-business del admin): todavía en
    // documentos/pago (nunca llegó a VERIFIED) — no hay ciclo pago vigente
    // que honrar, así que cancelar acá sigue siendo inmediato: vuelve a
    // NOT_STARTED de verdad y cancela cualquier suscripción de Stripe que
    // hubiera quedado a medias. Si la tienda bajó arriba (planType), applyPlanDowngrade ya la canceló y la borró: cancelarla
    // otra vez fallaría con una suscripción que Stripe ya dio por terminada.
    if (vendor.stripeSubscriptionId && !planType) await cancelStripeSubscription(vendor.stripeSubscriptionId);
    updated = await transitionVendorVerification(vendor.id, "NOT_STARTED", {
      actorId: req.user.id,
      source: "VENDOR_ACTION",
      extraData: { stripeSubscriptionId: null },
    });
  }

  if (data.provinceId) {
    const location = await prisma.vendorLocation.findFirst({ where: { vendorId: vendor.id } });
    if (location) {
      await prisma.vendorLocation.update({
        where: { id: location.id },
        data: { provinceId: data.provinceId, municipalityId: data.municipalityId ?? null },
      });
    }
  }

  logActivity({
    actorId: req.user.id,
    actorRole: actorRoleForVendorAction(req),
    vendorId: vendor.id,
    action: "vendor_settings_updated",
    description: `Actualizó la configuración de "${vendor.companyName}"`,
  });

  // Bloque 235: este guardado pudo haber completado el checklist del trial
  // (descripción, dirección legal, etc.) — se espera (mismo criterio que
  // archiveVerificationSubmission en verification.controller.js: await +
  // catch mudo) para que la activación ya esté escrita en la base cuando
  // el frontend vuelva a pedir el estado del trial, pero sin que una falla
  // acá rompa el guardado normal.
  await maybeAutoActivateTrial(vendor.id).catch(() => {});

  res.json({ vendor: withComputedVendorFields(updated) });
}

// --- Solicitudes de cambio de identidad (Bloque 153, pedido explícito) ----
// "todos los datos de la tienda no se pueden modificar después de estar
// verificadas sin aprobación del admin... si se desea cambiar el nombre o
// algo o responsable se debe enviar la solicitud al admin para prevenir
// fraudes y en caso dado subir fotos del nuevo responsable y foto del ID."
// Solo los 4 campos que updateMyVendor bloquea una vez VERIFIED — cada uno
// opcional en el patch (null/undefined = "no quiero cambiar este"). Las
// fotos del NUEVO responsable son opcionales acá también (compact acá
// mismo, no hace falta cambiar de responsable para corregir, por ejemplo,
// solo la dirección).
const changeRequestSchema = z.object({
  companyName: z.string().trim().min(2).optional(),
  ownerName: z.string().trim().min(2).optional(),
  ownerIdNumber: z.string().trim().min(1).optional(),
  companyAddress: z.string().trim().min(1).optional(),
  reason: z.string().trim().max(500).optional(),
});

// Solo una solicitud PENDING a la vez — evita que el vendedor mande varias
// sueltas mientras el admin todavía no revisó la primera (confundiría cuál
// es la vigente).
export async function requestVendorChange(req, res) {
  const vendor = await prisma.vendor.findUnique({ where: { userId: req.user.id } });
  if (!vendor) throw new AppError("No tienes una tienda registrada.", 404);
  if (vendor.verificationStatus !== "VERIFIED") {
    throw new AppError("Esto es solo para tiendas ya verificadas — mientras no lo estés, edita tus datos directamente desde tu perfil.", 409);
  }

  const existing = await prisma.vendorChangeRequest.findFirst({ where: { vendorId: vendor.id, status: "PENDING" } });
  if (existing) throw new AppError("Ya tienes una solicitud de cambio esperando revisión — espera a que el equipo la resuelva.", 409);

  const data = changeRequestSchema.parse(req.body);
  const hasAnyField = data.companyName || data.ownerName || data.ownerIdNumber || data.companyAddress;
  if (!hasAnyField) throw new AppError("Indica al menos un dato que quieras cambiar.", 400);

  const selfieFile = req.files?.newOwnerSelfie?.[0];
  const idFile = req.files?.newOwnerIdPhoto?.[0];
  // Cambiar quién es el responsable es más sensible que corregir un dato
  // de texto (dirección mal tipeada, por ejemplo) — ahí sí hacen falta las
  // 2 fotos del nuevo responsable para que el admin pueda confirmar que es
  // una persona real y no solo un nombre distinto en un campo de texto.
  if (data.ownerName && data.ownerName !== vendor.ownerName && (!selfieFile || !idFile)) {
    throw new AppError("Para cambiar el responsable del negocio, sube una foto de esa persona y una foto de su identificación.", 400);
  }

  const request = await prisma.vendorChangeRequest.create({
    data: {
      vendorId: vendor.id,
      companyName: data.companyName ?? null,
      ownerName: data.ownerName ?? null,
      ownerIdNumber: data.ownerIdNumber ?? null,
      companyAddress: data.companyAddress ?? null,
      reason: data.reason ?? null,
      newOwnerSelfieUrl: selfieFile?.filename ?? null,
      newOwnerIdPhotoUrl: idFile?.filename ?? null,
    },
  });

  await notifyAdminActionNeeded(
    "Solicitud de cambio de datos — tienda verificada",
    `${vendor.companyName} pidió cambiar datos de identidad (verificada) — revísalo en el panel de administración.`,
    vendor.id
  );
  logActivity({
    actorId: req.user.id,
    actorRole: actorRoleForVendorAction(req),
    vendorId: vendor.id,
    action: "vendor_change_requested",
    description: `Solicitó cambiar: ${Object.keys(data).filter((k) => k !== "reason" && data[k]).join(", ")}`,
  });

  res.status(201).json({ changeRequest: request });
}

// El vendedor consulta el estado de su solicitud más reciente (para poder
// mostrar "en revisión" en su perfil en vez de dejarlo adivinar).
export async function getMyChangeRequest(req, res) {
  const vendor = await prisma.vendor.findUnique({ where: { userId: req.user.id } });
  if (!vendor) throw new AppError("No tienes una tienda registrada.", 404);
  const request = await prisma.vendorChangeRequest.findFirst({ where: { vendorId: vendor.id }, orderBy: { createdAt: "desc" } });
  res.json({ changeRequest: request });
}

// Mismo criterio que getVerificationFile — privado, dueño de la tienda o
// admin, nunca URL pública.
export async function getVendorChangeRequestFile(req, res) {
  const { id, type } = req.params;
  const request = await prisma.vendorChangeRequest.findUnique({ where: { id }, include: { vendor: true } });
  if (!request) throw new AppError("No encontrado.", 404);

  const isOwner = request.vendor.userId === req.user.id;
  const isAdmin = req.user.role === "ADMIN";
  if (!isOwner && !isAdmin) throw new AppError("No tienes permiso para ver este documento.", 403);

  const filename = type === "selfie" ? request.newOwnerSelfieUrl : request.newOwnerIdPhotoUrl;
  if (!filename) throw new AppError("Documento no encontrado.", 404);

  let buffer;
  try {
    buffer = await readFile(join(KYC_UPLOAD_DIR, filename));
  } catch {
    throw new AppError("Documento no encontrado.", 404);
  }
  const ext = filename.split(".").pop()?.toLowerCase();
  const contentType = { jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", webp: "image/webp" }[ext] ?? "application/octet-stream";
  res.setHeader("Content-Type", contentType);
  res.setHeader("Cache-Control", "no-store");
  res.send(buffer);
}

// Bloque 133: mismo patrón EXACTO que ya usa el admin para el logo de la
// plataforma (updateBrandingLogo, settings.controller.js) — subir archivo
// es la alternativa a pegar un link (PATCH /vendor/me con logoUrl como
// string plano, ver updateVendorSchema arriba). Se guarda la ruta relativa
// completa (no solo el nombre del archivo) porque es el mismo criterio que
// ya usan las imágenes de producto (addProductImages) — el frontend
// resuelve absoluta vs. relativa con imgUrl() de todas formas, así que no
// hace falta un formatter aparte acá.
export async function uploadVendorLogo(req, res) {
  if (!req.file) throw new AppError("Sube un archivo de logo.", 400);
  const vendor = await prisma.vendor.findUnique({ where: { userId: req.user.id } });
  if (!vendor) throw new AppError("No tienes una tienda registrada.", 404);

  const updated = await prisma.vendor.update({
    where: { id: vendor.id },
    data: { logoUrl: `/uploads/vendor-branding/${req.file.filename}` },
  });
  // El logo anterior ya no se usa: se borra del disco, pero solo si de verdad era un logo subido por la tienda.
  if (brandingLogoDiskPath(vendor.logoUrl)) void deleteUploadedImages([vendor.logoUrl]);
  // Bloque 235: el logo es un requisito del checklist del trial (ver
  // trialEligibility.service.js) — podría ser justo lo último que faltaba.
  await maybeAutoActivateTrial(vendor.id).catch(() => {});
  res.json({ vendor: withComputedVendorFields(updated) });
}

// Bloque 235 (pedido explícito — trial gratuito de 30 días del Plan
// Premium): 4 endpoints nuevos para el ciclo de vida del trial, todos
// "/me/trial*" — mismo criterio de auth que uploadVendorLogo (solo el
// dueño/admin de la tienda, nunca un usuario de sistema, ver vendors.routes.js).
// GET /vendors/me/rating: calificación real de la tienda (promedio, cantidad, desglose) y las últimas reseñas de 1 a 3
// estrellas, que son las que bajan el promedio, para que la tienda sepa qué responder o mejorar.
export async function getMyRating(req, res) {
  const vendor = await resolveMyVendor(req.user.id);
  const [summary, low] = await Promise.all([
    ratingSummary({ vendorId: vendor.id }),
    prisma.review.findMany({
      where: { vendorId: vendor.id, isHidden: false, rating: { lte: 3, not: null } },
      orderBy: { createdAt: "desc" },
      take: 3,
      select: { id: true, rating: true, title: true, comment: true, createdAt: true, vendorReply: true, productName: true, product: { select: { name: true } } },
    }),
  ]);
  res.json({ rating: { ...summary, low: low.map((r) => ({ ...r, productName: r.product?.name ?? r.productName ?? null, product: undefined })) } });
}

export async function getMyTrial(req, res) {
  const vendor = await prisma.vendor.findUnique({ where: { userId: req.user.id } });
  if (!vendor) throw new AppError("No tienes una tienda registrada.", 404);

  const startOfToday = new Date();
  startOfToday.setHours(0, 0, 0, 0);
  // eligibleForOffer: nunca aceptó el trial todavía, Y (nunca lo rechazó, O
  // lo rechazó antes de hoy) — "se vuelve a mostrar, pero como mucho 1 vez
  // por día", pedido explícito.
  // Una tienda que ya tiene o tuvo Premium (pagado o de prueba) nunca ve la oferta.
  const hadPremium = await hasHadPremium(vendor.id);
  // Sin plan gratis: con el pago previo exigido ya no se ofrece la prueba gratis.
  const noFreeTrial = (await getActivationSettings()).required;
  const eligibleForOffer =
    !noFreeTrial && !hadPremium && !vendor.trialStartedAt && (!vendor.trialOfferDismissedAt || vendor.trialOfferDismissedAt < startOfToday);

  const checklist = await getTrialChecklist(vendor.id);
  res.json({
    trial: {
      eligibleForOffer,
      trialStartedAt: vendor.trialStartedAt,
      trialEndsAt: vendor.trialEndsAt,
      trialWelcomeSeenAt: vendor.trialWelcomeSeenAt,
      // "CARD": registra la tarjeta (0 USD hoy) y al terminar la prueba se cobra solo; "CUP": sin tarjeta, paga a mano.
      trialBilling: vendor.trialBilling ?? (vendor.trialStartedAt ? "CUP" : null),
      checklist,
      checklistComplete: checklist.length > 0 && checklist.every((item) => item.done),
      // Prueba con tarjeta y todos los pasos hechos: falta registrar la tarjeta en Stripe para activarla.
      needsCard: !hadPremium && vendor.trialBilling === "CARD" && !vendor.trialEndsAt && vendor.verificationStatus !== "VERIFIED" && checklist.length > 0 && checklist.every((item) => item.done),
    },
  });
}

export async function declineTrialOffer(req, res) {
  const vendor = await prisma.vendor.findUnique({ where: { userId: req.user.id } });
  if (!vendor) throw new AppError("No tienes una tienda registrada.", 404);
  await prisma.vendor.update({ where: { id: vendor.id }, data: { trialOfferDismissedAt: new Date() } });
  res.json({ ok: true });
}

// Al aceptar, la tienda elige cómo pagará después de la prueba: con tarjeta (la registra en Stripe con 0 USD hoy y al día
// 31 se cobra sola) o en CUP (sin tarjeta; al terminar paga a mano).
const acceptTrialSchema = z.object({ billing: z.enum(["CARD", "CUP"]).default("CUP") });

export async function acceptTrialOffer(req, res) {
  const vendor = await prisma.vendor.findUnique({ where: { userId: req.user.id } });
  if (!vendor) throw new AppError("No tienes una tienda registrada.", 404);
  const { billing } = acceptTrialSchema.parse(req.body ?? {});
  if ((await getActivationSettings()).required) throw new AppError("Ya no ofrecemos la prueba gratis. Elige tu plan desde Suscripción.", 409);
  // Una pestaña vieja con la oferta abierta no puede aceptarla si la tienda ya tiene o tuvo Premium.
  // El nombre del plan de prueba sale de la base (isTrialPlan), no de un texto fijo.
  if (await hasHadPremium(vendor.id)) throw new AppError(`Tu tienda ya tiene o tuvo un plan de pago: la prueba gratis del plan ${await planDisplayName(await getTrialPlanKey())} es solo para tiendas nuevas.`, 409);
  // Idempotente a propósito — un doble clic/doble request nunca pisa un
  // trialStartedAt que ya existía.
  if (!vendor.trialStartedAt) {
    await prisma.vendor.update({ where: { id: vendor.id }, data: { trialStartedAt: new Date(), trialBilling: billing } });
    // El admin se entera siempre (correo, campana y aviso push): la prueba se activa sola al completar los requisitos, sin
    // revisión humana, así que este es el momento de mirar quién la pidió.
    void notifyAdminActionNeeded(
      `Tienda aceptó la prueba gratis: ${vendor.companyName}`,
      `${vendor.companyName} aceptó la prueba gratis de ${await getTrialDays()} días del plan ${await planDisplayName(await getTrialPlanKey())} (después paga ${billing === "CARD" ? "con tarjeta, cobro automático" : "en CUP, a mano"}). Se activará cuando complete todos los requisitos (datos, documento, selfie, logo y un producto publicado)${billing === "CARD" ? " y registre su tarjeta" : ""}.`,
      vendor.id,
      { url: `/admin/tiendas/${vendor.id}` }
    ).catch(() => {});
    // Por si ya tenía TODO completo de antes (caso raro, pero posible: una
    // tienda vieja que ya cumplía el checklist antes de que este feature
    // existiera) — no hace falta esperar a la próxima escritura de perfil.
    await maybeAutoActivateTrial(vendor.id).catch(() => {});
  }
  res.json({ ok: true });
}

export async function markTrialWelcomeSeen(req, res) {
  const vendor = await prisma.vendor.findUnique({ where: { userId: req.user.id } });
  if (!vendor) throw new AppError("No tienes una tienda registrada.", 404);
  await prisma.vendor.update({ where: { id: vendor.id }, data: { trialWelcomeSeenAt: new Date() } });
  res.json({ ok: true });
}

// Bloque 171: reemplaza el upsert por-día de antes (que asumía un solo
// tramo por día, la clave compuesta vendorId_dayOfWeek ya no existe) por un
// reemplazo completo — mismo criterio que replacePriceTiers
// (products.controller.js): se borran todas las filas de este vendedor y se
// recrean desde cero con lo que mandó el formulario, dentro de una
// transacción.
export async function updateSchedule(req, res) {
  const vendor = await prisma.vendor.findUnique({ where: { userId: req.user.id } });
  if (!vendor) throw new AppError("No tienes una tienda registrada.", 404);
  await assertPlanAllows(vendor, "allowSchedules", "Tu plan actual no incluye horarios de atención.");

  const { days } = scheduleSchema.parse(req.body);
  const rows = flattenScheduleDays(days);

  await prisma.$transaction([
    prisma.vendorSchedule.deleteMany({ where: { vendorId: vendor.id } }),
    prisma.vendorSchedule.createMany({ data: rows.map((r) => ({ ...r, vendorId: vendor.id })) }),
  ]);

  const schedules = await prisma.vendorSchedule.findMany({ where: { vendorId: vendor.id }, orderBy: { dayOfWeek: "asc" } });
  res.json({ schedules });
}

// Bloque 15: ventana de análisis reciente para productos de alta demanda /
// clientes potenciales — mismo patrón que REGULAR_PLAN_PRODUCT_LIMIT en
// products.controller.js. Bloque 228: LOW_STOCK_THRESHOLD se centralizó en
// constants/inventory.js (antes vivía duplicado acá y en otros 2 archivos).
const ANALYTICS_WINDOW_DAYS = 30;

// Bloque 230 (Fase 3, pedido explícito — "score de salud de tienda para el
// vendedor (semáforo) — reutiliza completitud, cancelaciones, stock que ya
// calculas"): 3 señales que YA existían por separado en este archivo
// (completenessScore de productRanking.js — antes solo para "Destacados",
// LOW_STOCK_THRESHOLD, y el filtro status!=CANCELLED que ya usa cada
// agregado de ventas de arriba), combinadas en un solo número 0-100 con
// semáforo. Nunca decide nada por sí solo — es un indicador para que el
// vendedor mismo priorice qué atender.
const HEALTH_WEIGHTS = { completeness: 0.4, cancellations: 0.3, stock: 0.3 };

export async function computeVendorHealthScore(vendorId, windowAgo) {
  const [
    products,
    stockTrackedCount,
    lowStockCount,
    outOfStockCount,
    totalOrders,
    cancelledOrders,
    totalTableOrders,
    cancelledTableOrders,
  ] = await Promise.all([
    // Mismo campo que completenessScore ya usa en productRanking.js —
    // priceTiers solo hasta 1 fila, alcanza para saber si tiene al menos
    // una (`.length > 0`), sin traer el tramo completo de precios.
    prisma.product.findMany({
      where: { vendorId, isActive: true },
      select: { images: true, description: true, tags: true, categoryId: true, badge: true, priceTiers: { select: { id: true }, take: 1 } },
      take: 200,
    }),
    prisma.product.count({ where: { vendorId, isActive: true, unlimitedStock: false } }),
    prisma.product.count({ where: { vendorId, isActive: true, ...lowButSellingWhere() } }),
    prisma.product.count({ where: { vendorId, isActive: true, unlimitedStock: false, stock: { lte: 0 }, ...noPointAbove(0) } }),
    prisma.order.count({ where: { vendorId, createdAt: { gte: windowAgo } } }),
    prisma.order.count({ where: { vendorId, createdAt: { gte: windowAgo }, status: "CANCELLED" } }),
    prisma.tableOrder.count({ where: { table: { vendorId }, createdAt: { gte: windowAgo } } }),
    prisma.tableOrder.count({ where: { table: { vendorId }, createdAt: { gte: windowAgo }, cancelledAt: { not: null } } }),
  ]);

  // Sin productos activos todavía = 0 real ("todavía no armaste tu
  // catálogo"), no se disfraza de neutro.
  const completeness = products.length > 0 ? products.reduce((sum, p) => sum + completenessScore(p), 0) / products.length : 0;

  const ordersInWindow = totalOrders + totalTableOrders;
  const cancelledInWindow = cancelledOrders + cancelledTableOrders;
  // Sin pedidos en la ventana = sin evidencia de mal servicio, no se
  // penaliza (sería castigar a una tienda recién empezando igual que a una
  // con cancelaciones reales).
  const cancellationRate = ordersInWindow > 0 ? cancelledInWindow / ordersInWindow : 0;

  const stockIssues = lowStockCount + outOfStockCount;
  // Sin ningún producto con seguimiento de stock (todo unlimitedStock) =
  // nada que preocupe acá, mismo criterio de "disponible siempre" del resto
  // del proyecto.
  const stockHealth = stockTrackedCount > 0 ? 100 * (1 - stockIssues / stockTrackedCount) : 100;

  const score = Math.round(
    HEALTH_WEIGHTS.completeness * completeness +
      HEALTH_WEIGHTS.cancellations * (100 * (1 - cancellationRate)) +
      HEALTH_WEIGHTS.stock * stockHealth
  );
  const level = score >= 75 ? "green" : score >= 50 ? "yellow" : "red";

  return {
    score,
    level,
    completeness: Math.round(completeness),
    cancellationRate: Math.round(cancellationRate * 100),
    stockHealth: Math.round(stockHealth),
  };
}

// Métricas del panel de vendedor — todo calculado server-side.
export async function getDashboard(req, res) {
  const vendor = await resolveMyVendor(req.user.id);

  const weekAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
  const windowAgo = new Date(Date.now() - ANALYTICS_WINDOW_DAYS * 24 * 60 * 60 * 1000);

  const [
    salesAgg,
    tableSalesAgg,
    newOrdersCount,
    newTableOrdersCount,
    activeProducts,
    reviewAgg,
    lowStockProducts,
    outOfStockProducts,
    topItemsRaw,
    engagedRows,
    orderedRows,
  ] = await Promise.all([
    // Bloque 197 (bug real encontrado al auditar — voidear/anular un pedido
    // ya confirmado ahora es posible desde cualquier estado, así que un
    // pedido cancelado que antes casi nunca pesaba acá empezó a importar de
    // verdad): "status != CANCELLED" / "cancelledAt IS NULL" en TODOS los
    // agregados de ventas de este archivo — nunca solo en los nuevos.
    prisma.order.aggregate({ where: { vendorId: vendor.id, createdAt: { gte: weekAgo }, status: { not: "CANCELLED" } }, _sum: { total: true } }),
    prisma.tableOrder.aggregate({ where: { table: { vendorId: vendor.id }, createdAt: { gte: weekAgo }, cancelledAt: null }, _sum: { total: true } }),
    prisma.order.count({ where: { vendorId: vendor.id, status: "NEW" } }),
    prisma.tableOrder.count({ where: { table: { vendorId: vendor.id }, kitchenStatus: "RECEIVED", cancelledAt: null } }),
    prisma.product.count({ where: { vendorId: vendor.id, isActive: true } }),
    prisma.review.aggregate({ where: { vendorId: vendor.id, rating: { not: null } }, _count: { rating: true } }),
    // Bloque 56: un producto "disponible siempre" nunca aparece acá — es
    // justamente lo que significa no llevarle seguimiento de stock.
    prisma.product.findMany({
      where: { vendorId: vendor.id, isActive: true, ...lowButSellingWhere() },
      orderBy: { stock: "asc" },
      select: { id: true, name: true, images: true, ...PLACES_SELECT },
      take: 10,
    }),
    prisma.product.findMany({
      where: { vendorId: vendor.id, isActive: true, unlimitedStock: false, stock: { lte: 0 }, ...noPointAbove(0) },
      orderBy: { createdAt: "desc" },
      select: { id: true, name: true, stock: true, images: true },
      take: 10,
    }),
    // Alta demanda: agregado real de OrderItem (no Vendor.salesCount, que es
    // un total de tienda, no por producto) en la ventana reciente.
    prisma.orderItem.groupBy({
      by: ["productId"],
      where: { productId: { not: null }, order: { vendorId: vendor.id, createdAt: { gte: windowAgo }, status: { not: "CANCELLED" } } },
      _sum: { quantity: true },
      orderBy: { _sum: { quantity: "desc" } },
      take: 5,
    }),
    // Clientes potenciales: clientes logueados que visitaron/agregaron al
    // carrito en la ventana reciente...
    prisma.vendorEngagement.findMany({
      where: { vendorId: vendor.id, createdAt: { gte: windowAgo } },
      distinct: ["customerId"],
      select: { customerId: true },
    }),
    // ...y que NO hicieron un pedido con esta tienda en esa misma ventana.
    prisma.order.findMany({
      where: { vendorId: vendor.id, customerId: { not: null }, createdAt: { gte: windowAgo } },
      distinct: ["customerId"],
      select: { customerId: true },
    }),
  ]);

  const topProductIds = topItemsRaw.map((t) => t.productId);
  const topProductsInfo = topProductIds.length
    ? await prisma.product.findMany({ where: { id: { in: topProductIds } }, select: { id: true, name: true, images: true } })
    : [];
  const topProductInfoById = Object.fromEntries(topProductsInfo.map((p) => [p.id, p]));
  const topProducts = topItemsRaw
    .map((t) => ({ ...topProductInfoById[t.productId], soldCount: t._sum.quantity ?? 0 }))
    .filter((p) => p.id);

  const orderedCustomerIds = new Set(orderedRows.map((o) => o.customerId));
  const potentialCustomerIds = engagedRows.map((e) => e.customerId).filter((id) => !orderedCustomerIds.has(id));
  // El correo y el teléfono de los clientes son de la sección "Clientes", que el dueño delega aparte. Un usuario del equipo
  // con "Resumen" pero sin "Clientes" ve cuántos son y su nombre, no cómo contactarlos. El nombre vacío se rellena con
  // "Cliente": VendorDashboard.jsx saca la inicial de fullName o, si falta, del correo, que aquí no llega.
  const canSeeContacts = !req.vendorStaff || req.vendorStaff.allowedSections.includes("clientes");
  const potentialRows = potentialCustomerIds.length
    ? await prisma.user.findMany({
        where: { id: { in: potentialCustomerIds } },
        select: { id: true, fullName: true, email: canSeeContacts, phone: canSeeContacts },
        take: 20,
      })
    : [];
  const potentialCustomers = canSeeContacts ? potentialRows : potentialRows.map((c) => ({ id: c.id, fullName: c.fullName || "Cliente" }));

  const [recentOrders, recentTableOrders, healthScore] = await Promise.all([
    prisma.order.findMany({ where: { vendorId: vendor.id }, orderBy: { createdAt: "desc" }, take: 4 }),
    prisma.tableOrder.findMany({
      where: { table: { vendorId: vendor.id } },
      include: { table: true },
      orderBy: { createdAt: "desc" },
      take: 4,
    }),
    computeVendorHealthScore(vendor.id, windowAgo),
  ]);

  const merged = [
    ...recentOrders.map((o) => ({
      id: o.code,
      customer: o.customerName ?? "Cliente",
      date: o.createdAt,
      channel: o.channel,
      total: o.total,
      status: o.status,
    })),
    // Bloque 181 (bug real visto en consola — "Encountered two children
    // with the same key, Mesa 2"): `id` es la key de React en
    // VendorDashboard.jsx — varios pedidos de la misma mesa colisionaban,
    // y el cliente se mostraba como "Mesa 2 · Mesa 2". Mismo formato que
    // ya usa la lista de Pedidos: la mesa + su número de pedido único, y el
    // nombre real del cliente si lo dejó.
    ...recentTableOrders.map((t) => ({
      id: `${t.table.label || `Mesa ${t.table.tableNumber}`} · Pedido #${t.orderNumber}`,
      customer: t.customerName ?? "Cliente de mesa",
      date: t.createdAt,
      channel: "TABLE",
      total: t.total,
      status: t.kitchenStatus,
    })),
  ]
    .sort((a, b) => new Date(b.date) - new Date(a.date))
    .slice(0, 4);

  res.json({
    salesThisWeek: Number(salesAgg._sum.total ?? 0) + Number(tableSalesAgg._sum.total ?? 0),
    newOrdersCount: newOrdersCount + newTableOrdersCount,
    activeProducts,
    maxProducts: await getPlanLimit(vendor, "maxProducts"),
    rating: Number(vendor.rating),
    reviewCount: reviewAgg._count.rating,
    isVerified: vendor.verificationStatus === "VERIFIED",
    planType: vendor.planType,
    recentOrders: merged,
    // Con puntos de venta: unidades sumadas y, en `lowAt`, dónde queda poco.
    lowStockProducts: await lowStockWithPlaces(vendor.id, lowStockProducts),
    outOfStockProducts,
    topProducts,
    potentialCustomers,
    healthScore,
  });
}

// ---------------------------------------------------------------------------
// Bloque 194 (pedido explícito — "quiero que en la sección de resumen los
// vendedores puedan ver más resúmenes en su panel, basado en el algoritmo
// que utiliza la plataforma para calcular dónde los clientes hacen más
// clic en su tienda, dónde permanecen más, la gráfica colorida para ver
// las ventas del día de la semana y del mes, para ver también las ventas
// de todos los meses, los productos más vendidos por día, por semana y
// por mes, el inventario en tiempo real... resumen de sus meseros que más
// venden"): getDashboard (arriba) se queda tal cual para las tarjetas
// resumen de siempre — esto es un endpoint NUEVO y aparte
// (GET /vendors/me/dashboard/analytics) con todo lo demás, para no
// sobrecargar ni arriesgar el que ya funcionaba. "El algoritmo que usa la
// plataforma" = las mismas señales de productRanking.js (clickCount,
// searchClickCount, totalDwellMs, viewCount, salesCount en Product) que ya
// deciden "Destacados" en el Home — acá simplemente se le muestran al
// propio vendedor, ordenadas, en vez de solo usarse internamente.
// ---------------------------------------------------------------------------

// Bloque 48: el motor de series (bucketKey/bucketLabel/rawSalesSeries/etc.,
// originalmente Bloque 225) se movió a lib/salesSeries.js para poder
// reusarlo desde el dashboard de admin (agregado, toda la plataforma) sin
// duplicar estas ~90 líneas — acá solo queda el endpoint propio del
// vendedor, que le pasa su vendorId.
export async function getVendorSalesSeries(req, res) {
  const vendor = await resolveMyVendor(req.user.id);
  const { granularity, from, to } = salesSeriesSchema.parse(req.query);

  const range = resolveSeriesRange(granularity, from, to);
  if (!range) throw new AppError("Rango de fechas inválido.", 400);
  const { fromDate, toDate } = range;

  const rawRows = await rawSalesSeries(vendor.id, granularity, fromDate, toDate);
  const series = fillSeriesGaps(granularity, fromDate, toDate, rawRows);
  const total = series.reduce((sum, s) => sum + s.total, 0);
  const orders = series.reduce((sum, s) => sum + s.orders, 0);

  res.json({ granularity, from: fromDate.toISOString(), to: toDate.toISOString(), series, total, orders });
}

// Bloque 225: mismo query de agrupado por día de la semana que antes vivía
// como salesByWeekday (endpoint público) — se queda, pero solo como señal
// INTERNA para los consejos de IA (getOrGenerateVendorDailyTips más abajo),
// ya no se expone en el dashboard: ese lugar ahora lo cubre la gráfica única
// de arriba con su selector de día/semana/mes/año.
const WEEKDAY_LABEL = { 1: "lunes", 2: "martes", 3: "miércoles", 4: "jueves", 5: "viernes", 6: "sábado", 7: "domingo" };
export async function bestSellingWeekday(vendorId, since) {
  const rows = await prisma.$queryRaw`
    SELECT EXTRACT(ISODOW FROM t."createdAt")::int AS weekday, COALESCE(SUM(t.total), 0)::numeric AS total
    FROM (
      SELECT "createdAt", total FROM "Order" WHERE "vendorId" = ${vendorId} AND "createdAt" >= ${since} AND status != 'CANCELLED'
      UNION ALL
      SELECT o."createdAt", o.total FROM "TableOrder" o JOIN "Table" tb ON tb.id = o."tableId"
      WHERE tb."vendorId" = ${vendorId} AND o."createdAt" >= ${since} AND o."cancelledAt" IS NULL
    ) t
    GROUP BY weekday
    ORDER BY total DESC
    LIMIT 1
  `;
  if (!rows.length || Number(rows[0].total) <= 0) return null;
  return { label: WEEKDAY_LABEL[Number(rows[0].weekday)], total: Number(rows[0].total) };
}

// Bloque 194: reusable para "hoy"/"esta semana"/"este mes" — combina
// OrderItem (pedidos normales) con los items JSON de TableOrder (nunca una
// relación real, ver Bloque 158/185), sumando por productId. Los items sin
// productId (cargas manuales sueltas, "Cerveza Cristal" tipeada a mano) se
// ignoran — no hay ningún Product real al que atribuirles la venta.
export async function topSellingProducts(vendorId, since, limit = 5) {
  const [orderItems, tableOrders] = await Promise.all([
    prisma.orderItem.groupBy({
      by: ["productId"],
      where: { productId: { not: null }, order: { vendorId, createdAt: { gte: since }, status: { not: "CANCELLED" } } },
      _sum: { quantity: true },
    }),
    prisma.tableOrder.findMany({
      where: { table: { vendorId }, createdAt: { gte: since }, cancelledAt: null },
      select: { items: true },
    }),
  ]);

  const qtyByProduct = new Map();
  for (const row of orderItems) qtyByProduct.set(row.productId, (qtyByProduct.get(row.productId) ?? 0) + (row._sum.quantity ?? 0));
  for (const order of tableOrders) {
    for (const item of order.items) {
      if (!item.productId) continue;
      qtyByProduct.set(item.productId, (qtyByProduct.get(item.productId) ?? 0) + item.quantity);
    }
  }

  const sorted = [...qtyByProduct.entries()].sort((a, b) => b[1] - a[1]).slice(0, limit);
  if (sorted.length === 0) return [];
  const products = await prisma.product.findMany({ where: { id: { in: sorted.map(([id]) => id) } }, select: { id: true, name: true, images: true } });
  const productById = Object.fromEntries(products.map((p) => [p.id, p]));
  return sorted.map(([id, soldCount]) => ({ ...productById[id], soldCount })).filter((p) => p.id);
}

// Bloque 194 ("dónde los clientes hacen más clic en su tienda, dónde
// permanecen más"): mismas señales EXACTAS que productRanking.js usa para
// "Destacados" del Home (Product.clickCount/searchClickCount/totalDwellMs/
// viewCount) — acá no se recalcula ningún score nuevo, solo se ordena y se
// le muestra al vendedor su propio top de cada señal por separado.
export async function engagementSignals(vendorId) {
  const products = await prisma.product.findMany({
    where: { vendorId, isActive: true },
    select: { id: true, name: true, images: true, clickCount: true, searchClickCount: true, viewCount: true, totalDwellMs: true },
  });

  const topClicks = [...products]
    .filter((p) => p.clickCount > 0)
    .sort((a, b) => b.clickCount - a.clickCount)
    .slice(0, 5)
    .map((p) => ({ id: p.id, name: p.name, images: p.images, clickCount: p.clickCount, searchClickCount: p.searchClickCount }));

  const topDwell = products
    .filter((p) => p.viewCount > 0)
    .map((p) => ({ id: p.id, name: p.name, images: p.images, avgDwellSeconds: Math.round(p.totalDwellMs / p.viewCount / 1000), viewCount: p.viewCount }))
    .sort((a, b) => b.avgDwellSeconds - a.avgDwellSeconds)
    .slice(0, 5);

  return { topClicks, topDwell };
}

// Bloque 194 ("resumen de sus meseros que más venden"): quién ACEPTÓ cada
// pedido de mesa (RECEIVED->PREPARING) o creó una cuenta manual queda en
// ActivityLog.actorId desde que existen los usuarios de sistema (Bloque
// 183) — el dueño también puede aparecer acá si él mismo acepta pedidos,
// a propósito (no hay motivo para excluirlo de su propio ranking). JOIN a
// TableOrder vía meta->>'tableOrderId' (JSON, no una FK real) para sumar
// el monto de cada cuenta que esa persona manejó.
async function staffLeaderboard(vendorId, since) {
  const rows = await prisma.$queryRaw`
    SELECT al."actorId" AS "userId", u."fullName" AS "fullName", COUNT(*)::int AS "ordersHandled", COALESCE(SUM(t.total), 0)::numeric AS "totalSales"
    FROM "ActivityLog" al
    JOIN "User" u ON u.id = al."actorId"
    LEFT JOIN "TableOrder" t ON t.id = (al.meta->>'tableOrderId')
    WHERE al."vendorId" = ${vendorId}
      AND al."createdAt" >= ${since}
      AND (
        al.action = 'table_order_created_manually'
        OR (al.action = 'table_order_status_changed' AND al.meta->>'status' = 'PREPARING')
      )
      -- Bloque 197: una cuenta anulada después (pedido erróneo) no debe
      -- seguir contando a favor del mesero que la aceptó — t.id IS NULL
      -- deja pasar filas viejas de actividad que no llegan a matchear
      -- ningún TableOrder real.
      AND (t.id IS NULL OR t."cancelledAt" IS NULL)
    GROUP BY al."actorId", u."fullName"
    ORDER BY "totalSales" DESC
    LIMIT 10
  `;
  return rows.map((r) => ({ userId: r.userId, fullName: r.fullName, ordersHandled: Number(r.ordersHandled), totalSales: Number(r.totalSales) }));
}

export async function getDashboardAnalytics(req, res) {
  const vendor = await resolveMyVendor(req.user.id);

  const now = new Date();
  const eightWeeksAgo = new Date(now.getTime() - 56 * 24 * 60 * 60 * 1000);
  const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
  const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const weekStart = new Date(todayStart);
  weekStart.setDate(weekStart.getDate() - ((weekStart.getDay() + 6) % 7)); // lunes de esta semana

  // Bloque 225: las 3 gráficas de ventas (día de la semana / del mes /
  // últimos 12 meses) se sacaron de acá — ahora viven en una sola gráfica
  // con selector propio, ver GET /vendors/me/dashboard/sales-series.
  const [bestToday, bestThisWeek, bestThisMonth, engagement, staff, inventoryProducts] = await Promise.all([
    topSellingProducts(vendor.id, todayStart),
    topSellingProducts(vendor.id, weekStart),
    topSellingProducts(vendor.id, monthStart),
    engagementSignals(vendor.id),
    staffLeaderboard(vendor.id, eightWeeksAgo),
    // Bloque 194 ("el inventario en tiempo real"): mismo criterio que Bloque
    // 56 en todo el resto del proyecto — "disponible siempre" (unlimitedStock)
    // nunca entra a los conteos de stock, se muestra aparte.
    prisma.product.findMany({
      where: { vendorId: vendor.id, isActive: true },
      select: { id: true, name: true, slug: true, images: true, ...PLACES_SELECT },
      orderBy: { name: "asc" },
      take: 300,
    }),
  ]);

  // Bloque 230 (pedido explícito, con captura — "quiero que cada uno tenga
  // un botón de ver y al hacer clic... se levante la ventana con los datos
  // que está mostrando y detalles"): antes estos 5 números salían de 4
  // consultas de conteo/suma aparte — se reemplazan por UNA sola lista
  // (arriba) y el resto se deriva en JS, así el mismo dato que arma cada
  // número también alimenta el detalle del modal, sin volver a consultar.
  // Con puntos de venta, `stock` es la suma de todos y `lowAt` dice dónde queda poco.
  const mainName = (await prisma.salePoint.findFirst({ where: { vendorId: vendor.id, isMain: true }, select: { name: true } }))?.name ?? null;
  const counted = inventoryProducts.map((p) => withPlaces(p, mainName));
  const tracked = counted.filter((p) => !p.unlimitedStock);
  const outOfStock = tracked.filter((p) => p.stock <= 0);
  const lowStock = counted.filter((p) => p.stock > 0 || p.unlimitedStock).filter((p) => p.lowAt !== null);
  const unlimited = counted.filter((p) => p.unlimitedStock);
  const totalUnits = tracked.reduce((sum, p) => sum + p.stock, 0);

  res.json({
    bestSellers: { today: bestToday, thisWeek: bestThisWeek, thisMonth: bestThisMonth },
    engagement,
    staffLeaderboard: staff,
    inventory: {
      trackedProducts: tracked.length,
      totalUnits,
      lowStockCount: lowStock.length,
      outOfStockCount: outOfStock.length,
      unlimitedStockProducts: unlimited.length,
      products: { tracked, lowStock, outOfStock, unlimited },
    },
  });
}

// Bloque 194 (pedido explícito — "puedes agregar una sección dentro del
// dashboard para que, basado en cómo funciona el negocio, la IA vaya
// reconociendo el modo de uso del negocio y le recomiende consejos...
// consejos diarios"): endpoint chico y aparte de los otros 2 de arriba —
// toda la lógica real vive en services/vendorDailyTips.service.js
// (generación + caché de un día).
// Secciones del panel principal basadas en los algoritmos de la plataforma (ver services/vendorInsights.service.js).
export async function getDashboardInsights(req, res) {
  const vendor = await resolveMyVendor(req.user.id);
  res.json(await getVendorInsights(vendor));
}

export async function getVendorDailyTips(req, res) {
  const vendor = await resolveMyVendor(req.user.id);
  const { tips, generatedAt } = await getOrGenerateVendorDailyTips(vendor.id);
  res.json({ tips, generatedAt });
}

const engagementSchema = z.object({ type: z.enum(["VISIT", "CART_ADD"]) });

// Tracking mínimo para "clientes potenciales" — ver nota en schema.prisma.
// Solo clientes logueados (requireRole CUSTOMER en la ruta); fire-and-forget
// desde el frontend, así que acá no hace falta devolver nada elaborado.
export async function trackEngagement(req, res) {
  const { id } = req.params;
  const { type } = engagementSchema.parse(req.body);

  const vendor = await prisma.vendor.findUnique({ where: { id }, select: { id: true } });
  if (!vendor) throw new AppError("Tienda no encontrada.", 404);

  await prisma.vendorEngagement.create({ data: { vendorId: vendor.id, customerId: req.user.id, type } });
  // También cuenta como visita para el recordatorio "volviste a mirar esta tienda" (puntos u oferta).
  await touchStoreVisit(req.user.id, vendor.id).catch(() => {});
  res.status(201).end();
}

// --- Chat vendedor <-> admin (Bloque 15) ------------------------------------
// Habilitado solo para vendedores con KYC APPROVED — se valida server-side
// acá, no solo en el frontend (VendorChat.jsx también oculta la UI). Bloque
// 52 (decisión confirmada — "las dos cosas"): además de estar verificada,
// el plan actual de la tienda tiene que habilitarlo (allowAdminChat) — una
// tienda Premium activada a mano SIN estar verificada no debe tener esto
// prendido solo por el plan, y viceversa.
async function requireApprovedVendor(userId) {
  const vendor = await resolveMyVendor(userId);
  if (vendor.verificationStatus !== "VERIFIED") {
    const { siteName } = await getBrandSettings();
    throw new AppError(`El chat con el equipo de ${siteName} se habilita al verificar tu tienda.`, 403);
  }
  await assertPlanAllows(vendor, "allowAdminChat", "Tu plan actual no incluye el chat con el equipo.");
  return vendor;
}

export async function getMyMessages(req, res) {
  const vendor = await requireApprovedVendor(req.user.id);
  const messages = await prisma.vendorMessage.findMany({ where: { vendorId: vendor.id }, orderBy: { createdAt: "asc" } });
  res.json({ messages });
}

const sendMessageSchema = z.object({ body: z.string().trim().min(1).max(2000) });

export async function sendMyMessage(req, res) {
  const vendor = await requireApprovedVendor(req.user.id);
  const { body } = sendMessageSchema.parse(req.body);
  const message = await prisma.vendorMessage.create({
    data: { vendorId: vendor.id, senderRole: "VENDOR", senderId: req.user.id, body },
  });
  res.status(201).json({ message });
}

// Se llama cuando el vendedor efectivamente ve el hilo (no al recibir en el
// backend) — marca como leídos los mensajes que mandó el lado ADMIN.
export async function markMyMessagesRead(req, res) {
  const vendor = await requireApprovedVendor(req.user.id);
  await prisma.vendorMessage.updateMany({
    where: { vendorId: vendor.id, senderRole: "ADMIN", readAt: null },
    data: { readAt: new Date() },
  });
  res.status(204).end();
}

// --- Campanita de notificaciones (Bloque 16) --------------------------------
// A diferencia del chat, esto no exige KYC APPROVED — son avisos sobre el
// propio ciclo de verificación, así que tienen que verse desde REGULAR.

// Qué avisos de la campana ve cada persona. Los personales (un pedido con el código de un agente) son solo de su dueño. El
// dueño ve los de la tienda; el equipo, los de la tienda que no son del dueño más los suyos; y quien solo ve lo suyo, solo los suyos.
async function notificationScope(user) {
  if (user.role !== "VENDOR_STAFF") return { userId: null };
  if (await ownOrdersAgentId(user)) return { userId: user.id };
  return { type: { notIn: OWNER_ONLY_NOTIFICATION_TYPES }, OR: [{ userId: null }, { userId: user.id }] };
}


export async function listMyNotifications(req, res) {
  const vendor = await resolveMyVendor(req.user.id);
  // Los avisos de supervisión, de pagos de comisiones y de datos del equipo son solo del dueño.
  const forThisUser = await notificationScope(req.user);

  const [notifications, unreadCount] = await Promise.all([
    // Solo las pendientes: las ya atendidas (abiertas o resueltas) no se muestran.
    prisma.vendorNotification.findMany({ where: { vendorId: vendor.id, resolvedAt: null, ...forThisUser }, orderBy: { createdAt: "desc" }, take: 50 }),
    prisma.vendorNotification.count({ where: { vendorId: vendor.id, readAt: null, resolvedAt: null, ...forThisUser } }),
  ]);
  // Personal asignado a un punto: sin los avisos de pedidos de otros puntos.
  const point = await staffPointOfRequest(req);
  if (!point) return res.json({ notifications, unreadCount });
  const codes = notifications.filter((n) => isOrderNotice(n.type) && n.refCode).map((n) => n.refCode);
  const elsewhere = codes.length
    ? new Set((await prisma.order.findMany({ where: { vendorId: vendor.id, code: { in: codes } }, select: { code: true, pointId: true } })).filter((o) => !orderIsAtPoint(o, point)).map((o) => o.code))
    : new Set();
  const mine = notifications.filter((n) => !(isOrderNotice(n.type) && elsewhere.has(n.refCode)));
  res.json({ notifications: mine, unreadCount: Math.max(0, unreadCount - notifications.filter((n) => !n.readAt && !mine.includes(n)).length) });
}

const isOrderNotice = (type) => type === "NEW_ORDER" || String(type).startsWith("ORDER_");

// Se llama cuando el vendedor efectivamente abre el dropdown de la
// campanita — no cuando se crea la notificación en el backend.
export async function markMyNotificationsRead(req, res) {
  const vendor = await resolveMyVendor(req.user.id);

  const forThisUser = await notificationScope(req.user);
  await prisma.vendorNotification.updateMany({ where: { vendorId: vendor.id, readAt: null, ...forThisUser }, data: { readAt: new Date() } });
  res.status(204).end();
}

// La notificación se da por atendida cuando el vendedor la abre; deja de mostrarse en la campanita.
export async function resolveMyNotification(req, res) {
  const vendor = await resolveMyVendor(req.user.id);
  const forThisUser = await notificationScope(req.user);
  await prisma.vendorNotification.updateMany({ where: { id: req.params.id, vendorId: vendor.id, resolvedAt: null, ...forThisUser }, data: { resolvedAt: new Date(), readAt: new Date() } });
  res.status(204).end();
}

export async function resolveAllMyNotifications(req, res) {
  const vendor = await resolveMyVendor(req.user.id);
  const forThisUser = await notificationScope(req.user);
  await prisma.vendorNotification.updateMany({ where: { vendorId: vendor.id, resolvedAt: null, ...forThisUser }, data: { resolvedAt: new Date(), readAt: new Date() } });
  res.status(204).end();
}

// --- Países de entrega (Bloque 19) ------------------------------------------
// Además de las provincias de Cuba donde vende (VendorLocation), un
// vendedor puede declarar a qué OTROS países entrega. Tope según el plan —
// Bloque 52: ahora vive en PlanConfig (lib/planConfig.js), ya no en
// columnas pareadas sueltas de SiteSettings.

const deliveryCountrySchema = z.object({ countryId: z.string().min(1) });

export async function addMyDeliveryCountry(req, res) {
  const vendor = await prisma.vendor.findUnique({ where: { userId: req.user.id } });
  if (!vendor) throw new AppError("No tienes una tienda registrada.", 404);

  const { countryId } = deliveryCountrySchema.parse(req.body);

  const country = await prisma.country.findUnique({ where: { id: countryId } });
  if (!country || !country.isActive) throw new AppError("Ese país no está disponible.", 400);

  const existing = await prisma.vendorDeliveryCountry.findUnique({ where: { vendorId_countryId: { vendorId: vendor.id, countryId } } });
  if (existing) throw new AppError("Ya agregaste ese país de entrega.", 409);

  const planConfig = await getPlanConfig(vendor.planType);
  const max = planConfig?.maxDeliveryCountries ?? null;
  const currentCount = await prisma.vendorDeliveryCountry.count({ where: { vendorId: vendor.id } });
  if (max !== null && currentCount >= max) {
    // Los planes con más países salen de la base: antes decía "verifica tu tienda", como si verificarse subiera el tope.
    const more = plansSentence(await plansOffering(null, { limitKey: "maxDeliveryCountries", above: max }), { one: "Para enviar a más países, cámbiate al plan", many: "Para enviar a más países, cámbiate a uno de estos planes:" });
    throw new AppError([`Tu plan ${planConfig.displayName} permite enviar a hasta ${max} ${max === 1 ? "país" : "países"}. Quita uno.`, more].filter(Boolean).join(" "), 403);
  }

  const created = await prisma.vendorDeliveryCountry.create({ data: { vendorId: vendor.id, countryId }, include: { country: true } });
  res.status(201).json({ deliveryCountry: created });
}

export async function removeMyDeliveryCountry(req, res) {
  const vendor = await prisma.vendor.findUnique({ where: { userId: req.user.id } });
  if (!vendor) throw new AppError("No tienes una tienda registrada.", 404);

  const { countryId } = req.params;

  // 1. Quitar el país de entrega
  await prisma.vendorDeliveryCountry.deleteMany({ where: { vendorId: vendor.id, countryId } });

  // 2. Quitar también todas las ubicaciones (provincias/estados) de ese país para este vendedor
  const countryProvinces = await prisma.province.findMany({ where: { countryId }, select: { id: true } });
  const provinceIds = countryProvinces.map((p) => p.id);
  if (provinceIds.length > 0) {
    await prisma.vendorLocation.deleteMany({ where: { vendorId: vendor.id, provinceId: { in: provinceIds } } });
  }

  res.status(204).end();
}

// --- Provincias de venta en Cuba (multi, Bloque 19) -------------------------
const addLocationSchema = z.object({ provinceId: z.string().min(1), municipalityId: z.string().optional().nullable() });

export async function addMyLocation(req, res) {
  const vendor = await prisma.vendor.findUnique({ where: { userId: req.user.id } });
  if (!vendor) throw new AppError("No tienes una tienda registrada.", 404);

  const { provinceId, municipalityId } = addLocationSchema.parse(req.body);

  const province = await prisma.province.findUnique({ where: { id: provinceId } });
  if (!province || !province.isActive) throw new AppError("Provincia/Estado no disponible.", 404);

  const existingLocations = await prisma.vendorLocation.findMany({ where: { vendorId: vendor.id } });
  // Misma cuenta que el registro y el admin (countVendorProvinces): las ubicaciones fuera del catálogo cuentan por su país
  // y estado.
  const distinctProvinceCount = countVendorProvinces(existingLocations);
  const isNewProvince = !existingLocations.some((l) => l.provinceId === provinceId);

  if (isNewProvince) {
    const planConfig = await getPlanConfig(vendor.planType);
    const max = planConfig?.maxProvinces ?? null;
    if (max !== null && distinctProvinceCount >= max) {
      // Igual que con los países: los planes con más provincias salen de la base.
      const more = plansSentence(await plansOffering(null, { limitKey: "maxProvinces", above: max }), { one: "Para vender en más provincias, cámbiate al plan", many: "Para vender en más provincias, cámbiate a uno de estos planes:" });
      throw new AppError([`Tu plan ${planConfig.displayName} permite vender en hasta ${max} ${max === 1 ? "provincia" : "provincias"}.`, more].filter(Boolean).join(" "), 403);
    }
  }

  const duplicate = existingLocations.some((l) => l.provinceId === provinceId && l.municipalityId === (municipalityId ?? null));
  if (duplicate) throw new AppError("Ya tienes esa provincia/municipio agregado.", 409);

  const created = await prisma.vendorLocation.create({
    data: { vendorId: vendor.id, provinceId, municipalityId: municipalityId || null },
    include: { province: { include: { country: true } }, municipality: true },
  });
  res.status(201).json({ location: created });
}

export const syncProvinceSchema = z.object({
  provinceId: z.string().min(1),
  municipalityIds: z.array(z.string()).nullable(),
});

export async function syncProvinceLocations(req, res) {
  const vendor = await prisma.vendor.findUnique({ where: { userId: req.user.id } });
  if (!vendor) throw new AppError("No tienes una tienda registrada.", 404);

  const { provinceId, municipalityIds } = syncProvinceSchema.parse(req.body);
  // La lógica vive en services/vendorZoneSync.service.js: el admin la reusa desde "Editar tienda".
  const updatedLocations = await syncVendorProvinceZone(vendor, { provinceId, municipalityIds });

  // Elegir dónde opera puede ser lo último que faltaba para la prueba gratis.
  await maybeAutoActivateTrial(vendor.id).catch(() => {});
  res.json({ locations: updatedLocations });
}

export async function removeMyLocation(req, res) {
  const vendor = await prisma.vendor.findUnique({ where: { userId: req.user.id } });
  if (!vendor) throw new AppError("No tienes una tienda registrada.", 404);

  const { id } = req.params;
  const location = await prisma.vendorLocation.findUnique({ where: { id }, include: { province: true } });
  if (!location || location.vendorId !== vendor.id) throw new AppError("Ubicación no encontrada.", 404);

  await prisma.vendorLocation.delete({ where: { id } });

  // Cleanup country if no more locations exist in that country
  if (location.province?.countryId) {
    const countryId = location.province.countryId;
    const remainingInCountry = await prisma.vendorLocation.count({
      where: { vendorId: vendor.id, province: { countryId } },
    });
    if (remainingInCountry === 0) {
      await prisma.vendorDeliveryCountry.deleteMany({ where: { vendorId: vendor.id, countryId } });
    }
  }

  res.status(204).end();
}

// Bloque 21: reemplaza el guardado falso de antes (updateMyVendor solo
// recibía aiFile.name como texto plano, nunca el archivo real — ver
// VendorSettings.jsx). Esta es la única forma real de cargar el documento
// que después lee chat.controller.js para armar el contexto del chatbot.
export async function uploadAiDocument(req, res) {
  const vendor = await prisma.vendor.findUnique({ where: { userId: req.user.id } });
  if (!vendor) throw new AppError("No tienes una tienda registrada.", 404);
  if (!req.file) throw new AppError("Sube un archivo .pdf o .txt.", 400);

  // Reemplazo, no acumulación — un solo documento por tienda a la vez. Si
  // falla el borrado del anterior (ya no existe, permisos, etc.) no bloquea
  // el guardado del nuevo, solo queda un archivo huérfano sin referencia.
  if (vendor.aiDocument) {
    await unlink(join(VENDOR_AI_DOC_DIR, vendor.aiDocument)).catch(() => {});
  }

  const updated = await prisma.vendor.update({
    where: { id: vendor.id },
    data: { aiDocument: req.file.filename, aiDocumentName: req.file.originalname },
  });
  res.status(201).json({ aiDocument: updated.aiDocument, aiDocumentName: updated.aiDocumentName });
}

export async function removeAiDocument(req, res) {
  const vendor = await prisma.vendor.findUnique({ where: { userId: req.user.id } });
  if (!vendor) throw new AppError("No tienes una tienda registrada.", 404);

  if (vendor.aiDocument) {
    await unlink(join(VENDOR_AI_DOC_DIR, vendor.aiDocument)).catch(() => {});
  }

  await prisma.vendor.update({
    where: { id: vendor.id },
    data: { aiDocument: null, aiDocumentName: null },
  });

  res.status(204).end();
}

// Comprobación previa del registro de tienda (antes de crear la cuenta): avisa en el formulario si el nombre, el WhatsApp o el
// correo ya los usa otra tienda, para no crear una cuenta que después no pueda abrir su tienda.
export async function checkVendorAvailability(req, res) {
  const data = z
    .object({ companyName: z.string().trim().max(120).optional(), whatsapp: z.string().trim().max(30).optional(), email: z.string().trim().max(200).optional(), username: z.string().trim().max(40).optional() })
    .parse(req.body ?? {});
  // Si el correo ya es de una cuenta de vendedor, se avisa antes que nada: no se crea otra cuenta ni se toca la de antes (la pantalla
  // lleva a iniciar sesión). Es el mismo dato que ya revela el registro al intentarlo.
  // Solo cuentas de negocio: una cuenta de cliente con el mismo correo no impide abrir la cuenta de vendedor (son separadas).
  const accountExists = data.email?.trim() ? await emailTakenInRealm(data.email.trim(), "business") : false;
  // Lista negra: se avisa sin decir qué dato coincidió. Y una propuesta de usuario a partir del nombre.
  const conflicts = await findVendorConflicts({ ...data, username: data.username || undefined, ownerUserId: req.user?.id ?? null });
  if (await findBlacklisted({ email: data.email, phone: data.whatsapp, storeName: data.companyName, username: data.username })) {
    conflicts.blacklisted = "No podemos usar estos datos en la plataforma. Si crees que es un error, escribe a soporte.";
  }
  const suggestedUsername = data.companyName?.trim() ? await suggestUsername(data.companyName) : null;
  res.json({ conflicts, accountExists, suggestedUsername });
}

// Revisión en vivo del nombre de usuario mientras se escribe (registro y Perfil). ?u=usuario y/o ?name=nombre de la tienda
// (para proponer uno). Con sesión de tienda, su propio usuario actual no cuenta como ocupado.
export async function checkUsername(req, res) {
  const { u, name } = z.object({ u: z.string().trim().max(40).optional(), name: z.string().trim().max(120).optional() }).parse(req.query);
  const own = req.user ? await prisma.vendor.findUnique({ where: { userId: req.user.id }, select: { id: true } }) : null;
  const suggestion = name ? await suggestUsername(name, own?.id ?? null) : null;
  if (!u) return res.json({ suggestion });
  const username = normalizeUsername(u);
  let message = null;
  if (await usernameTaken(username, own?.id ?? null)) message = "Ese nombre de usuario ya lo usa otra tienda. Elige otro.";
  else if (usernameFormatError(username)) message = usernameFormatError(username);
  else if (await findBlacklisted({ username }, own ? { vendorId: own.id } : {})) message = "Ese nombre de usuario no está disponible.";
  res.json({ available: !message, message, suggestion });
}
