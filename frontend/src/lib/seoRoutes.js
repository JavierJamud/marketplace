// Título, descripción y palabras clave de las pantallas públicas fijas, escritos para lo que la gente busca en Google
// (tiendas, productos, comida a domicilio y pago contra entrega en Cuba). Las pantallas de tienda y de producto arman los
// suyos con sus datos reales (ver Store.jsx y Product.jsx).
// Copia exacta en backend/src/lib/seoRoutes.js (páginas para los rastreadores): si cambias una, cambia la otra.

export const NOINDEX_PREFIXES = ["/carrito", "/carrito-compartido", "/checkout", "/cuenta", "/vendedor", "/admin", "/socio", "/mesa", "/vender", "/firmar", "/resena", "/caja", "/correos", "/agente", "/agentes"];

export function isNoindexPath(path) {
  return NOINDEX_PREFIXES.some((p) => path === p || path.startsWith(`${p}/`));
}

// Rutas con datos propios: la pantalla pone su SEO, no esta tabla.
export function isDynamicSeoPath(path) {
  return path.startsWith("/tienda/") || path.startsWith("/producto/");
}

export function staticSeoFor(path, siteName) {
  const n = siteName || "Baznova";
  const common = ["tienda en línea Cuba", "comprar en Cuba", "marketplace Cuba", "tiendas locales", "pago contra entrega", "pedido por WhatsApp"];
  const table = {
    "/": {
      title: `${n} | Marketplace para comprar y vender en Cuba`,
      description: `Compra en tiendas y restaurantes de toda Cuba y pide por WhatsApp o en la web. ¿Tienes un negocio? Abre tu tienda en ${n} sin comisión por venta.`,
      keywords: [...common, "comida a domicilio Cuba", "restaurantes La Habana", "tiendas verificadas", "comprar productos en Cuba", "vender en Cuba"],
    },
    "/tiendas": {
      title: `Tiendas y restaurantes en Cuba | ${n}`,
      description: `Directorio de tiendas locales y restaurantes de Cuba por provincia y tipo de negocio. Encuentra tiendas verificadas cerca de ti y haz tu pedido en ${n}.`,
      keywords: [...common, "directorio de tiendas Cuba", "tiendas por provincia", "restaurantes en Cuba", "negocios locales Cuba"],
    },
    "/mapa": {
      title: `Mapa de negocios en Cuba | ${n}`,
      description: `Encuentra tiendas y restaurantes de Cuba cerca de ti en el mapa de ${n}. Filtra por tipo de negocio y abre su tienda para pedir.`,
      keywords: [...common, "mapa de negocios Cuba", "negocios cerca de mí", "tiendas cerca de mí", "restaurantes cerca de mí"],
    },
    "/catalogo": {
      title: `Catálogo de productos en Cuba | ${n}`,
      description: `Explora productos de tiendas locales de Cuba: alimentos, ropa, tecnología, hogar, belleza y más. Compara precios y pide directo a la tienda en ${n}.`,
      keywords: [...common, "catálogo de productos Cuba", "comprar ropa Cuba", "comprar tecnología Cuba", "alimentos Cuba", "precios en Cuba"],
    },
    "/ventas-rapidas": {
      title: `Ventas rápidas entre personas en Cuba | ${n}`,
      description: `Anuncios de ventas rápidas de particulares en Cuba: artículos usados y ofertas de última hora. Publica o encuentra lo que buscas en ${n}.`,
      keywords: ["ventas rápidas Cuba", "artículos usados Cuba", "compraventa Cuba", "anuncios clasificados Cuba"],
    },
    // Mismo texto que el respaldo plansSeo() de Plans.jsx.
    "/planes": {
      title: `Planes y precios para tu tienda | ${n}`,
      description: `Compara los planes para vender en ${n}: precio por mes en CUP o en USD, descuento al pagar varios meses juntos y lo que incluye cada uno. Sin comisiones por venta.`,
      keywords: ["planes para tiendas", "precios", "vender en Cuba", "tienda en línea Cuba", "abrir una tienda en línea"],
    },
    "/faq": {
      title: `Preguntas frecuentes | ${n}`,
      description: `Respuestas a las dudas más comunes sobre cómo comprar, pagar, recibir pedidos y vender en ${n}, el marketplace de tiendas locales de Cuba.`,
      keywords: ["preguntas frecuentes", "cómo comprar en Cuba", "cómo vender en Cuba", "pago contra entrega", "ayuda marketplace"],
    },
    "/ayuda": {
      title: `Centro de ayuda | ${n}`,
      description: `Guías para comprar, vender, pagar y gestionar tu cuenta en ${n}: pedidos, entregas, tienda verificada, menú QR para restaurantes y más.`,
      keywords: ["centro de ayuda", "ayuda para comprar", "cómo abrir una tienda en línea", "menú QR restaurante", "tienda verificada"],
    },
    "/contacto": {
      title: `Contacto | ${n}`,
      description: `Escríbenos por WhatsApp, correo o desde el formulario. Atendemos dudas sobre pedidos, cuentas de tienda, verificación y alianzas de ${n}.`,
      keywords: ["contacto", "soporte", "atención al cliente", "WhatsApp"],
    },
    "/terminos": {
      title: `Términos y condiciones | ${n}`,
      description: `Términos y condiciones de uso de ${n}, marca de Zeudin Group: reglas para compradores y vendedores, uso de inteligencia artificial, derechos de autor y resolución de disputas.`,
      keywords: ["términos y condiciones", "condiciones de uso"],
    },
    "/privacidad": {
      title: `Política de privacidad | ${n}`,
      description: `Cómo ${n} recopila, usa y protege tus datos personales: cookies, inteligencia artificial, verificación de tiendas, tus derechos y declaración de datos para tiendas de aplicaciones.`,
      keywords: ["política de privacidad", "protección de datos", "privacidad"],
    },
    "/reembolsos": {
      title: `Política de reembolso | ${n}`,
      description: `Cuándo y cómo se devuelve lo que una tienda pagó por su plan en ${n}: pagos sin empezar, primeras 48 horas y meses prepagados. Las compras las reembolsa cada tienda.`,
      keywords: ["política de reembolso", "reembolso de planes", "devolución"],
    },
    "/api-socios": {
      title: `API para socios y sitios web | ${n}`,
      description: `Conecta tu sitio o aplicación con el catálogo de ${n}: API REST con clave personal para mostrar productos y recibir pedidos de tiendas locales de Cuba.`,
      keywords: ["API marketplace", "API de productos", "integración de tienda", "API REST", "socios"],
    },
    "/agentes-de-ventas": {
      title: `Agentes de ventas: vende para varias tiendas | ${n}`,
      description: `Crea tu cuenta de agente de ventas en ${n}, pide trabajar con las tiendas que quieras y cobra tu comisión en USD o CUP. Retiros los sábados.`,
      keywords: ["agente de ventas Cuba", "ganar comisiones", "vender por comisión", "trabajo desde casa Cuba", "programa de agentes"],
    },
    "/socios/solicitar": {
      title: `Solicitar acceso como socio | ${n}`,
      description: `Solicita tu clave de la API de ${n} para conectar tu sitio web con el catálogo y los pedidos de tiendas locales de Cuba.`,
      keywords: ["solicitar API", "programa de socios", "integración marketplace"],
    },
  };
  const item = table[path];
  return item ? { ...item, path } : null;
}
