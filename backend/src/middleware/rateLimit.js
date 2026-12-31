import rateLimit from "express-rate-limit";

// Límites generosos: pensados para que el entorno de prueba local no se caiga
// con scripts o refrescos rápidos, NO son límites de producción (eso se
// ajusta recién cuando haya plan real de deploy al VPS).
export const loginRateLimit = rateLimit({
  windowMs: 5 * 60 * 1000,
  limit: 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "Demasiados intentos de inicio de sesión. Prueba de nuevo en unos minutos." },
});

// Auditoría de seguridad: /auth/register era el único endpoint de auth sin
// límite — sin esto, un script podía scriptear altas masivas de cuentas
// (spam de la tabla User, abuso del correo de bienvenida, etc.). Mismo
// criterio que loginRateLimit: generoso para no entorpecer pruebas manuales.
export const registerRateLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "Demasiados registros desde este origen. Prueba de nuevo en unos minutos." },
});

// Comprobación de cada paso del registro (correo, teléfono, datos de la tienda) antes de dejar continuar. Holgado porque en
// Cuba muchas personas salen por la misma dirección, y no crea nada ni manda correos.
export const registrationCheckRateLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 90,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "Hay muchos registros a la vez desde tu conexión. Espera unos minutos y toca Continuar otra vez." },
});

// Revisión del nombre de usuario mientras se escribe (con espera de 400 ms entre teclas): 60 por minuto alcanza para escribir
// con calma y no deja usarla para recorrer todos los nombres.
export const usernameCheckRateLimit = rateLimit({
  windowMs: 60 * 1000,
  limit: 60,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "Demasiadas consultas. Espera un momento." },
});

// Consulta del stock real de los productos del carrito (POST /products/stock). El carrito la repite al abrirse, al volver a
// la pestaña y cada 30 s mientras está a la vista: 120 por minuto da margen a varias pestañas sin dejar que un script la use
// para recorrer el catálogo.
export const cartStockRateLimit = rateLimit({
  windowMs: 60 * 1000,
  limit: 120,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "Demasiadas consultas de stock. Prueba de nuevo en un momento." },
});

// Registro de los productos del carrito y consulta de sus ofertas (POST /cart/presence, GET /cart/offers). Cupo aparte del de
// existencias para no quitarle margen, y holgado porque en Cuba muchas personas comparten la misma dirección.
export const cartInterestRateLimit = rateLimit({
  windowMs: 60 * 1000,
  limit: 240,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "Demasiadas consultas del carrito. Prueba de nuevo en un momento." },
});

// Rastreo público de pedidos (correo + número): alcanza para equivocarse varias veces, no para probar números a ciegas.
export const trackOrderRateLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "Hiciste muchas búsquedas seguidas. Espera unos minutos y vuelve a intentarlo." },
});

export const ordersRateLimit = rateLimit({
  windowMs: 5 * 60 * 1000,
  limit: 60,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "Demasiados pedidos en poco tiempo. Prueba de nuevo en unos minutos." },
});

// Cotizar el envío de un carrito es público y recorre todas sus líneas: un tope por IP para que no se use como bomba de
// consultas. 60 por minuto sobra para una persona que cambia cantidades o dirección en el checkout.
export const shippingQuoteRateLimit = rateLimit({
  windowMs: 60 * 1000,
  limit: 60,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "Demasiadas consultas de envío en poco tiempo. Prueba de nuevo en un minuto." },
});

// Compartir un carrito crea una fila pública sin login: sin tope se podía llenar la tabla desde un script. Mensaje propio
// porque el de ordersRateLimit habla de pedidos.
export const sharedCartRateLimit = rateLimit({
  windowMs: 10 * 60 * 1000,
  limit: 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "Compartiste demasiados carritos en poco tiempo. Prueba de nuevo en unos minutos." },
});

// Cubre forgot-password / verify-reset-code / reset-password — generoso para
// no entorpecer pruebas manuales (varios intentos de código típico), pero
// evita que un script fuerce bruto los 6 dígitos del código.
export const passwordResetRateLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 40,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "Demasiados intentos. Prueba de nuevo en unos minutos." },
});

// Bloque 21: el chat pega contra la API de Gemini (paga, key del admin) en
// un endpoint sin login — sin este límite, cualquiera podría hacer un
// script que la vacíe de crédito. Generoso para probar una charla real, no
// para un bucle automático.
export const chatRateLimit = rateLimit({
  windowMs: 5 * 60 * 1000,
  limit: 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "Demasiados mensajes seguidos. Espera un minuto y prueba de nuevo." },
});

// Bloque 48: /contacto es público sin login y manda un correo real por
// cada envío (cuota de Resend + bandeja del admin) — evita que un script
// la sature, sin entorpecer a alguien escribiendo el formulario a mano.
export const contactRateLimit = rateLimit({
  windowMs: 10 * 60 * 1000,
  limit: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "Demasiados mensajes seguidos. Prueba de nuevo en unos minutos." },
});

// Feature B (pedido explícito): reportar fraude sube un archivo real y crea
// una fila que el admin tiene que revisar — mismo criterio que
// contactRateLimit (generoso para uso real, evita que un script sature la
// cola de reportes).
export const reportRateLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "Demasiados reportes seguidos. Prueba de nuevo en unos minutos." },
});

// Bloque 246: cada mensaje al asistente de negocio consume varias consultas a
// la IA (una por herramienta más la respuesta) con la clave del admin: un tope
// por IP evita que un script la vacíe, y es generoso para una charla real.
export const assistantRateLimit = rateLimit({
  windowMs: 5 * 60 * 1000,
  limit: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "Demasiadas preguntas seguidas al asistente. Espera unos minutos y prueba de nuevo." },
});

// Consulta del estado de un pedido con número y nombre: pocos intentos para que nadie pueda adivinar números de pedido.
export const orderStatusRateLimit = rateLimit({
  windowMs: 10 * 60 * 1000,
  limit: 8,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "Demasiadas consultas de pedidos. Espera unos minutos y prueba de nuevo." },
});

// Problemas que el cliente le cuenta al asistente: pocos por hora, cada uno avisa por correo a una persona real.
export const supportCaseRateLimit = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: 5,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "Ya enviaste varios reportes. Espera un rato antes de enviar otro." },
});

// Bloque 305: reportes manuales de errores. Generoso para uso real, evita que un script llene la bandeja del admin.
export const errorReportRateLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 8,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "Ya enviaste varios reportes. Prueba de nuevo en unos minutos." },
});

// Pantallas públicas de la caja (cliente en el mostrador y tablero de pedidos): consultan cada 1,5 s, así que el tope es por
// minuto y amplio; solo corta a quien pregunta mucho más rápido que una pantalla real.
// Aviso de "la app instalada se abrió": uno por apertura; el tope solo frena abusos.
export const appInstallRateLimit = rateLimit({
  windowMs: 10 * 60 * 1000,
  limit: 40,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "Demasiadas solicitudes." },
});

// Códigos de confirmación por WhatsApp: el tope fino (por cuenta y por número) está en whatsapp.controller.js; este
// frena a la cuenta que insiste. Va por cuenta y no por IP: en Cuba mucha gente sale por la misma IP del operador.
export const whatsappVerifyRateLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 20,
  keyGenerator: (req) => `wa:${req.user.id}`,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "Demasiados intentos. Prueba de nuevo en unos minutos." },
});

export const posDisplayRateLimit = rateLimit({
  windowMs: 60 * 1000,
  limit: 120,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "Demasiadas consultas. La pantalla se actualizará en un momento." },
});
