import { presentProducts, productPlaceWhere } from "../lib/salePointPublic.js";
import { productPaymentLabel } from "../lib/catalog.js";
import { detectConditionsInText, conditionLabel } from "../constants/productCondition.js";
import { routeZoneChange, routeZoneFlow } from "../lib/assistantZone.js";
import { VENDOR_SHIPPING_SELECT } from "../lib/shippingSelect.js";
import { effectiveShipping } from "../lib/shipping.js";
import { vendorZoneWhere } from "../lib/vendorZone.js";
import { z } from "zod";
import { resolveSessionUser } from "../middleware/auth.js";
import { readFile, unlink } from "node:fs/promises";
import { join, dirname, extname } from "node:path";
import { fileURLToPath } from "node:url";
import { prisma } from "../lib/prisma.js";
import { AppError } from "../utils/AppError.js";
import { chatWithStoreAssistant } from "../lib/ai.js";
import { readPdfText } from "../lib/pdfText.js";
import { compactHistory, MEMORY_FETCH_LIMIT } from "../lib/chatMemory.js";
import { logError } from "../lib/errorLog.js";
import { buildFewShotBlock } from "../lib/chatTrainingExamples.js";
import { routeAssistantIntent, orderStatusAnswer, findOrderForCustomer, ORDER_FAIL } from "../lib/assistantIntents.js";
import { cancelOrderForCustomer } from "./orders.controller.js";
import { createSupportCase } from "../services/supportCase.service.js";
import { tightenReply, getLiveSnapshot } from "../lib/assistantStyle.js";
import { planFactsForPrompt } from "../lib/platformFacts.js";
import { getAssistantSuggestions, getLearningOverview, computeLearningSnapshot, setAutoLearn, setCustomSuggestions, MAX_CUSTOM_SUGGESTIONS } from "../lib/assistantLearning.js";
import { getBrandSettings } from "./settings.controller.js";
import { withComputedVendorFields } from "../services/vendorVerification.service.js";
import { CONVERSATIONAL_FILLERS, WANTS_CHEAP_RE, toSearchStem } from "../lib/searchStem.js";
import { findFaqAnswer, searchSiteKnowledge, siteKnowledgeText } from "../lib/siteKnowledge.js";
import { UNCLEAR_REPLY, rescueChatSearch } from "../lib/chatSearchRescue.js";
import { logChatExchange } from "../lib/chatLog.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
export const ASSISTANT_DOC_DIR = join(__dirname, "..", "..", "uploads", "assistant-docs");

// Bloque 30: bot general del marketplace (Home) — distinto del bot por
// tienda (chat.controller.js). No pertenece a ningún vendedor: busca en
// TODO el catálogo activo, nunca ejecuta addToCart (el cliente agrega desde
// la tienda/producto real), y su "documento de negocio" es lo que el admin
// suba en AdminAssistant.jsx (varios documentos a la vez, no uno solo).
// Bloque 32: el reconocimiento de imágenes (Bloque 30) queda derogado —
// reemplazado por audio (transcripción, ver /ai/transcribe + lib/ai.js),
// que llega acá como texto plano normal, sin ninguna rama especial.

// Bloque 42 (optimización de tokens — bajado de 20 a 6): el modelo no
// tiene memoria propia entre requests, así que ESTE historial es lo único
// que evita que "se olvide" de un dato ya filtrado (zona, precio) o
// repita una pregunta — pero mandar 20 turnos completos en CADA mensaje
// de la charla es lo que más pesaba del prompt (confirmado en vivo: cuota
// diaria de la IA agotada en ~8-10 mensajes). 6 turnos (~3 idas y vueltas)
// alcanza para el filtrado progresivo actual sin arrastrar toda la charla
// — si en pruebas reales resultara corto para algún caso, subir a 8, nunca
// volver a 20.
// Bloque 281: ahora van 4 mensajes completos + una memoria corta del resto (lib/chatMemory.js).
// Bloque 287 (pedido explícito — "el menor consumo de tokens"): 6 candidatos bastan (el chat
// muestra máximo 3 tarjetas); antes 10, y cada candidato viaja en el prompt de cada mensaje.
const CANDIDATE_LIMIT = 6;
const SESSION_EXPIRY_MS = 24 * 60 * 60 * 1000;

function isSessionExpired(lastMessage) {
  return !!lastMessage && Date.now() - new Date(lastMessage.createdAt).getTime() > SESSION_EXPIRY_MS;
}

function fmtCUP(n) {
  return `${Number(n).toLocaleString("es-CU")} CUP`;
}

function fmtPrice(n, currency = "CUP") {
  return `${Number(n).toLocaleString("es-CU")} ${currency || "CUP"}`;
}

// Precios por cantidad (mayoreo) del producto, para que el modelo los vea y los diga: "36+ u: 220 USD, 72+ u: 210 USD".
function tiersText(p) {
  if (!p.priceTiers?.length) return "";
  return ` · precios por cantidad (por unidad): ${p.priceTiers.map((t) => `desde ${t.minQty} u: ${fmtPrice(t.price, p.currency)}`).join(", ")}`;
}

// Pregunta por precios por cantidad o al por mayor ("Ver precios por cantidad", "¿precio al por mayor?"). Bug real: esas
// palabras se buscaban como si fueran el nombre de un producto, no aparecía ninguno y el asistente decía "no hay paneles
// solares" justo después de mostrar uno.
const TIER_QUESTION_RE = /precios?\s+(por|al|de|en)\s+(cantidad|mayor|mayoreo|volumen)|al por mayor|mayoreo|por volumen|descuentos?\s+por\s+cantidad/;

const plainText = (t) => String(t ?? "").toLowerCase().normalize("NFD").replace(/\p{M}/gu, "");

// Precio por unidad según cuántas se compren, en rangos: "1 a 35: 235 USD", "36 a 71: 220 USD", "108 o más: 200 USD".
function tierLines(p) {
  const tiers = [...p.priceTiers].sort((a, b) => a.minQty - b.minQty);
  const rows = [];
  if (tiers[0].minQty > 1) rows.push({ from: 1, to: tiers[0].minQty - 1, price: p.price });
  tiers.forEach((t, i) => rows.push({ from: t.minQty, to: tiers[i + 1] ? tiers[i + 1].minQty - 1 : null, price: t.price }));
  return rows.map((r) => `- ${r.to == null ? `${r.from} o más` : r.from === r.to ? `${r.from}` : `${r.from} a ${r.to}`}: ${fmtPrice(r.price, p.currency)}`);
}

// Bloque 32: se agrega "locations" (provincia/municipio real de cada
// tienda) — antes esto solo hacía falta para mostrar la tarjeta, ahora
// también es la base del filtrado geográfico progresivo (ver
// summarizeZones más abajo). take:1 porque una tienda puede cargar más de
// una ubicación de venta, pero alcanza con una representativa para el
// resumen de zonas (mismo criterio que search.controller.js).
// Van antes de answerTierQuestion porque esa función ya los usa.
const CANDIDATE_VENDOR_SELECT = {
  id: true,
  companyName: true,
  slug: true,
  color: true,
  verificationStatus: true,
  ...VENDOR_SHIPPING_SELECT,
  locations: { include: { province: true, municipality: true }, take: 1 },
};
const CANDIDATE_INCLUDE = {
  vendor: { select: CANDIDATE_VENDOR_SELECT },
  options: { select: { name: true, values: true } },
  priceTiers: { orderBy: { minQty: "asc" }, select: { minQty: true, price: true } },
};

// Si la pregunta de precios por cantidad no nombra otro producto, habla de los últimos que mostró el asistente. La respuesta
// sale de la base de datos tal cual (sin IA): son cifras de dinero y el modelo las omitía para cumplir con respuestas cortas.
async function answerTierQuestion(message, history) {
  if (!TIER_QUESTION_RE.test(plainText(message)) || extractSearchTerms(message).length) return null;
  const lastShown = [...history].reverse().find((h) => h.role === "model" && h.productIds?.length);
  if (!lastShown) return null;
  const found = await prisma.product.findMany({
    where: { id: { in: lastShown.productIds }, isActive: true, vendor: { isBlocked: false, status: "ACTIVE" } },
    include: CANDIDATE_INCLUDE,
  });
  const products = lastShown.productIds.map((id) => found.find((p) => p.id === id)).filter(Boolean);
  if (!products.length) return null;
  const blocks = products.map((p) =>
    p.priceTiers.length
      ? `${p.name} (${p.vendor.companyName}), precio por unidad según cuántas compres:\n${tierLines(p).join("\n")}`
      : `${p.name} (${p.vendor.companyName}) no tiene precios por cantidad: cada unidad cuesta ${fmtPrice(p.price, p.currency)}.`
  );
  return { text: blocks.join("\n\n"), products };
}

// Bloque 34 — bug real encontrado en vivo: el modelo a veces deja sintaxis
// JSON colgando dentro del STRING de un suggestedFollowUp (ej. una vez
// devolvió literalmente "Buscar otra]}:" como sugerencia) — mismo tipo de
// fuga que "[ID:...]"/"[2]" dentro de "text" (ver más abajo), solo que acá
// en un campo nuevo. Se recorta cualquier corrida de llaves/corchetes/
// comillas/dos puntos pegada al principio o final del string.
function cleanFollowUp(s) {
  return s.replace(/^[{}[\]":]+/, "").replace(/[{}[\]":]+$/, "").trim();
}

// --- Admin: documentos de entrenamiento ------------------------------------

export async function listAssistantDocuments(_req, res) {
  const documents = await prisma.assistantDocument.findMany({ orderBy: { createdAt: "desc" } });
  res.json({ documents });
}

export async function uploadAssistantDocument(req, res) {
  if (!req.file) throw new AppError("Sube un archivo .pdf o .txt.", 400);
  const document = await prisma.assistantDocument.create({
    data: { filename: req.file.filename, originalName: req.file.originalname },
  });
  res.status(201).json({ document });
}

export async function deleteAssistantDocument(req, res) {
  const { id } = req.params;
  const document = await prisma.assistantDocument.findUnique({ where: { id } });
  if (!document) throw new AppError("Documento no encontrado.", 404);
  await unlink(join(ASSISTANT_DOC_DIR, document.filename)).catch(() => {});
  await prisma.assistantDocument.delete({ where: { id } });
  res.status(204).send();
}

// --- Búsqueda de catálogo cross-tienda --------------------------------------

// (CANDIDATE_VENDOR_SELECT y CANDIDATE_INCLUDE están definidos más arriba, antes de answerTierQuestion, que también los usa.)
// Cuántos productos como máximo se traen de la base para ANALIZAR zonas —
// más ancho que CANDIDATE_LIMIT (lo que de verdad se muestra como tarjeta),
// porque hace falta ver el panorama completo (todas las provincias/
// municipios con stock) para decidir si hay que preguntar ubicación o no,
// aunque al final solo se citen unos pocos candidatos concretos.
const ZONE_POOL_LIMIT = 40;

// Bloque 30 — bug real encontrado en vivo: a diferencia de autocompleteSearch
// (search.controller.js), acá la "query" es un mensaje de chat en lenguaje
// natural ("busco audífonos inalámbricos"), no una palabra suelta de una
// barra de búsqueda — un contains() de la frase COMPLETA casi nunca
// aparece tal cual dentro de un nombre de producto ("Audífonos
// inalámbricos Pro" no contiene la subcadena "busco audífonos
// inalámbricos"), así que la búsqueda volvía SIEMPRE vacía apenas el
// cliente escribía de forma conversacional. Se extraen palabras clave
// (sacando muletillas típicas de pedido) y se busca por CUALQUIERA de
// ellas, no por la frase entera.
// Bloque 34 (fix reportado en vivo): faltaban las variantes CON TILDE de
// palabras de pregunta ("qué", "cuál", "cómo", "dónde", "están"...) — como
// el filtro compara texto en minúscula SIN plegar acentos, "qué" no
// matcheaba la entrada "que" (sin tilde) ya listada, así que colaba como
// si fuera un término de búsqueda real (ej. "¿Qué tiendas están
// verificadas?" generaba términos ["qué","tiendas","están","verificadas"]
// en vez de solo ["tiendas","verificadas"]) — no rompía nada por sí solo,
// pero ensuciaba innecesariamente cada búsqueda con ruido.
// Bloque 37 — BUG CRÍTICO encontrado en el diagnóstico (causa real de B3,
// listados vacíos pese a datos reales): faltaban verbos/palabras genéricas
// de LISTAR ("ver", "buscar" en infinitivo — solo estaba "busco"/"buscando",
// "mostrar", "todo/toda/todos/todas") y la palabra genérica "producto(s)"
// (nunca es el nombre de un producto puntual). Sin esto, "Ver todas las
// tiendas" dejaba como términos ["ver","todas"] (tras sacar "tiendas" en
// VENDOR_META_WORDS) y "Buscar productos" dejaba ["buscar","productos"] —
// ninguno matchea ningún nombre real, así que el WHERE devolvía vacío pese
// a haber 10 tiendas verificadas y 29 productos con stock reales.
// Bloque 37 (fix encontrado en la propia verificación del bloque, en vivo):
// "catálogo"/"mercancía"/"artículos" faltaban acá — quedaban como único
// término real de "Ver catálogo" y se buscaban como si fueran el NOMBRE de
// un producto (nunca lo son), dejando ese caso vacío igual que "Buscar
// productos" antes del fix. Tienen que estar en STOPWORDS (no solo en la
// señal de BROAD_LISTING_REGEX de abajo) para que el mensaje quede con
// terms:[] y active el listado amplio en vez de buscarse a sí mismo.
const STOPWORDS = new Set([
  "busco", "necesito", "quiero", "quisiera", "estoy", "buscando", "buscar", "buscas", "buscá", "encontrar",
  "encuentro", "mostrar", "mostrame", "mostrarme", "muestrame", "muéstrame", "listar", "ver", "dame", "dime",
  "decime", "comprar", "comprando", "tengo", "tienen", "tenes", "tienes", "tiene", "hay", "algo", "alguna",
  "algun", "algún", "alguno", "porfa", "porfavor", "favor", "gracias", "hola", "porfis", "de", "del", "la",
  "el", "los", "las", "un", "una", "unos", "unas", "todo", "toda", "todos", "todas", "producto", "productos",
  "catalogo", "catálogo", "mercancia", "mercancía", "articulo", "articulos", "artículo", "artículos",
  "para", "por", "que", "qué", "con", "sin", "y", "o", "en", "al", "es", "son", "me", "te", "se", "mi", "tu", "este", "esta",
  "cual", "cuál", "cuales", "cuáles", "como", "cómo", "donde", "dónde", "cuando", "cuándo", "quien", "quién",
  "estan", "están", "esta", "está", "eres", "sos", "puedo", "puede", "pueden", "podria", "podría", "hace", "hacen",
]);

// Singular de cada palabra (ver lib/searchStem.js): "paneles solares" tiene que encontrar "Panel solar".
// Las palabras del estado ("de uso", "usado", "como nuevo", "nuevo") no son nombres de producto: se quitan aquí y
// filtran aparte (conditionsFor y searchCandidateProducts).
function extractSearchTerms(rawText) {
  const words = detectConditionsInText(rawText, { includeNew: true })
    .rest
    .replace(/[¿?¡!.,;:]/g, "")
    .split(/\s+/)
    .filter((w) => w.length >= 3 && !STOPWORDS.has(w) && !CONVERSATIONAL_FILLERS.has(w));
  return [...new Set(words.map(toSearchStem))];
}

// Bloque 40 (bug real reportado en vivo): "unaccent()" en vez de un ILIKE
// pelado — contains()/ILIKE de Postgres compara byte a byte, NO pliega
// acentos, así que "audifonos" (sin tilde, muy común al escribir rápido)
// nunca matcheaba "Audífonos..." pese a ser exactamente el mismo producto
// real con stock. Ver migración 20260721000000 (CREATE EXTENSION unaccent).
async function searchTagMatches(terms) {
  const ids = new Set();
  for (const term of terms) {
    const pattern = `%${term}%`;
    const rows = await prisma.$queryRaw`
      SELECT id FROM "Product"
      WHERE "isActive" = true AND EXISTS (SELECT 1 FROM unnest(tags) AS t WHERE unaccent(t) ILIKE unaccent(${pattern}))
      LIMIT ${ZONE_POOL_LIMIT}
    `;
    rows.forEach((r) => ids.add(r.id));
  }
  return [...ids];
}

// Bloque 40 (mismo bug real, misma causa): nombre/descripción/categoría de
// producto también comparados con unaccent() de los dos lados — antes se
// hacía con Prisma "contains" directo (sensible a acentos). Se resuelve acá
// como IDs por separado y se fetchea el resto (vendor/options/price/etc.)
// con la query normal de Prisma, para no perder los includes tipados.
async function searchProductIdsByTerms(terms) {
  const ids = new Set();
  for (const term of terms) {
    const pattern = `%${term}%`;
    const rows = await prisma.$queryRaw`
      SELECT p.id FROM "Product" p
      LEFT JOIN "Category" c ON c.id = p."categoryId"
      WHERE p."isActive" = true
        AND (
          unaccent(p.name) ILIKE unaccent(${pattern})
          OR unaccent(p.description) ILIKE unaccent(${pattern})
          OR unaccent(c.name) ILIKE unaccent(${pattern})
        )
      LIMIT ${ZONE_POOL_LIMIT}
    `;
    rows.forEach((r) => ids.add(r.id));
  }
  return [...ids];
}

// Bloque 32: rango de precio aproximado en el mensaje ("entre 300 y 500",
// "de 300 a 500", "300-500") — se extraen los dos números tal cual y se
// filtra Product.price directo con ellos, en la MISMA unidad que ya usa el
// resto del sitio (nunca se intenta convertir moneda ni adivinar si el
// cliente quiso decir CUP/USD — inventar una tasa de cambio sería peor que
// no filtrar por precio en absoluto).
const PRICE_RANGE_REGEX = /(\d{2,7})\s*(?:y|a|-|hasta)\s*(\d{2,7})/i;

function extractPriceRange(text) {
  const m = text.match(PRICE_RANGE_REGEX);
  if (!m) return { priceMin: null, priceMax: null };
  const a = Number(m[1]);
  const b = Number(m[2]);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return { priceMin: null, priceMax: null };
  return { priceMin: Math.min(a, b), priceMax: Math.max(a, b) };
}

// Bloque 30/32: ahora trae también "options" (variantes reales: Color,
// Talla, etc.) y la ubicación real de cada tienda — ya no se usa solo para
// armar la tarjeta, sino para el filtrado progresivo por atributo/zona (ver
// buildZoneSummary). Pool más ancho (ZONE_POOL_LIMIT) que lo que
// finalmente se muestra como candidato (CANDIDATE_LIMIT): hace falta ver
// el panorama completo de zonas antes de recortar a los pocos que se citan.
// Bloque 32: recibe "terms" YA resueltos (ver resolveSearchContext) en vez
// de una query cruda — la extracción de palabras clave ahora puede venir
// del mensaje actual O de uno anterior en la charla, así que se resuelve
// una sola vez en el handler y se comparte con el resto del contexto de
// zona, en vez de que esta función la vuelva a derivar por su cuenta.
// Bloque 37 (Parte C — cobertura completa): se suma "category.name" al OR
// — antes SOLO se buscaba en nombre/descripción/tags, así que una consulta
// por rubro real ("busco algo de Hogar", "ver Moda") nunca matcheaba porque
// ningún producto tiene literalmente esa palabra en su nombre o descripción.
// Bloque 37 (Parte B3 — bug real diagnosticado en vivo): "broadListing"
// permite listar TODO el catálogo activo (sin filtro de nombre) cuando el
// cliente pidió explícitamente "ver/buscar productos" en general sin decir
// cuál — antes esto devolvía [] siempre que no quedara ningún término tras
// sacar las muletillas, aunque hubiera 29 productos reales con stock.
// Bloque 82: mismo criterio que search.controller.js — un producto agotado
// no debe recomendarse por el asistente de IA (solo se muestra en su propia
// tienda, "Próximamente disponibles").
// Con puntos de venta cuenta la existencia en un punto que sirva al lugar elegido (lib/salePointPublic.js).
const inStockAt = (zone) => ({ AND: [productPlaceWhere(zone ?? {})] });

// `onlyIds`: candidatos ya elegidos por el rescate de búsqueda (parecido de escritura, ver lib/chatSearchRescue.js).
async function searchCandidateProducts(terms, { priceMin, priceMax, broadListing, payment, verification, zone, onlyIds, conditions } = {}) {
  const zoneWhere = zone ? vendorZoneWhere(zone) : undefined;
  const vendorWhere = {
    isBlocked: false,
    status: "ACTIVE",
    isPrivate: false,
    // Con un lugar elegido por el cliente, solo tiendas que cubren ese lugar.
    ...(zoneWhere ? { locations: zoneWhere } : {}),
    ...(verification === "VERIFIED" ? { verificationStatus: "VERIFIED" } : verification === "UNVERIFIED" ? { verificationStatus: { not: "VERIFIED" } } : {}),
  };
  // El estado pedido ("de uso", "como nuevo") va junto al filtro de pago: los dos se suman a cada consulta de abajo.
  const paymentWhere = { ...(payment ? { paymentMethods: { has: payment } } : {}), ...(conditions?.length ? { condition: { in: conditions } } : {}) };
  const priceFilter = priceMin != null || priceMax != null ? { gte: priceMin ?? undefined, lte: priceMax ?? undefined } : undefined;

  if (!terms?.length) {
    if (!broadListing) return [];
    return presentProducts(await prisma.product.findMany({
      where: { isActive: true, overQuota: false, vendor: vendorWhere, price: priceFilter, ...paymentWhere, ...inStockAt(zone) },
      include: CANDIDATE_INCLUDE,
      take: ZONE_POOL_LIMIT,
      orderBy: [{ isFeatured: "desc" }, { createdAt: "desc" }],
    }), zone ?? {});
  }

  const matchedIds = onlyIds ?? (await searchProductIdsByTerms(terms));
  const nameOrDescMatches = matchedIds.length
    ? await prisma.product.findMany({
        where: { id: { in: matchedIds }, vendor: vendorWhere, price: priceFilter, ...paymentWhere, ...inStockAt(zone) },
        include: CANDIDATE_INCLUDE,
        take: ZONE_POOL_LIMIT,
        orderBy: [{ isFeatured: "desc" }, { createdAt: "desc" }],
      })
    : [];

  // Más términos coincidentes = más relevante (un match de 1 palabra sobre
  // 3 pesa menos que uno que matchea las 3). normalizeForMatch (plegado de
  // acentos, ver más abajo) para que este ranking sea consistente con el
  // match accent-insensitive que ya hizo la consulta de arriba.
  function termHits(p) {
    const haystack = normalizeForMatch(`${p.name} ${p.description ?? ""}`);
    return terms.filter((t) => haystack.includes(normalizeForMatch(t))).length;
  }
  let ranked = [...nameOrDescMatches].sort((a, b) => termHits(b) - termHits(a));

  if (!onlyIds && ranked.length < ZONE_POOL_LIMIT) {
    const haveIds = new Set(ranked.map((p) => p.id));
    const tagIds = (await searchTagMatches(terms)).filter((id) => !haveIds.has(id));
    const extra = tagIds.length
      ? await prisma.product.findMany({
          where: { id: { in: tagIds }, vendor: vendorWhere, price: priceFilter, ...paymentWhere, ...inStockAt(zone) },
          include: CANDIDATE_INCLUDE,
          take: ZONE_POOL_LIMIT - ranked.length,
        })
      : [];
    ranked = [...ranked, ...extra];
  }

  // Precio y existencias del punto que le toca a este cliente.
  return presentProducts(ranked, zone ?? {});
}

// --- Búsqueda de tiendas (Bloque 34 — fix reportado en vivo) ----------------

// Bug real reportado en vivo: preguntas sobre TIENDAS ("¿qué tiendas están
// verificadas?", un chip como "Verificar tiendas por zona") caían en la
// búsqueda de PRODUCTOS de arriba, que lógicamente no encuentra nada (no son
// palabras de ningún producto) — el bot terminaba diciendo "sin resultados"
// para una pregunta que la base de datos sí puede responder perfectamente,
// solo que de una tabla distinta. Se busca SIEMPRE en Vendor también (no
// solo cuando se "detecta" intención de tienda — más simple y más robusto
// que clasificar intención a mano, mismo criterio de todo este archivo: el
// backend resuelve datos reales, el modelo decide qué mostrar con eso).
const VENDOR_SEARCH_SELECT = {
  id: true,
  companyName: true,
  slug: true,
  verificationStatus: true,
  description: true,
  category: { select: { name: true } },
  businessCategory: { select: { name: true } },
  locations: { include: { province: true, municipality: true }, take: 1 },
};

// "Verificad-" en el mensaje es una señal inequívoca de que el cliente
// quiere SOLO verificadas — filtro determinístico en la consulta (nunca se
// le confía al modelo filtrar esto de una lista mixta), no una palabra de
// búsqueda más (por eso no está en STOPWORDS: si aparece, cambia el WHERE,
// no es ruido).
function wantsVerifiedOnly(message) {
  return /verificad/i.test(message) && !wantsUnverifiedOnly(message);
}

// Bloque 270: "las que NO están verificadas" no es lo mismo que "las verificadas".
function wantsUnverifiedOnly(message) {
  return /\bno\s+(est[aá]n\s+|son\s+)?verificad|sin\s+verificar/i.test(message);
}

// "VERIFIED" | "UNVERIFIED" | null
function verificationFilter(message) {
  if (wantsUnverifiedOnly(message)) return "UNVERIFIED";
  return wantsVerifiedOnly(message) ? "VERIFIED" : null;
}

// Forma de pago que pidió el cliente ("solo por transferencia" = pago anticipado).
function paymentFilter(message) {
  if (/transferenc|anticipad|prepag/i.test(message)) return "prepaid";
  if (/contra\s*entrega|contraentrega/i.test(message)) return "cod";
  return null;
}
const FILTER_WORDS = /transferenc|anticipad|prepag|contra|entrega|contraentrega|verificad|verificar|solo|unicamente/i;

// Enlaces de los botones "ver todo": mismos filtros que el cliente pidió en el chat,
// para que la página (Tiendas o Catálogo) se abra ya filtrada.
function buildStoresHref({ verification, province, municipality, message }) {
  const p = new URLSearchParams();
  if (verification === "VERIFIED") p.set("isVerified", "true");
  if (verification === "UNVERIFIED") p.set("isVerified", "false");
  if (province) p.set("provinceId", province.id);
  if (municipality) p.set("municipalityId", municipality.id);
  if (/restaurante|men[uú]\s*qr|comer|comida/i.test(message)) p.set("isRestaurant", "true");
  const qs = p.toString();
  return `/tiendas${qs ? `?${qs}` : ""}`;
}
function buildProductsHref({ terms, verification, payment, priceMax, province, municipality, conditions }) {
  const p = new URLSearchParams();
  if (terms?.length) p.set("q", terms.join(" "));
  if (conditions?.length) p.set("condition", conditions.join(","));
  if (verification === "VERIFIED") p.set("onlyVerified", "true");
  if (payment) p.set("payment", payment);
  if (priceMax != null) p.set("maxPrice", String(priceMax));
  if (province) p.set("provinceId", province.id);
  if (municipality) p.set("municipalityId", municipality.id);
  const qs = p.toString();
  return `/catalogo${qs ? `?${qs}` : ""}`;
}

// Bug real reportado en vivo: "Verificar tiendas por zona" deja como
// términos ["verificar","zona"] (ninguno es stopword de producto) — sin
// este filtro, esas palabras META sobre la BÚSQUEDA DE TIENDAS EN SÍ se
// usaban como si fueran el nombre/rubro de una tienda real (ninguna tienda
// se llama "Verificar" ni tiene un rubro "zona"), así que el WHERE nunca
// matcheaba nada y la búsqueda volvía vacía pese a haber tiendas reales
// para mostrar. Mismo criterio que "tienda"/"tiendas" ya excluidos.
const VENDOR_META_WORDS = new Set([
  "tienda", "tiendas", "verificar", "verificad", "verificada", "verificadas", "verificado", "verificados",
  "zona", "zonas", "provincia", "provincias", "municipio", "municipios", "cerca", "cercana", "cercanas", "cercano", "cercanos",
]);

// Bloque 40 (mismo bug real de acentos): companyName/rubro comparados con
// unaccent() de los dos lados — antes "contains" de Prisma directo, sensible
// a acentos (ej. "panaderia" sin tilde no matcheaba "Panadería").
async function searchVendorIdsByTerms(terms) {
  const ids = new Set();
  for (const term of terms) {
    const pattern = `%${term}%`;
    const rows = await prisma.$queryRaw`
      SELECT v.id FROM "Vendor" v
      LEFT JOIN "Category" c ON c.id = v."categoryId"
      LEFT JOIN "BusinessCategory" bc ON bc.id = v."businessCategoryId"
      WHERE v."isBlocked" = false AND v."status" = 'ACTIVE'
        AND (
          unaccent(v."companyName") ILIKE unaccent(${pattern})
          OR unaccent(c.name) ILIKE unaccent(${pattern})
          OR unaccent(bc.name) ILIKE unaccent(${pattern})
        )
    `;
    rows.forEach((r) => ids.add(r.id));
  }
  return [...ids];
}

const VENDOR_SEARCH_LIMIT = 20;
async function searchVendors({ terms, provinceId, municipalityId, verification, zone }) {
  // Con municipio o ciudad también entran las tiendas que cubren toda la provincia o el estado (vendorZoneWhere).
  const askedLocation = provinceId ? vendorZoneWhere({ provinceId, municipalityId }) : undefined;
  // El lugar elegido por el cliente manda; lo que pida en el mensaje se suma como filtro adicional.
  const chosenZone = zone ? vendorZoneWhere(zone) : undefined;
  const locationFilter = chosenZone && askedLocation ? undefined : chosenZone ?? askedLocation;
  const locationAnd = chosenZone && askedLocation ? [{ locations: chosenZone }, { locations: askedLocation }] : undefined;
  const nameOrCategoryTerms = (terms ?? []).filter((t) => !VENDOR_META_WORDS.has(t));
  // Sin términos reales de nombre/rubro (ej. la pregunta era puramente
  // sobre zona/verificación): no forzar ningún filtro de id — mostrar lo
  // que haya para esa zona/verificación tal cual, en vez de una lista
  // vacía por un filtro de texto que no corresponde.
  const idFilter = nameOrCategoryTerms.length ? { in: await searchVendorIdsByTerms(nameOrCategoryTerms) } : undefined;
  const where = {
    isBlocked: false,
    status: "ACTIVE",
    isPrivate: false,
    // Bloque 64: regla de visibilidad, independiente de verificationStatus
    // de abajo — el bot no debe ofrecer una tienda sin catálogo.
    products: { some: { isActive: true, hiddenFromStore: false, overQuota: false, NOT: { availableForTableMenu: true, vendor: { menuPublic: false } } } },
    verificationStatus: verification === "VERIFIED" ? "VERIFIED" : verification === "UNVERIFIED" ? { not: "VERIFIED" } : undefined,
    locations: locationFilter,
    ...(locationAnd ? { AND: locationAnd } : {}),
    id: idFilter,
  };
  const vendors = await prisma.vendor.findMany({
    where,
    select: VENDOR_SEARCH_SELECT,
    take: VENDOR_SEARCH_LIMIT,
    orderBy: { companyName: "asc" },
  });
  // Bloque 64: verificadas primero — ya no se puede ordenar por isVerified
  // en la propia query (es un enum de 8 valores, no un booleano).
  return vendors.sort((a, b) => (b.verificationStatus === "VERIFIED" ? 1 : 0) - (a.verificationStatus === "VERIFIED" ? 1 : 0));
}

// Texto de contexto — mismo criterio que candidatesText/zoneContext: única
// fuente de verdad sobre tiendas reales, el modelo nunca inventa un nombre
// de tienda que no esté acá.
// Bloque 41 (pedido explícito): numerado entre corchetes como CANDIDATOS
// — el modelo cita este número en "vendorIds" para pedir la tarjeta de UNA
// tienda puntual (nunca lista cada nombre en texto cuando el pedido es
// amplio, ver REGLAS/vendorByIndex en postMarketplaceChatMessage).
function vendorsText(vendors) {
  if (!vendors.length) return "(Sin tiendas para esta búsqueda/zona.)";
  return vendors
    .map((v, i) => {
      const loc = v.locations?.[0];
      const zone = loc?.province ? ` · zona: ${loc.municipality?.name ? `${loc.municipality.name}, ` : ""}${loc.province.name}` : "";
      const rubro = v.category?.name || v.businessCategory?.name;
      return `[${i + 1}] ${v.companyName}${v.verificationStatus === "VERIFIED" ? " (verificada)" : " (no verificada)"}${rubro ? ` · rubro: ${rubro}` : ""}${zone} · /tienda/${v.slug}`;
    })
    .join("\n");
}

// --- Filtrado geográfico progresivo (Bloque 32) -----------------------------

// Cache simple en memoria: 16 provincias + Isla de la Juventud, prácticamente
// estático (no cambia en caliente durante la vida del proceso) — evita una
// consulta a la base en cada mensaje del chat solo para esta lista chica.
let provincesCache = null;
async function getAllProvinces() {
  if (!provincesCache) provincesCache = await prisma.province.findMany({ select: { id: true, name: true } });
  return provincesCache;
}

// Plegado de acentos SOLO para esta detección de zona en lenguaje natural —
// nombres de provincias/municipios cubanos llevan acento muy seguido
// (Guantánamo, Camagüey...) y es común escribirlos sin tilde al chatear.
// No toca la búsqueda de productos (contains/ILIKE de Postgres, ya
// documentado como no acento-insensible en bloques anteriores, fuera de
// alcance de este bloque) — acá es un .includes() en JS sobre una lista
// chica (16-20 nombres), donde plegar acentos es barato y acota justo el
// problema nuevo que introduce esta función, sin tocar nada más.
function normalizeForMatch(s) {
  return s.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();
}

// Nombre de lugar como palabras completas y, si coinciden varios, el más largo. Antes bastaba con que el nombre apareciera
// dentro del texto: el "para" de "para mi casa" se leía como el estado de Pará (Brasil) y "Santiago de Cuba" como la región de
// Santiago (Chile), y lo que sobraba ("cuba") se buscaba como si fuera un producto. Un nombre que también es una palabra
// común del español ("para") nunca cuenta como lugar.
const placeWords = (s) => normalizeForMatch(s).replace(/[^a-z0-9ñ]+/g, " ").trim();
function findPlaceInText(places, text) {
  const haystack = ` ${placeWords(text)} `;
  let best = null;
  for (const place of places) {
    const name = placeWords(place.name);
    if (name.length < 4 || STOPWORDS.has(name) || CONVERSATIONAL_FILLERS.has(name)) continue;
    if (haystack.includes(` ${name} `) && (!best || name.length > placeWords(best.name).length)) best = place;
  }
  return best;
}

async function detectProvinceInText(text) {
  return findPlaceInText(await getAllProvinces(), text);
}

// Bloque 32: en Cuba, la CAPITAL de varias provincias se llama exactamente
// igual que la provincia (ej. el municipio "Santiago de Cuba" dentro de la
// provincia "Santiago de Cuba") — sin este resguardo, un cliente que solo
// escribe el nombre de la provincia haría matchear ESE municipio homónimo
// de pura casualidad de texto, resolviendo la zona a la capital de una y
// saltándose la pregunta "¿capital o municipio?" que pide el escenario 4.
// Solo cuenta como respuesta explícita de la capital si el mensaje además
// dice "capital".
function detectMunicipalityMatch(municipalities, norm, provinceName) {
  const isCapitalKeyword = /\bcapital\b/.test(norm);
  const candidates = municipalities.filter((m) => isCapitalKeyword || normalizeForMatch(m.name) !== normalizeForMatch(provinceName));
  return findPlaceInText(candidates, norm);
}

async function detectMunicipalityInText(text, provinceId, provinceName) {
  if (!provinceId) return null;
  const municipalities = await prisma.municipality.findMany({ where: { provinceId }, select: { id: true, name: true, provinceId: true } });
  const norm = normalizeForMatch(text);
  return detectMunicipalityMatch(municipalities, norm, provinceName);
}

// Bloque 32 — bug real encontrado en vivo: a diferencia de la zona (ver
// resolveZoneFromContext, que SÍ mira el historial), esto al principio solo
// miraba el mensaje actual — con "Santiago de Cuba" (una respuesta a la
// pregunta de provincia, sin ningún término de producto) la búsqueda salía
// vacía de nuevo, aunque el producto ("ventilador de pie") ya estuviera
// clarísimo un mensaje antes en la misma charla. Mismo criterio que la
// zona: el mensaje ACTUAL manda si trae término de producto propio (así
// "mejor un freezer" sí reemplaza el filtro anterior, escenario de cambio
// de idea); si no trae ninguno, se reusan los términos/precio del último
// mensaje del cliente que sí los tenía.
// Bloque 32 — segundo bug real encontrado en vivo, mismo probe: nombres de
// lugar ("Santiago", "Cuba", "Segundo", "Frente"...) pasan el filtro de
// STOPWORDS sin problema (no son muletillas de pedido, son sustantivos
// largos como cualquier otro), así que un mensaje que en realidad es SOLO
// una respuesta de zona ("Santiago de Cuba") igual generaba "términos
// propios" no vacíos y el fallback de arriba nunca se activaba — la
// búsqueda terminaba filtrando por "santiago"/"cuba" contra nombre/
// descripción de producto y devolvía cualquier cosa que matcheara esas
// palabras sueltas (confirmado en vivo: devolvió una camiseta). Se
// descartan las palabras que ya forman parte de la provincia/municipio
// YA detectado (resolveZoneFromContext) antes de decidir si el mensaje
// "trae término de producto propio" — así una respuesta puramente de zona
// cae al fallback de historial en vez de buscarse a sí misma como si fuera
// el nombre de un producto.
function stripZoneWords(terms, ...zoneNames) {
  // Con la forma singular también (los términos ya vienen en singular: "Las Tunas" -> "tuna", "Matanzas" -> "matanza").
  const zoneWords = new Set(zoneNames.filter(Boolean).flatMap((name) => normalizeForMatch(name).split(/\s+/)).flatMap((w) => [w, normalizeForMatch(toSearchStem(w))]));
  return terms.filter((t) => !zoneWords.has(normalizeForMatch(t)));
}

// Bloque 37 (Parte B3): señal de "el cliente quiere ver productos EN
// GENERAL" (ej. "buscar productos", "ver catálogo") — se chequea sobre el
// texto CRUDO (antes de sacar muletillas), porque justamente "producto(s)"
// es de las palabras que ahora se descartan como ruido (ver STOPWORDS). Sin
// esta señal, un mensaje así quedaría con terms:[] y searchCandidateProducts
// devolvería [] pese a haber productos reales — con la señal, en cambio,
// se listan los productos reales sin filtro de nombre.
const BROAD_LISTING_REGEX = /\b(producto|productos|catalogo|catálogo|mercanc[ií]a|articulo|art[ií]culos)\b/i;

function resolveSearchContext(message, history, requestedProvince, requestedMunicipality) {
  const zoneNames = [requestedProvince?.name, requestedMunicipality?.name];
  const ownTerms = stripZoneWords(extractSearchTerms(message), ...zoneNames);
  const ownPrice = extractPriceRange(message);
  if (ownTerms.length > 0) return { terms: ownTerms, priceMin: ownPrice.priceMin, priceMax: ownPrice.priceMax, broadListing: false, source: message };

  for (let i = history.length - 1; i >= 0; i--) {
    if (history[i].role !== "user") continue;
    const priorTerms = stripZoneWords(extractSearchTerms(history[i].content), ...zoneNames);
    if (priorTerms.length > 0) {
      const priorPrice = extractPriceRange(history[i].content);
      return { terms: priorTerms, priceMin: priorPrice.priceMin, priceMax: priorPrice.priceMax, broadListing: false, source: history[i].content };
    }
  }
  return { terms: [], priceMin: ownPrice.priceMin, priceMax: ownPrice.priceMax, broadListing: BROAD_LISTING_REGEX.test(message) };
}

// Reconstruye qué zona está pidiendo el cliente EN ESTA CHARLA: primero el
// mensaje actual: si no menciona ninguna provincia/municipio (ej. el
// cliente solo contesta "Segundo Frente" a la pregunta que hizo el bot en
// el turno anterior), se busca hacia atrás en el historial reciente — sin
// esto, un mensaje de una sola palabra que solo responde "¿en qué
// municipio?" perdería la zona ya establecida en la charla.
// Bloque 37 — BUG CRÍTICO encontrado en el diagnóstico (causa real de la
// alucinación de ubicación + autocontradicción reportadas): este fallback
// escaneaba TODO el historial sin filtrar por rol, a diferencia de su
// función hermana (resolveSearchContext, que sí restringe a role==="user").
// Si el bot mencionaba alguna vez una provincia real en su propia respuesta
// (ej. al listar la zona de una tienda), un turno después este código la
// releía como si el CLIENTE la hubiera dicho, "fijando" una ubicación falsa
// en la charla — y esa ubicación falsa después se usaba para filtrar
// tiendas/productos, produciendo la contradicción tres turnos más tarde
// ("te dije Santiago" -> "no tengo información"). Nunca se puede confiar en
// texto generado por el modelo como si fuera un dato confirmado por el
// cliente — mismo principio de "nunca confíes en el modelo" ya aplicado en
// todo este archivo, ahora también para detectar zona.
async function resolveZoneFromContext(message, history) {
  const userHistory = history.filter((h) => h.role === "user");
  let province = await detectProvinceInText(message);
  for (let i = userHistory.length - 1; i >= 0 && !province; i--) {
    province = await detectProvinceInText(userHistory[i].content);
  }
  let municipality = province ? await detectMunicipalityInText(message, province.id, province.name) : null;
  for (let i = userHistory.length - 1; i >= 0 && province && !municipality; i--) {
    municipality = await detectMunicipalityInText(userHistory[i].content, province.id, province.name);
  }
  return { province, municipality };
}

// Agrupa los candidatos CON STOCK real (nunca agotado — preguntar "¿en qué
// zona?" sobre algo que no hay en NINGÚN lado no tiene sentido) por
// provincia/municipio de su tienda — esto es lo que le permite al bot saber
// si hace falta preguntar ubicación (>1 provincia), preguntar municipio
// (>1 dentro de la ya elegida), o ya hay una respuesta única y clara.
function summarizeZones(products) {
  const byProvince = new Map();
  for (const p of products) {
    if (!p.unlimitedStock && p.stock <= 0) continue;
    const loc = p.vendor.locations?.[0];
    if (!loc?.province) continue;
    if (!byProvince.has(loc.province.id)) {
      byProvince.set(loc.province.id, { id: loc.province.id, name: loc.province.name, municipalities: new Map(), productIds: new Set() });
    }
    const entry = byProvince.get(loc.province.id);
    entry.productIds.add(p.id);
    if (loc.municipality) {
      if (!entry.municipalities.has(loc.municipality.id)) {
        entry.municipalities.set(loc.municipality.id, { id: loc.municipality.id, name: loc.municipality.name, productIds: new Set() });
      }
      entry.municipalities.get(loc.municipality.id).productIds.add(p.id);
    }
  }
  return [...byProvince.values()]
    .map((p) => ({
      id: p.id,
      name: p.name,
      count: p.productIds.size,
      municipalities: [...p.municipalities.values()].map((m) => ({ id: m.id, name: m.name, count: m.productIds.size })),
    }))
    .sort((a, b) => b.count - a.count);
}

async function getAdjacentProvinceIds(provinceId) {
  const rows = await prisma.provinceAdjacency.findMany({ where: { provinceAId: provinceId }, select: { provinceBId: true } });
  return rows.map((r) => r.provinceBId);
}

// Del pool ancho (ZONE_POOL_LIMIT), los candidatos que de verdad se CITAN y
// muestran como tarjeta son solo los primeros CANDIDATE_LIMIT — si el
// cliente ya pidió una zona puntual, priorizamos que esos primeros sean de
// esa zona (o su fallback real) en vez de los más relevantes por palabra
// pero de cualquier lado del país. Sort estable: dentro de cada nivel de
// zona se mantiene el orden por relevancia de término ya calculado antes.
function prioritizeByZone(products, requestedProvince, requestedMunicipality, adjacentIds) {
  function tier(p) {
    const loc = p.vendor.locations?.[0];
    if (!loc?.province) return 3;
    if (requestedMunicipality && loc.municipality?.id === requestedMunicipality.id) return 0;
    if (requestedProvince && loc.province.id === requestedProvince.id) return 1;
    if (adjacentIds?.includes(loc.province.id)) return 2;
    return 3;
  }
  return [...products].sort((a, b) => tier(a) - tier(b));
}

// Texto de contexto de zona que se le pasa al modelo como única fuente de
// verdad — nunca ve la lista completa de provincias/municipios de Cuba
// (eso viviría cableado en el prompt, lo que el bloque pide evitar), solo
// el resultado YA resuelto de ESTA búsqueda puntual.
function buildZoneContext({ terms, priceMin, priceMax, products, requestedProvince, requestedMunicipality, adjacentIds }) {
  const filtersLine = `Filtros detectados en el pedido del cliente: ${
    priceMin != null ? `precio entre ${priceMin} y ${priceMax}` : "(sin rango de precio)"
  }; términos de búsqueda: ${terms.join(", ") || "(ninguno)"}.`;

  const zoneAskedLine = `Zona pedida por el cliente en esta charla: ${
    requestedMunicipality
      ? `municipio "${requestedMunicipality.name}" (provincia ${requestedProvince.name}).`
      : requestedProvince
        ? `provincia "${requestedProvince.name}" (sin municipio especificado todavía).`
        : "(el cliente no especificó ubicación todavía)."
  }`;

  const zones = summarizeZones(products);
  if (!zones.length) {
    return `${filtersLine}\n${zoneAskedLine}\nZONAS con stock real para esta búsqueda: ninguna — no encontramos este producto con stock en ninguna tienda del marketplace ahora mismo.`;
  }

  const zoneLines = zones.map((z) => {
    const isRequested = requestedProvince && z.id === requestedProvince.id;
    const isAdjacent = adjacentIds.includes(z.id);
    const tag = isRequested ? " [ZONA PEDIDA POR EL CLIENTE]" : isAdjacent ? " [provincia VECINA de la pedida — no es la pedida]" : "";
    const munis = z.municipalities.length
      ? ` — municipios con stock: ${z.municipalities.map((m) => `${m.name} (${m.count})`).join(", ")}`
      : "";
    let withinFlag = "";
    if (isRequested && requestedMunicipality && !z.municipalities.some((m) => m.id === requestedMunicipality.id)) {
      withinFlag = ` · SIN stock en el municipio "${requestedMunicipality.name}" (el pedido puntual del cliente) — sí hay en los municipios listados arriba de esa misma provincia.`;
    }
    return `- ${z.name}${tag}: ${z.count} resultado(s) con stock${munis}${withinFlag}`;
  });

  // Con una sola provincia no hay nada que elegir: preguntarla solo agrega un paso.
  const singleZone = zones.length === 1 && !requestedProvince ? `\nSolo hay resultados en ${zones[0].name}: NO preguntes la provincia; muestra ya los candidatos (cita sus números) y di dónde están.` : "";
  return `${filtersLine}\n${zoneAskedLine}\nZONAS con stock real para esta búsqueda (única fuente de verdad — nunca inventes otra tienda, zona o stock):\n${zoneLines.join("\n")}${singleZone}`;
}

// Bloque 32: suma zona real (provincia/municipio de la tienda) y variantes
// reales (options/tags) — antes solo alcanzaba con precio/stock/tienda
// porque no había ni pregunta de ubicación ni de atributo progresiva.
// Envío vigente del producto (el de la tienda manda sobre el del producto, ver lib/shipping.js).
function candidateShippingText(p) {
  const s = effectiveShipping(p, p.vendor);
  if (s.mode === "COORDINATE") return "envío: a coordinar con la tienda";
  if (s.mode === "FIXED") {
    const amount = s.local === s.other ? fmtPrice(s.local, s.currency) : `${fmtPrice(s.local, s.currency)} en la provincia de la tienda, ${fmtPrice(s.other, s.currency)} fuera`;
    return `envío: ${amount}${s.source === "STORE" ? " por pedido" : s.perUnit ? " por unidad" : " por pedido"}`;
  }
  return "envío: gratis";
}

function candidatesText(products) {
  if (!products.length) return "(Sin resultados para esta búsqueda.)";
  return products
    .map((p, i) => {
      const price = fmtPrice(p.price, p.currency) + (p.oldPrice ? ` (antes ${fmtPrice(p.oldPrice, p.currency)})` : "") + tiersText(p);
      const stock = p.unlimitedStock ? "disponible siempre (sin límite de stock)" : p.stock > 0 ? `stock ${p.stock}` : "AGOTADO";
      const verified = p.vendor.verificationStatus === "VERIFIED" ? " · tienda verificada" : "";
      const loc = p.vendor.locations?.[0];
      const zone = loc?.province ? ` · zona: ${loc.municipality?.name ? `${loc.municipality.name}, ` : ""}${loc.province.name}` : "";
      const options = p.options?.length ? ` · variantes: ${p.options.map((o) => `${o.name}(${o.values.join("/")})`).join("; ")}` : "";
      const tags = p.tags?.length ? ` · tags: ${p.tags.join(", ")}` : "";
      return `[${i + 1}] ${p.name} · ${price} · estado: ${conditionLabel(p.condition) ?? "Nuevo"} · ${stock} · ${candidateShippingText(p)} · tienda: ${p.vendor.companyName}${verified}${zone}${options}${tags}`;
    })
    .join("\n");
}

// Bloque 34: suma description/oldPrice (ya venían del pool sin select
// explícito, Prisma trae todos los escalares por defecto — ver
// CANDIDATE_INCLUDE) para la descripción corta y el badge de descuento del
// nuevo diseño de tarjeta.
function toCardProduct(p) {
  return {
    id: p.id,
    name: p.name,
    slug: p.slug,
    price: p.price,
    oldPrice: p.oldPrice,
    currency: p.currency,
    description: p.description,
    images: p.images,
    stock: p.stock,
    unlimitedStock: p.unlimitedStock ?? false,
    condition: p.condition ?? "NEW",
    ...(p.salePoints ? { salePoints: p.salePoints, pointId: p.pointId, vendorId: p.vendorId } : {}),
    vendor: withComputedVendorFields({ companyName: p.vendor.companyName, slug: p.vendor.slug, color: p.vendor.color, verificationStatus: p.vendor.verificationStatus }),
  };
}

// Bloque 41 (pedido explícito): forma que consume la tarjeta de tienda del
// chat (MarketplaceChatWidget.jsx) — se muestra SOLO cuando el modelo citó
// esa tienda puntual en "vendorIds" (pregunta sobre una tienda específica),
// nunca para un pedido amplio de "ver tiendas" (ahí va showAllStoresButton).
function toVendorCard(v) {
  const loc = v.locations?.[0];
  return {
    id: v.id,
    companyName: v.companyName,
    slug: v.slug,
    isVerified: v.verificationStatus === "VERIFIED",
    rubro: v.category?.name || v.businessCategory?.name || null,
    zone: loc?.province ? `${loc.municipality?.name ? `${loc.municipality.name}, ` : ""}${loc.province.name}` : null,
  };
}

// --- Consulta de pedidos (cross-tienda) --------------------------------------

// Bloque 31: mismo mecanismo que lookupOrderContext en chat.controller.js,
// pero SIN vendorId — el bot general puede ver pedidos de CUALQUIER tienda
// que pertenezcan a este cliente (por su email de sesión si está logueado,
// o el email/código que escriba). Mismo criterio de privacidad: nunca se
// exponen teléfono/dirección, solo código/estado/ítems/total/fecha.
const ORDER_STATUS_LABEL = { NEW: "Pendiente", PREPARING: "Vendido/Confirmado", READY: "En camino", DELIVERED: "Entregado", CANCELLED: "Rechazado" };
const EMAIL_REGEX = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/;
const ORDER_CODE_REGEX = /\bZ-[A-Z0-9]{4,}\b/i;

// Bloque 42 (optimización de tokens): los documentos que sube el admin
// (AdminAssistant.jsx) son lo más caro del prompt y la mayoría de los
// mensajes ("hola", "busco audífonos") no los necesitan para nada. Se
// mandan SOLO cuando el mensaje ACTUAL toca un tema probable de esos
// documentos (políticas/planes/verificación/horarios/FAQ) — detección
// simple por palabras clave, mismo estilo que extractSearchTerms de
// arriba. Duplicado a propósito respecto a chat.controller.js (mismo
// criterio de siempre: los dos bots son hermanos independientes).
const DOC_RELEVANCE_REGEX =
  /pol[ií]tica|garant[ií]a|devoluci[oó]n|reembolso|env[ií]o|entrega|horario|atienden|abren|cierran|faq|preguntas frecuentes|reclamo|cambio|factura|t[eé]rminos|condiciones|privacidad|plan|verificaci[oó]n|verificad|suscripci[oó]n|vender|registr/i;

function messageNeedsDocument(message) {
  return DOC_RELEVANCE_REGEX.test(message);
}

async function resolveSessionEmail(userId) {
  if (!userId) return null;
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { email: true } });
  return user?.email ?? null;
}

// Sin esto, CUALQUIER mensaje de un cliente logueado (ej. "busco
// audífonos") dispararía una consulta de pedidos de fondo solo por tener
// sessionEmail disponible — el email de sesión únicamente se usa como
// fallback si el mensaje realmente parece una pregunta de pedido; un
// email/código escrito a mano en el texto siempre dispara la búsqueda
// igual, sin importar las palabras alrededor (señal inequívoca).
const ORDER_INTENT_REGEX = /pedido|orden(?!ar)|compra|confirmaci[oó]n|env[ií]o|entrega/i;

// Bloque 184 (auditoría de seguridad — hallazgo confirmado): esta ruta es
// PÚBLICA (assistant.routes.js, sin authenticate). Antes, el email escrito a
// mano en el texto tenía PRIORIDAD sobre el email de la sesión y se usaba
// tal cual en el `where`, sin compararlo con quién está preguntando. Es
// decir: cualquiera, sin login, escribiendo "estado del pedido de
// victima@gmail.com" recibía los últimos 5 pedidos de esa persona —
// código, tienda, estado, total y fecha — en cualquier tienda del
// marketplace, además de servir de oráculo para saber si un correo tiene
// cuenta acá. De ahora en más un email SOLO consulta pedidos si es el de la
// propia sesión; para un invitado, la única llave válida es el código de
// pedido (que es el dato secreto que recibió por correo).
function resolveOrderLookupEmail(message, sessionEmail) {
  const typedEmail = message.match(EMAIL_REGEX)?.[0]?.toLowerCase() ?? null;
  const ownEmail = sessionEmail?.trim().toLowerCase() ?? null;

  if (typedEmail) {
    return typedEmail === ownEmail ? { email: ownEmail } : { email: null, foreign: true };
  }
  return { email: ORDER_INTENT_REGEX.test(message) ? ownEmail : null };
}

async function lookupOrderContext(message, sessionEmail) {
  const codeMatch = message.match(ORDER_CODE_REGEX);
  const { email, foreign } = resolveOrderLookupEmail(message, sessionEmail);

  if (foreign && !codeMatch) {
    return `CONSULTA DE PEDIDO: el cliente escribió un correo que NO es el de la sesión con la que está hablando, así que no se consultó nada — los pedidos de otra persona no se muestran nunca. Pídele amablemente que inicie sesión con ese correo y revise "Mis Pedidos", o que te pase el número de pedido (formato Z-XXXX) que le llegó por correo. No inventes ningún estado.`;
  }
  if (!email && !codeMatch) return null;

  const or = [];
  if (email) or.push({ customerEmail: { equals: email, mode: "insensitive" } });
  if (codeMatch) or.push({ code: { equals: codeMatch[0].toUpperCase() } });

  const orders = await prisma.order.findMany({
    where: { OR: or },
    orderBy: { createdAt: "desc" },
    take: 5,
    include: { items: true, vendor: { select: { companyName: true } } },
  });

  if (orders.length === 0) {
    return `CONSULTA DE PEDIDO: el cliente preguntó por un pedido (email/número "${email ?? codeMatch[0]}") pero NO se encontró ningún pedido con ese dato en ninguna tienda. Dilo claramente — recién ahí, y solo ahí, sugiere revisar "Mis Pedidos" en su cuenta o contactar soporte. Nunca inventes un estado.`;
  }

  // Bloque 31: bug real encontrado en vivo — con VARIOS pedidos (este bot
  // agrega de CUALQUIER tienda, a diferencia del bot de tienda que casi
  // siempre tiene 0-1 pedido por cliente), el detalle de ítem-por-ítem de
  // cada uno hacía que la respuesta se cortara a mitad de camino por el
  // límite de tokens de salida (350) antes de listarlos todos. Formato
  // compacto (sin enumerar cada producto) para que SIEMPRE entren los 5.
  const lines = orders.map(
    (o) => `${o.code} (${o.vendor.companyName}): "${ORDER_STATUS_LABEL[o.status]}", ${o.items.length} prod., ${fmtCUP(o.total)}, ${new Date(o.createdAt).toLocaleDateString("es-CU")}.`
  );
  return `CONSULTA DE PEDIDO: el cliente preguntó por su pedido. Pedido(s) encontrado(s) con ese email/número (única fuente de verdad, no agregues ni cambies nada — puede haber pedidos de distintas tiendas):\n${lines.join("\n")}`;
}

// --- Prompt del bot general --------------------------------------------------

// Bloque 37 (Parte B5 — bug real reportado: respuestas genéricas de folleto
// sin datos concretos para "¿cuáles son los planes?", "cómo vender", "crear
// tienda"): antes esto dependía 100% de que el admin hubiera subido un
// documento con esta info (AdminAssistant.jsx) — si no lo subió, el modelo
// caía en frases genéricas de su propio entrenamiento en vez de admitir que
// no sabía. Esto fija como CONTENIDO DE REFERENCIA REAL (mismo criterio que
// el catálogo: el modelo lo consulta, nunca lo inventa) los datos reales de
// planes/verificación ya visibles en el sitio (PlanComparisonModal.jsx,
// Faq.jsx, VendorVerification.jsx) — así la respuesta es siempre concreta
// exista o no un documento adicional del admin.
// Referencia de la plataforma para el modelo: los pasos son fijos, pero los planes, límites y precios salen de la base de datos
// en el momento de la pregunta (lib/platformFacts.js), nunca de un texto escrito a mano.
const buildPlatformReference = async (siteName) => `${siteName.toUpperCase()} (datos reales vigentes, cítalos tal cual, nunca inventes otros):
- Comprar: eliges productos de una tienda y coordinas el pedido con ella. Cada pedido es de UNA sola tienda.
- Vender: te registras como vendedor (/vendedor/ingresar?tab=registro) y eliges uno de estos planes (/planes).
- Planes y precios vigentes:
${await planFactsForPrompt()}
- Verificación: panel de vendedor > Verificación; el equipo revisa los documentos y, si se aprueba, se paga la suscripción.
- ${siteName} no procesa los pagos entre comprador y vendedor; solo cobra la suscripción al vendedor.`;

// Bloque 42: los documentos admin (igual que el .txt/PDF de cada tienda en
// chat.controller.js) solo viajan en el prompt cuando el mensaje ACTUAL
// parece necesitarlos (preguntas de política/plan/verificación/etc. — ver
// messageNeedsDocument) — un saludo o "quiero comprar X" no los carga. Corte
// de 20000 a 5000 chars por el mismo motivo: son el ítem más caro del
// prompt y casi nunca hace falta el documento completo para responder.
async function loadAdminDocsParts(message) {
  if (!messageNeedsDocument(message)) return [];
  const documents = await prisma.assistantDocument.findMany({ orderBy: { createdAt: "desc" } });
  const parts = [];
  for (const doc of documents) {
    try {
      const filepath = join(ASSISTANT_DOC_DIR, doc.filename);
      if (doc.filename.toLowerCase().endsWith(".txt")) {
        const text = await readFile(filepath, "utf-8");
        parts.push({ text: `\nDocumento "${doc.originalName}" (info de la plataforma):\n${text.slice(0, 5000)}` });
      } else if (doc.filename.toLowerCase().endsWith(".pdf")) {
        const text = await readPdfText(filepath, 5000);
        if (text) parts.push({ text: `\nDocumento "${doc.originalName}" (info de la plataforma):\n${text}` });
      }
    } catch {
      // Documento no legible (borrado del disco a mano, etc.) — el bot
      // sigue andando solo con el catálogo, no corta la conversación.
    }
  }
  return parts;
}

// Bloque 28/30: mismo criterio de brevedad/anti-alucinación de siempre, acá
// adaptado a un bot que NO pertenece a una tienda — busca en todo el
// marketplace y nunca ejecuta ninguna acción de carrito (a diferencia del
// bot de tienda), solo recomienda y deja que el cliente haga click a la
// tienda/producto real para agregar.
// Bloque 32: suma "zoneContext" (Filtros detectados + Zona pedida + ZONAS
// con stock real, ver buildZoneContext) — mismo criterio de siempre: la
// data real la resuelve el backend con consultas reales, el modelo solo
// decide QUÉ PREGUNTAR o mostrar en base a eso, nunca inventa una zona o
// stock que no esté en ese bloque.
// Bloque 287: la referencia fija de la plataforma (planes, precios, verificación: ~2.000
// letras) solo viaja cuando la conversación trata de la plataforma, no en cada búsqueda.
const PLATFORM_TOPIC_RE = /plan|suscrip|business|regular|verific|badge|registr|vender|vendedor|crear (una )?tienda|como (compr|vend|funcion)|comprar aqui|cuesta|cuanto vale|gratis|pagar|medios? de pago|politica|envio|devol|garantia|ayuda|soporte|que es /;
function needsPlatformReference(message, history = []) {
  const norm = (t) => String(t ?? "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  const recent = [message, ...history.filter((m) => m.role === "user").slice(-2).map((m) => m.content)];
  return recent.some((t) => PLATFORM_TOPIC_RE.test(norm(t)));
}

async function buildMarketplaceSystemParts(candidates, orderContext, zoneContext, vendorContext, message, history = [], chosenPlace = "", chosenZone = null) {
  const fewShot = await buildFewShotBlock("GENERAL");
  const { siteName } = await getBrandSettings();
  const liveSnapshot = await getLiveSnapshot(chosenZone, chosenPlace).catch(() => "");
  // Páginas del sitio relacionadas con la pregunta. Si es una búsqueda con productos encontrados, solo las que tratan
  // claramente del tema (por su título), para no mezclar texto legal con una compra.
  const knowledge = (await searchSiteKnowledge(message).catch(() => [])).filter((c) => !candidates.length || c.titleHit);
  const knowledgeBlock = siteKnowledgeText(knowledge);
  const parts = [
    {
      // Bloque 31: CONSULTA DE PEDIDO va PRIMERO que cualquier otra cosa —
      // mismo fix que chat.controller.js (Bloque 30): con este bloque más
      // abajo, un modelo chico llegó a contradecir datos reales ya
      // resueltos acá. Un modelo chico le presta más atención a lo que lee
      // primero.
      text: `${orderContext ? `${orderContext}\n\n` : ""}Eres el asistente de compras de ${siteName}, un marketplace de tiendas en Cuba — NO representas una tienda puntual, ayudas a encontrar el producto ideal en TODO el marketplace y a entender cómo funciona la plataforma.

CANDIDATOS encontrados para esta búsqueda (número de catálogo entre corchetes, único válido — nunca inventes otro; cada uno ya incluye su zona real y variantes reales si tiene):
${candidatesText(candidates)}

TIENDAS encontradas para esta búsqueda/zona (única fuente real sobre tiendas — nombre, si está verificada o no, rubro y zona; usa esto para CUALQUIER pregunta sobre tiendas/verificación, nunca la búsqueda de productos de arriba para eso):
${vendorContext}

${zoneContext}

${liveSnapshot ? `${liveSnapshot}

` : ""}${knowledgeBlock ? `${knowledgeBlock}\n\n` : ""}${needsPlatformReference(message, history) ? `${await buildPlatformReference(siteName)}\n\n` : ""}REGLAS:
- Datos: todo sale de los bloques de arriba (CANDIDATOS, TIENDAS, ZONAS, información oficial del sitio, datos de la plataforma, documentos). Nunca inventes productos, tiendas, precios, stock, zonas, planes ni políticas. Si el dato no está, dilo en una frase. Si no se entiende qué pide y nada de arriba responde, pide que lo explique con otras palabras.
- Alcance: productos y tiendas de ${siteName} y cómo funciona la plataforma (comprar, vender, verificación, planes, pagos, entregas, cuentas, privacidad, API para socios), siempre con datos concretos. Otros temas: dilo breve y amable, sin responderlos.
- Estilo: español neutro como en Cuba (nunca vosotros, vale, tío, coger, ordenador, móvil). Máximo 2 oraciones cortas (unas 30 palabras), sin saludos, disculpas ni exclamaciones. Primero el dato (precio con moneda, stock, tienda, zona, plan) y, si hace falta, una sola pregunta. Listas: un elemento por línea con "- "; para comparar, tabla markdown.
- Conversación: relee el historial. Nunca repitas una pregunta o frase, nunca pidas un dato ya dado, nunca te contradigas ni niegues datos reales que ya mostraste. Una sola pregunta por mensaje.
- Ubicación del cliente: la zona de una tienda NO es la del cliente. La única fuente de dónde está el cliente es "Zona pedida por el cliente" (o el lugar que eligió en el sitio). Si dice "mi provincia" sin nombrarla, pregunta cuál (una vez).
- Cómo funciona el sitio: responde con "INFORMACIÓN OFICIAL DEL SITIO", en tus palabras y corto, nombrando la página donde está. Si no lo cubre, dilo y sugiere /faq o /contacto.
- Tiendas (verificadas, rubro, zona, si existe una): responde con TIENDAS, nunca con los productos. Una tienda puntual o pocas (2-3): cita sus números en "vendorIds" sin repetir sus datos en el texto. Pedido amplio con más de 3: no enumeres nombres; texto corto y "showAllStoresButton": true.
- Responde directo si ya hay una respuesta clara; pregunta solo cuando haga falta para no equivocarte, de a UN dato:
  1) Si hay rango de precio en "Filtros detectados": muestra ya los candidatos; nunca preguntes la zona (como mucho, una variante real para elegir entre modelos distintos).
  2) Si no hay rango de precio, el cliente no dio ubicación y ZONAS tiene stock en MÁS DE UNA provincia: pregunta la provincia, sin tarjetas.
  3) Si ya hay provincia y en ella hay stock en MÁS DE UN municipio: pregunta el municipio (la capital y los reales listados), sin tarjetas.
  4) Si queda un resultado claro: muéstralo sin preguntar.
  5) Si pide un atributo ("en negro") sin decir qué producto: pregunta qué producto.
  Si pide varias opciones de un atributo y solo hay algunas, di cuál sí y cuál no.
- Sin stock en la zona pedida pero sí en otro municipio de la provincia o en una provincia VECINA: nombra dónde sí hay y la tienda, y sugiere contactarla; nunca prometas envíos por ella. Si no hay en ninguna zona, dilo claro.
- No tocas el carrito: solo recomiendas y muestras tarjetas ("puedes verlo" o "agregarlo desde la tienda"). El carrito admite productos de UNA sola tienda por pedido: si mezcla tiendas, explícalo y que complete una primero.
- Si "text" menciona productos encontrados, cita SIEMPRE sus números en productIds; si no muestras ninguno, productIds vacío.
- Estado del producto: cada candidato dice su "estado" (Nuevo, Caja abierta, Como nuevo, De uso, Reacondicionado). Dilo cuando no sea Nuevo o cuando lo pregunten, y nunca llames nuevo a uno que no lo es. "Usado" y "de uso" son lo mismo.
- Precios por cantidad (mayoreo): si el cliente los pide, copia los "precios por cantidad" del candidato, uno por línea, aunque pase de 2 oraciones; si el candidato no los tiene, di que cuesta lo mismo por unidad. Nunca sugieras "ver precios por cantidad" de un producto que no los tiene.
- Pedidos: si arriba aparece "CONSULTA DE PEDIDO", es el resultado real: úsalo tal cual. Si no aparece, pide el email o el número de confirmación antes de mandarlo a "Mis pedidos".

${fewShot}

SALIDA (solo JSON): {"text": "...", "productIds": ["N"], "vendorIds": ["N"], "showAllStoresButton": false, "suggestedFollowUps": ["...", "..."]}
- text: tus palabras, nunca números de catálogo ni IDs.
- productIds: números (entre corchetes en CANDIDATOS) de lo que mencionas, máximo 3; si hay más, el sistema agrega un botón "Ver todos".
- vendorIds: números de TIENDAS para una tienda puntual o hasta 3; showAllStoresButton: true solo para un pedido amplio con más de 3.
- suggestedFollowUps: 2-3 preguntas cortas (3-6 palabras) que el cliente haría después de ESTA respuesta, basadas en datos reales y distintas cada vez.
- Ejemplo (resultado claro): {"text": "Lo tiene [tienda] en Holguín, a 120 USD.", "productIds": ["1"], "suggestedFollowUps": ["Ver más opciones", "¿Cómo lo compro?"]}
- Ejemplo (falta la provincia y hay stock en varias): {"text": "¿En qué provincia estás para mostrarte la más cercana?", "productIds": [], "suggestedFollowUps": ["<provincia real de ZONAS>", "<otra provincia real de ZONAS>"]} — nunca sugieras una provincia que no aparezca en ZONAS o TIENDAS.
- Ejemplo (tiendas, pedido amplio): {"text": "Tenemos varias tiendas disponibles.", "showAllStoresButton": true, "suggestedFollowUps": ["Buscar por rubro", "Buscar un producto"]}`,
    },
  ];
  // Sin productos candidatos no hay nada que filtrar por zona: el modelo no ve las reglas ni el ejemplo de preguntar la
  // provincia (los copiaba hasta para "¿hacen envíos a domicilio?") y responde con la información del sitio.
  if (!candidates.length) {
    parts[0].text = parts[0].text
      .split("\n")
      .filter((line) => !/^ {2}[23]\) Si /.test(line) && !line.startsWith("- Ejemplo (falta la provincia"))
      .join("\n")
      .replace("REGLAS:\n", "REGLAS:\n- Esta vez NO hay productos candidatos: nunca preguntes provincia, municipio ni zona. Si la pregunta es sobre cómo funciona el sitio, responde con INFORMACIÓN OFICIAL DEL SITIO; si buscaba un producto, di claramente que ahora no lo hay.\n");
  }
  parts.push(...(await loadAdminDocsParts(message)));
  return parts;
}

// --- Endpoint principal ------------------------------------------------------

async function resolveOptionalUserId(req) {
  // Solo una sesión viva cuenta (ver resolveSessionUser): nunca el token de reto 2FA ni uno de una sesión cerrada.
  return (await resolveSessionUser(req))?.id ?? null;
}

const postMessageSchema = z.object({
  sessionId: z.string().trim().min(1).max(100),
  message: z.string().trim().min(1, "Escribe una pregunta.").max(1000),
  // Lugar de entrega o recogida que eligió el cliente en el sitio: el asistente solo conoce lo que hay en ese lugar.
  countryId: z.string().trim().max(60).optional(),
  provinceId: z.string().trim().max(60).optional(),
  municipalityId: z.string().trim().max(60).optional(),
  // Cambio de lugar en curso desde el chat (qué pregunta sigue y lo ya elegido); lo manda el sitio de vuelta en cada respuesta.
  zoneFlow: z
    .object({
      step: z.enum(["country", "province", "municipality", "confirm", "clear"]),
      countryId: z.string().trim().max(60).nullish(),
      provinceId: z.string().trim().max(60).nullish(),
      target: z.object({ countryId: z.string().trim().max(60).nullish(), provinceId: z.string().trim().max(60).nullish() }).nullish(),
    })
    .nullish(),
});

// Nombre legible del lugar elegido (para decírselo al asistente y a las cifras).
async function describeChatZone({ countryId, provinceId, municipalityId }) {
  const [municipality, province, country] = await Promise.all([
    municipalityId ? prisma.municipality.findUnique({ where: { id: municipalityId }, select: { name: true } }) : null,
    provinceId ? prisma.province.findUnique({ where: { id: provinceId }, select: { name: true, countryId: true } }) : null,
    countryId ? prisma.country.findUnique({ where: { id: countryId }, select: { name: true } }) : null,
  ]);
  return [municipality?.name, province?.name, country?.name].filter(Boolean).join(", ");
}

// Interruptor "Mostrar el chat" del admin (SiteSettings.showChatWidget). Antes solo lo miraba el sitio (MarketplaceChatGate)
// para no montar la burbuja, y el servidor seguía respondiendo a quien llamara a /assistant/chat directo, gastando el cupo de
// los proveedores de IA. Caché corta, como getMaintenanceState: cada mensaje no vuelve a leer la configuración, y al apagarlo
// deja de responder en pocos segundos. Sin fila de configuración cuenta como encendido (el valor por defecto del sitio).
let chatWidgetCache = null;
async function isMarketplaceChatOn() {
  if (chatWidgetCache && chatWidgetCache.expires > Date.now()) return chatWidgetCache.value;
  const s = await prisma.siteSettings.findFirst({ select: { showChatWidget: true } });
  const value = s?.showChatWidget ?? true;
  chatWidgetCache = { value, expires: Date.now() + 3000 };
  return value;
}

export async function postMarketplaceChatMessage(req, res) {
  if (!(await isMarketplaceChatOn())) throw new AppError("El asistente no está disponible ahora.", 403);
  const { sessionId, message, countryId, provinceId, municipalityId, zoneFlow } = postMessageSchema.parse(req.body);
  const chatZone = provinceId || countryId ? { countryId, provinceId, municipalityId } : null;
  const userId = await resolveOptionalUserId(req);

  const recent = await prisma.marketplaceChatMessage.findMany({ where: { sessionId }, orderBy: { createdAt: "desc" }, take: MEMORY_FETCH_LIMIT });
  const history = isSessionExpired(recent[0]) ? [] : recent.reverse();

  await prisma.marketplaceChatMessage.create({ data: { sessionId, userId, role: "user", content: message } });

  // Bloque 31: si está logueado, se usa SU email de sesión automáticamente
  // (nunca hay que pedírselo) — si además escribió un email/código propio
  // en el mensaje, ese tiene prioridad (ver lookupOrderContext).
  const sessionEmail = await resolveSessionEmail(userId);

  // Una de las preguntas frecuentes del sitio (escrita igual o casi, por ejemplo al tocar una sugerencia): la respuesta
  // oficial sale al instante, sin IA. Va antes que los atajos de abajo porque "¿Cómo pago mi pedido?" no es una consulta de
  // estado de pedido.
  const faq = await findFaqAnswer(message).catch(() => null);
  if (faq) {
    const faqActions = { links: [{ label: "Ver todas las preguntas frecuentes", href: faq.href }] };
    const savedFaq = await prisma.marketplaceChatMessage.create({ data: { sessionId, role: "model", content: faq.text, actions: faqActions, productIds: [] } });
    logChatExchange({ bot: "GENERAL", userId, sessionId, question: message, answer: faq.text });
    return res.status(201).json({ message: { ...savedFaq, actions: faqActions, products: [], vendors: [], showAllStoresButton: false, suggestedFollowUps: [] } });
  }

  // Preguntas de la plataforma (planes, registro, inicio de sesión, cómo comprar o vender, verificación, estado de un
  // pedido): se responden desde la base de datos, con botones y sin llamar a la IA.
  const quick = await routeAssistantIntent(message, { sessionEmail });
  if (quick) {
    const savedQuick = await prisma.marketplaceChatMessage.create({ data: { sessionId, role: "model", content: quick.text, actions: quick.actions, productIds: [] } });
    logChatExchange({ bot: "GENERAL", userId, sessionId, question: message, answer: quick.text });
    return res.status(201).json({ message: { ...savedQuick, actions: quick.actions, products: [], vendors: [], showAllStoresButton: false, suggestedFollowUps: quick.followUps ?? [] } });
  }

  // Cambio del lugar de entrega desde el chat: o una respuesta dentro de uno en curso, o el cliente pide cambiar o ver otro lugar. Se explica el
  // lugar elegido y cómo cambiarlo, y se ofrece hacerlo desde aquí con las preguntas del formulario (el sitio aplica cada elección).
  const zoneChange = (zoneFlow ? await routeZoneFlow(message, chatZone ?? {}, zoneFlow).catch(() => null) : null) ?? (await routeZoneChange(message, chatZone ?? {}).catch(() => null));
  if (zoneChange) {
    const savedZone = await prisma.marketplaceChatMessage.create({ data: { sessionId, role: "model", content: zoneChange.text, actions: zoneChange.actions, productIds: [] } });
    logChatExchange({ bot: "GENERAL", userId, sessionId, question: message, answer: zoneChange.text });
    return res.status(201).json({ message: { ...savedZone, actions: zoneChange.actions, products: [], vendors: [], showAllStoresButton: false, suggestedFollowUps: [] } });
  }

  const tierAnswer = await answerTierQuestion(message, history).catch(() => null);
  if (tierAnswer) {
    const tierIds = tierAnswer.products.map((p) => p.id);
    const savedTier = await prisma.marketplaceChatMessage.create({ data: { sessionId, role: "model", content: tierAnswer.text, productIds: tierIds } });
    logChatExchange({ bot: "GENERAL", userId, sessionId, question: message, answer: tierAnswer.text });
    return res.status(201).json({
      message: { ...savedTier, actions: null, products: tierAnswer.products.map(toCardProduct), vendors: [], showAllStoresButton: false, suggestedFollowUps: ["¿Cómo lo compro?"] },
    });
  }

  const orderContext = await lookupOrderContext(message, sessionEmail);

  // Bloque 33: de acá para abajo es todo lo que puede fallar por un
  // problema técnico real (búsqueda de catálogo, proveedor de IA caído,
  // timeout, etc.) — nunca se le muestra el error real al cliente: se
  // registra en ErrorLog (visible solo en Admin > Errores) y se responde
  // con una señal genérica y estable que el frontend usa para mostrar la
  // tarjeta de "problemas técnicos" + Reintentar. El mensaje del cliente YA
  // quedó guardado arriba, así que "Reintentar" en el frontend es
  // simplemente volver a mandar el mismo texto.
  let rawText, productIds, candidates, vendorMatches, vendorIds, showAllStoresButton, suggestedFollowUps, searchMeta;
  let realZoneNames = [];
  let singleZoneName = null;
  let searchNote = "";
  let unclearQuery = false;
  let productMissing = false;
  try {
    // Bloque 32: filtrado geográfico progresivo — la zona pedida se
    // reconstruye del mensaje actual O, si este mensaje es solo una
    // respuesta breve ("Segundo Frente"), del historial reciente (ver
    // resolveZoneFromContext). Mismo criterio para qué se busca
    // (resolveSearchContext): si el mensaje actual no trae ningún término
    // de producto propio, se reusa el del último mensaje del cliente que sí
    // tenía uno — pero si trae uno nuevo ("mejor un freezer"), ese manda y
    // no arrastra el filtro anterior.
    const { province: requestedProvince, municipality: requestedMunicipality } = await resolveZoneFromContext(message, history);
    const { terms, priceMin, priceMax, broadListing, source } = resolveSearchContext(message, history, requestedProvince, requestedMunicipality);

    // Bloque 270: forma de pago y verificación que pidió el cliente. Las palabras de
    // esos filtros no son nombres de producto, así que se sacan de los términos; y
    // "productos solo por transferencia" lista el catálogo filtrado, no busca esa palabra.
    const verification = verificationFilter(message);
    const payment = paymentFilter(message);
    const searchTerms = (terms ?? []).filter((t) => !FILTER_WORDS.test(t));
    // Estado pedido ("¿hay laptops de uso?"). Si los términos salieron de un mensaje anterior, el estado también se toma de ahí.
    let conditions = detectConditionsInText(message, { includeNew: true }).conditions;
    if (!conditions.length && source && source !== message) conditions = detectConditionsInText(source, { includeNew: true }).conditions;
    const filterListing = !searchTerms.length && (!!payment || conditions.length > 0 || (!!verification && /producto|art[ií]culo/i.test(message)));
    let pool = await searchCandidateProducts(searchTerms, { priceMin, priceMax, broadListing: broadListing || filterListing, payment, verification, zone: chatZone, conditions });
    // Respaldo: las demás palabras ("muéstrame", "pagan") no eran un producto: si no hubo
    // resultados pero sí hay un filtro claro (pago o verificación) y piden productos, se
    // lista el catálogo según ese filtro.
    if (!pool.length && (payment || (verification && /producto|art[ií]culo/i.test(message)))) {
      pool = await searchCandidateProducts([], { priceMin, priceMax, broadListing: true, payment, verification, zone: chatZone, conditions });
    }
    searchMeta = { terms: searchTerms, conditions, priceMax, requestedProvince, requestedMunicipality, verification, payment, poolSize: pool.length, poolStores: [...new Set(pool.map((p) => p.vendor?.slug))].filter(Boolean), poolStoreName: pool[0]?.vendor?.companyName, poolStoreSlug: pool[0]?.vendor?.slug };
    const adjacentIds = requestedProvince ? await getAdjacentProvinceIds(requestedProvince.id) : [];
    // Con un lugar elegido en el sitio no se le pregunta dónde está: todo lo que se lista cubre ese lugar (los productos se
    // agrupan por la sede de la tienda, que puede ser otra aunque la tienda entregue allí).
    const chosenPlace = chatZone ? await describeChatZone(chatZone) : "";
    const chosenZoneNote = `LUGAR ELEGIDO POR EL CLIENTE: ${chosenPlace || "su zona"}. El cliente YA indicó dónde recibe o recoge sus pedidos: NUNCA le preguntes provincia, municipio ni zona. Todos los candidatos y tiendas de arriba cubren ese lugar (la sede de una tienda puede estar en otra provincia y aun así entregar allí): muéstralos directamente, citando sus números.`;
    const buildZone = (products) => (chatZone ? chosenZoneNote : buildZoneContext({ terms, priceMin, priceMax, products, requestedProvince, requestedMunicipality, adjacentIds }));
    let zoneContext = buildZone(pool);
    // Si pidió algo barato, los de menor precio primero (el orden por zona se mantiene encima).
    const wantsCheap = WANTS_CHEAP_RE.test(message) || history.some((h) => h.role === "user" && WANTS_CHEAP_RE.test(h.content));
    if (wantsCheap) pool = [...pool].sort((a, b) => Number(a.price) - Number(b.price));
    candidates = prioritizeByZone(pool, requestedProvince, requestedMunicipality, adjacentIds).slice(0, CANDIDATE_LIMIT);

    // Bloque 34: búsqueda de TIENDAS siempre en paralelo a la de productos
    // — nunca depende de "detectar" si la pregunta es sobre tiendas (más
    // simple y más robusto: el modelo ve datos reales de ambas tablas y
    // decide cuál corresponde, en vez de que un clasificador de intención
    // a mano se equivoque y deje al modelo sin nada real que mostrar).
    vendorMatches = await searchVendors({
      terms,
      provinceId: requestedProvince?.id,
      municipalityId: requestedMunicipality?.id,
      verification: verificationFilter(message),
      zone: chatZone,
    });

    // Bloque 270: "los productos de TecnoHabana": si la búsqueda encontró UNA tienda y piden
    // sus productos (y no hubo productos por nombre), el catálogo de esa tienda es el pool.
    if (!pool.length && vendorMatches.length === 1 && /producto|art[ií]culo|cat[aá]logo|vende|ofrece/i.test(message)) {
      pool = await presentProducts(await prisma.product.findMany({
        where: { vendorId: vendorMatches[0].id, isActive: true, overQuota: false, ...inStockAt(chatZone) },
        include: CANDIDATE_INCLUDE,
        take: ZONE_POOL_LIMIT,
        orderBy: [{ isFeatured: "desc" }, { createdAt: "desc" }],
      }), chatZone ?? {});
      candidates = prioritizeByZone(pool, requestedProvince, requestedMunicipality, adjacentIds).slice(0, CANDIDATE_LIMIT);
      zoneContext = buildZone(pool);
    }
    // Nada con las palabras tal cual (y no era el nombre de una tienda): parecido de escritura y, si no alcanza, lo que quiso
    // decir el cliente según el catálogo real (lib/chatSearchRescue.js).
    if (!pool.length && searchTerms.length && !vendorMatches.length) {
      const rescue = await rescueChatSearch({ terms: searchTerms, text: source ?? message }).catch(() => null);
      if (rescue?.unclear) unclearQuery = true;
      else if (rescue?.missing) {
        searchNote = rescue.note;
        productMissing = true;
      }
      else if (rescue) {
        pool = await searchCandidateProducts(rescue.terms ?? searchTerms, { priceMin, priceMax, payment, verification, zone: chatZone, onlyIds: rescue.ids });
        if (pool.length) {
          searchNote = rescue.note;
          if (rescue.terms) searchMeta.terms = rescue.terms;
          candidates = prioritizeByZone(pool, requestedProvince, requestedMunicipality, adjacentIds).slice(0, CANDIDATE_LIMIT);
          zoneContext = buildZone(pool);
        }
      }
    }
    // Provincias con resultados reales en esta búsqueda: las únicas que pueden salir en las preguntas sugeridas.
    const poolZones = summarizeZones(pool);
    singleZoneName = !chatZone && !requestedProvince && poolZones.length === 1 ? poolZones[0].name : null;
    realZoneNames = [
      ...new Set(
        [
          ...summarizeZones(pool).map((z) => z.name),
          requestedProvince?.name,
          ...(chosenPlace ? chosenPlace.split(", ") : []),
          ...vendorMatches.flatMap((v) => (v.locations ?? []).map((l) => l.province?.name)),
        ].filter(Boolean)
      ),
    ];
    searchMeta.poolSize = pool.length;
    searchMeta.poolStores = [...new Set(pool.map((p) => p.vendor?.slug))].filter(Boolean);
    searchMeta.poolStoreName = pool[0]?.vendor?.companyName;
    searchMeta.poolStoreSlug = pool[0]?.vendor?.slug;

    const systemParts = await buildMarketplaceSystemParts(candidates, orderContext, zoneContext, vendorsText(vendorMatches), message, history, chosenPlace, chatZone);
    // Bloque 281: últimos mensajes tal cual + memoria corta del resto (lib/chatMemory.js).
    const { history: aiHistory, memory } = compactHistory(history);
    if (memory) systemParts.push({ text: memory });
    if (searchNote) systemParts.splice(1, 0, { text: searchNote });
    // El lugar de entrega que eligió el cliente: solo se ofrece lo que hay allí y no se prometen entregas en otros sitios.
    if (chatZone) {
      const place = await describeChatZone(chatZone);
      systemParts.splice(1, 0, { text: `LUGAR DE ENTREGA O RECOGIDA QUE ELIGIÓ EL CLIENTE: ${place || "su zona"}. Todos los productos y tiendas que conoces son de ese lugar. Si pide algo que no aparece en tu lista, di que no hay disponible en su lugar y sugiérele cambiar el lugar o quitar el filtro desde el botón de ubicación del sitio. Nunca ofrezcas productos o tiendas de otros lugares.` });
    }
    // No se entendió qué busca: se le pide que lo repita, sin consultar al modelo ni mostrar productos.
    if (unclearQuery) ({ rawText, productIds, vendorIds, showAllStoresButton, suggestedFollowUps } = { rawText: UNCLEAR_REPLY, productIds: [], vendorIds: [], showAllStoresButton: false, suggestedFollowUps: [] });
    else ({ text: rawText, productIds, vendorIds, showAllStoresButton, suggestedFollowUps } = await chatWithStoreAssistant({ systemParts, history: aiHistory, message, onTextDelta: req.streamText, onReset: req.streamReset }));
  } catch (err) {
    await logError({
      origin: "BOT_GENERAL",
      message: err instanceof Error ? err.message : String(err),
      context: { sessionId, userId, statusCode: err?.statusCode, detail: err?.internal ?? err?.details?.detail },
    });
    return res.status(503).json({ error: "chat_unavailable" });
  }

  let text = tightenReply(rawText
    .replace(/\[ID:[a-z0-9]+\]/gi, "")
    .replace(/\[\d{1,3}\]/g, "")
    .replace(/ {2,}/g, " ")
    .replace(/ +([.,;:])/g, "$1")
    .trim());

  const candidateByIndex = new Map(candidates.map((p, i) => [String(i + 1), p]));
  let citedIds = [...new Set((productIds ?? []).map(String))]
    .map((idx) => candidateByIndex.get(idx))
    .filter(Boolean)
    .map((p) => p.id);
  // Todo lo encontrado está en una sola provincia: preguntarla no aporta nada (el modelo a veces lo hace igual). Se muestran
  // los resultados y dónde están.
  if (singleZoneName && !citedIds.length && candidates.length && /provincia/i.test(text) && text.includes("?")) {
    citedIds = candidates.slice(0, 3).map((p) => p.id);
    text = `Esto es lo que encontré, en ${singleZoneName}:`;
  }
  // Buscaba un producto que no hay (lo confirmó la interpretación): preguntar la provincia no lleva a nada.
  if (productMissing && !candidates.length && /provincia|municipio/i.test(text) && text.includes("?")) {
    text = "No encontré eso en las tiendas del sitio ahora mismo. ¿Quieres buscar otra cosa?";
  }

  // Bloque 270 (pedido explícito — "si son más de tres, solo mostrar tres y un botón
  // de ver todos que abra la página con los filtros que pidió el cliente"): el
  // backend impone el tope (nunca confía en que el modelo lo cumpla) y arma el enlace.
  const MAX_CARDS = 3;
  const validIds = citedIds.slice(0, MAX_CARDS);
  const saved = await prisma.marketplaceChatMessage.create({ data: { sessionId, role: "model", content: text, productIds: validIds } });
  logChatExchange({ bot: "GENERAL", userId, sessionId, question: message, answer: text });
  const candidateById = new Map(candidates.map((p) => [p.id, p]));
  const products = validIds.map((id) => toCardProduct(candidateById.get(id)));

  const actions = {};
  const verifiedLabel = searchMeta?.verification === "VERIFIED" ? " verificadas" : searchMeta?.verification === "UNVERIFIED" ? " no verificadas" : "";

  // Tiendas: tarjetas de las citadas (o, si fue un pedido amplio, las primeras de la
  // búsqueda) hasta 3, y el botón solo si hay más de las que se muestran.
  const vendorByIndex = new Map(vendorMatches.map((v, i) => [String(i + 1), v]));
  const citedVendors = [...new Set((vendorIds ?? []).map(String))].map((idx) => vendorByIndex.get(idx)).filter(Boolean);
  const wantsAllStores = showAllStoresButton === true || citedVendors.length > MAX_CARDS;
  const vendorPool = citedVendors.length ? citedVendors : wantsAllStores ? vendorMatches : [];
  const validVendors = vendorPool.slice(0, MAX_CARDS).map(toVendorCard);
  if (wantsAllStores && vendorMatches.length > validVendors.length) {
    const total = vendorMatches.length;
    actions.stores = {
      label: `Ver todas las tiendas${verifiedLabel} (${total}${total >= VENDOR_SEARCH_LIMIT ? "+" : ""})`,
      href: buildStoresHref({ verification: searchMeta?.verification, province: searchMeta?.requestedProvince, municipality: searchMeta?.requestedMunicipality, message }),
    };
  }

  // Productos: el botón aparece si el modelo citó más de 3, o si fue un listado amplio
  // y hay más resultados que los mostrados. Si todos los resultados son de UNA tienda,
  // el botón lleva a esa tienda.
  const poolSize = searchMeta?.poolSize ?? 0;
  if (validIds.length > 0 && (citedIds.length > MAX_CARDS || (poolSize > validIds.length && (searchMeta?.payment || searchMeta?.verification || citedIds.length >= MAX_CARDS)))) {
    const oneStore = searchMeta?.poolStores?.length === 1;
    if (oneStore && searchMeta.poolStoreSlug) {
      actions.products = { label: `Ver todos los productos de ${searchMeta.poolStoreName} (${poolSize})`, href: `/tienda/${searchMeta.poolStoreSlug}` };
    } else {
      actions.products = {
        label: `Ver todos los productos${verifiedLabel ? " de tiendas verificadas" : ""}${searchMeta?.payment ? ` con ${productPaymentLabel(searchMeta.payment).toLowerCase()}` : ""} (${poolSize})`,
        href: buildProductsHref(searchMeta ?? {}),
      };
    }
  }
  const savedActions = Object.keys(actions).length ? actions : null;
  if (savedActions) await prisma.marketplaceChatMessage.update({ where: { id: saved.id }, data: { actions: savedActions } });

  // Bloque 34: sugerencias de seguimiento — nunca se persisten (de un solo
  // uso para este mensaje puntual). Nunca confiar en que el modelo cumplió
  // el límite/formato pedido: se sanitiza acá antes de que el cliente las
  // vea (máx 3, string no vacío).
  // Nunca una provincia donde no hay tiendas para esto (el modelo llegó a sugerir "La Habana" sin ninguna tienda allí). Si la
  // respuesta pregunta la provincia, las sugerencias son las provincias reales con resultados.
  const allProvinces = await getAllProvinces();
  const realZones = new Set(realZoneNames.map(normalizeForMatch));
  const namesFakeZone = (s) => allProvinces.some((p) => !realZones.has(normalizeForMatch(p.name)) && normalizeForMatch(s).includes(normalizeForMatch(p.name)));
  let followUps = (Array.isArray(suggestedFollowUps) ? suggestedFollowUps : [])
    .filter((s) => typeof s === "string" && s.trim())
    .map((s) => cleanFollowUp(s))
    .filter((s) => s && !namesFakeZone(s))
    .slice(0, 3);
  if (/provincia/i.test(text) && /\?/.test(text) && realZoneNames.length) followUps = realZoneNames.slice(0, 3);

  res.status(201).json({
    message: { ...saved, actions: savedActions, products, vendors: validVendors, showAllStoresButton: !!actions.stores, suggestedFollowUps: followUps },
  });
}

const historyQuerySchema = z.object({ sessionId: z.string().trim().min(1).max(100) });

export async function getMarketplaceChatHistory(req, res) {
  const { sessionId } = historyQuerySchema.parse(req.query);
  const messages = await prisma.marketplaceChatMessage.findMany({ where: { sessionId }, orderBy: { createdAt: "asc" } });

  if (isSessionExpired(messages[messages.length - 1])) return res.json({ messages: [], expired: true });

  const allProductIds = [...new Set(messages.flatMap((m) => m.productIds ?? []))];
  const products = allProductIds.length
    ? await presentProducts(await prisma.product.findMany({
        where: { id: { in: allProductIds } },
        select: { id: true, vendorId: true, soldAtMain: true, name: true, slug: true, price: true, oldPrice: true, currency: true, description: true, images: true, stock: true, unlimitedStock: true, condition: true, vendor: { select: CANDIDATE_VENDOR_SELECT } },
      }))
    : [];
  const productById = new Map(products.map((p) => [p.id, p]));

  const messagesWithProducts = messages.map((m) => ({
    ...m,
    products: (m.productIds ?? []).map((id) => productById.get(id)).filter(Boolean).map(toCardProduct),
  }));

  res.json({ messages: messagesWithProducts });
}


// Preguntas sugeridas al abrir el chat (aprendizaje automático o las base).
export async function getChatSuggestions(_req, res) {
  res.set("Cache-Control", "public, max-age=300");
  res.json(await getAssistantSuggestions());
}

const orderStatusSchema = z.object({
  code: z.string().trim().min(4).max(30),
  name: z.string().trim().min(2).max(80),
});

// Estado de un pedido con el número y el nombre de quien compró. Sin IA: lee la base y responde al instante.
export async function postOrderStatus(req, res) {
  const { code, name } = orderStatusSchema.parse(req.body);
  const sessionEmail = await resolveSessionEmail(await resolveOptionalUserId(req));
  const result = await orderStatusAnswer({ code, name, sessionEmail });
  if (!result.ok) return res.json({ ok: false, text: ORDER_FAIL });
  res.json({ ok: true, text: result.text, links: result.links });
}

const cancelOrderSchema = z.object({
  code: z.string().trim().min(4).max(30),
  name: z.string().trim().min(2).max(80),
  reason: z.string().trim().min(3, "Escribe el motivo de la cancelación.").max(500),
});

// El cliente pide cancelar su pedido desde el chat con su nombre y el número de pedido (no hace falta tener cuenta). Se cancela con el
// mismo motivo que se anota para la tienda y se le avisa a la tienda al momento.
export async function postCancelOrder(req, res) {
  const { code, name, reason } = cancelOrderSchema.parse(req.body);
  const sessionEmail = await resolveSessionEmail(await resolveOptionalUserId(req));
  const order = await findOrderForCustomer({ code, name, sessionEmail });
  if (!order) return res.json({ ok: false, text: ORDER_FAIL });

  // Primero se revisa el estado actual del pedido. Solo se cancela si sigue pendiente (la tienda aún no lo confirma). Si ya está en
  // preparación, en camino o entregado, no se cancela: se aconseja contactar a la tienda y se muestran sus datos.
  if (order.status !== "NEW") {
    const v = order.vendor;
    const stateText = { PREPARING: "en preparación", READY: "en camino", DELIVERED: "entregado", CANCELLED: "cancelado" }[order.status] ?? "en proceso";
    if (order.status === "CANCELLED") return res.json({ ok: false, text: `El pedido **${order.code}** ya estaba cancelado.` });
    const contact = [
      v.whatsapp ? `- WhatsApp: ${v.whatsapp}` : null,
      v.email ? `- Correo: ${v.email}` : null,
      v.companyAddress ? `- Dirección: ${v.companyAddress}` : null,
    ].filter(Boolean);
    const links = [
      v.whatsapp ? { label: `WhatsApp de ${v.companyName}`, href: `https://wa.me/${String(v.whatsapp).replace(/\D/g, "")}?text=${encodeURIComponent(`Hola, quiero cancelar mi pedido ${order.code}.`)}` } : null,
      v.slug ? { label: `Ver ${v.companyName}`, href: `/tienda/${v.slug}` } : null,
    ].filter(Boolean);
    return res.json({
      ok: false,
      contactStore: true,
      text: [
        `Tu pedido **${order.code}** de **${v.companyName}** ya está **${stateText}**, así que no se puede cancelar desde aquí: solo se cancela antes de que la tienda lo confirme.`,
        "",
        `Contacta directamente a **${v.companyName}** y dile tu número de pedido:`,
        ...contact,
      ].join("\n"),
      links,
    });
  }

  try {
    await cancelOrderForCustomer(order, reason, "el asistente");
  } catch (err) {
    if (err instanceof AppError && err.statusCode < 500) {
      const links = order.vendor?.slug ? [{ label: `Ver ${order.vendor.companyName}`, href: `/tienda/${order.vendor.slug}` }] : [];
      return res.json({ ok: false, text: err.message, links });
    }
    throw err;
  }
  res.json({
    ok: true,
    text: `Listo: cancelé el pedido **${order.code}** de ${order.vendor.companyName}. Ya le avisamos a la tienda y quedó anotado tu motivo: "${reason}".`,
  });
}

const supportCaseSchema = z.object({
  kind: z.enum(["ORDER", "WEB"]),
  name: z.string().trim().min(2, "Escribe tu nombre.").max(80),
  phone: z.string().trim().regex(/^\+?[0-9 ()-]{6,20}$/, "Escribe un teléfono válido."),
  email: z.string().trim().toLowerCase().email("Escribe un correo válido.").max(120),
  message: z.string().trim().max(1000).optional(),
  orderCode: z.string().trim().max(30).optional(),
});

// El cliente deja sus datos y, si quiere, un mensaje: se avisa al vendedor del pedido o al admin (ver supportCase.service.js).
export async function postSupportCase(req, res) {
  const data = supportCaseSchema.parse(req.body);
  const { routedTo, vendorName } = await createSupportCase(data);
  const who = routedTo === "vendor" ? `a ${vendorName}` : "al equipo de la plataforma";
  res.status(201).json({ ok: true, text: `Listo, ya le avisamos ${who}. Te van a contactar al ${data.phone} o a ${data.email}.` });
}

// --- Admin: aprendizaje automático del asistente ----------------------------

export async function getLearning(_req, res) {
  res.json(await getLearningOverview());
}

export async function refreshLearning(_req, res) {
  await computeLearningSnapshot();
  res.json(await getLearningOverview());
}

const learningSchema = z
  .object({
    autoLearn: z.boolean().optional(),
    // Lista vacía = volver a las preguntas automáticas.
    customSuggestions: z
      .array(z.string().trim().min(3, "Cada pregunta necesita al menos 3 caracteres.").max(80, "Cada pregunta puede tener hasta 80 caracteres."))
      .max(MAX_CUSTOM_SUGGESTIONS, `Puedes poner hasta ${MAX_CUSTOM_SUGGESTIONS} preguntas.`)
      .optional(),
  })
  .refine((d) => d.autoLearn !== undefined || d.customSuggestions !== undefined, "Nada que guardar.");

export async function updateLearning(req, res) {
  const { autoLearn, customSuggestions } = learningSchema.parse(req.body);
  if (autoLearn !== undefined) await setAutoLearn(autoLearn);
  if (customSuggestions !== undefined) {
    // Sin repetidas (sin distinguir mayúsculas), en el orden que puso el admin.
    const seen = new Set();
    await setCustomSuggestions(customSuggestions.filter((q) => !seen.has(q.toLowerCase()) && seen.add(q.toLowerCase())));
  }
  res.json(await getLearningOverview());
}
