import { Link } from "react-router-dom";
import { Lock } from "lucide-react";
import { TourExamples } from "./TourExamples.jsx";

// Recorrido del panel para una tienda que todavía no tiene el pago confirmado (AWAITING_PAYMENT, IN_REVIEW o NEEDS_FIXES). Cada sección se
// ve con lo que hace y, en las principales, datos de ejemplo (TourExamples): sin botones que cambien algo. El servidor también cierra toda escritura en ese
// estado (middleware/requireVendorAccess.js), esto es solo la parte que se ve.
const TOUR = {
  "/vendedor": {
    title: "Conoce tu panel",
    summary: "Este es el resumen de tu tienda: lo que vendes, los pedidos nuevos, las visitas y los consejos del día.",
    points: ["Ventas y pedidos del día, la semana y el mes", "Tus productos más vistos y más vendidos", "Avisos de lo que necesita tu atención"],
  },
  "/vendedor/completar": {
    summary: "Una lista guiada con los datos obligatorios para que tu tienda salga al público y reciba la insignia de verificada.",
    points: ["Descripción, logo y ubicación de la tienda", "Teléfono y WhatsApp confirmados", "Verificación de tu identidad"],
  },
  "/vendedor/productos": {
    summary: "Aquí publicas lo que vendes. Cada producto lleva fotos, precio, existencias y su descripción.",
    points: ["Precios en CUP o USD y control de existencias", "Categorías, fotos y ficha técnica en PDF", "Ofertas de precio y productos ocultos o agotados"],
  },
  "/vendedor/ofertas-tienda": {
    summary: "Ofertas dentro de tu tienda y códigos de descuento para que tus clientes vuelvan a comprarte.",
    points: ["Ofertas de producto y de tienda", "Códigos de descuento con fecha y límite de uso", "Disponibles según el plan que elijas"],
  },
  "/vendedor/pedidos": {
    summary: "Los pedidos de tus clientes llegan aquí con aviso y sonido. Tú los confirmas y sigues cada paso hasta la entrega.",
    points: ["Confirmar, enviar y marcar entregado", "Crear pedidos a mano para ventas por WhatsApp", "Factura y comprobante de cada pedido"],
  },
  "/vendedor/facturas": {
    summary: "Facturas de tus ventas, con tus datos, los del cliente y la firma de quien recibe.",
    points: ["Se crean desde un pedido enviado o entregado", "Firma del cliente, incluso a distancia", "Descarga e impresión"],
  },
  "/vendedor/caja": {
    summary: "Vende en el mostrador escaneando el código de barras y cobrando con el cálculo del vuelto.",
    points: ["Escáner de código de barras", "Pantalla de venta para el cliente", "Resumen del dinero del día"],
  },
  "/vendedor/clientes": {
    summary: "Quiénes te compran, cuánto y cuándo. Tu lista de clientes se arma sola con cada pedido.",
    points: ["Historial de compras de cada cliente", "Notas privadas sobre cada uno", "Clientes que vuelven a comprar"],
  },
  "/vendedor/puntos": {
    summary: "Un programa de puntos para premiar a tus clientes fieles.",
    points: ["Tú decides cuántos puntos gana cada compra", "Los clientes canjean puntos por descuento", "Se enciende cuando tu plan lo incluye"],
  },
  "/vendedor/mesas": {
    summary: "Para restaurantes: cada mesa tiene su QR, el cliente ve tu menú y pide desde la mesa.",
    points: ["Un QR por cada mesa", "Pedidos al panel al momento", "Aviso al mesero y recordatorios"],
  },
  "/vendedor/resenas": {
    summary: "Lo que opinan tus clientes de tus productos. Puedes responder cada reseña.",
    points: ["Calificación promedio de tu tienda", "Respuestas públicas a cada reseña", "Reseñas solo de compras reales"],
  },
  "/vendedor/reportes": {
    summary: "Reportes de clientes sobre un pedido o una tienda, y lo que necesitas responder.",
    points: ["Pides y envías evidencia", "El equipo revisa cada caso", "Quedan registrados"],
  },
  "/vendedor/configuracion": {
    summary: "Los ajustes de tu tienda: horarios, envíos, formas de pago, redes y avisos por WhatsApp.",
    points: ["Horarios y días de atención", "Envío por producto o de toda la tienda", "Redes sociales y avisos por WhatsApp"],
  },
  "/vendedor/usuarios": {
    summary: "Da a cada persona de tu equipo su propia cuenta, con acceso solo a las secciones que elijas.",
    points: ["Lectura o modificación por sección", "Registro de lo que hace cada persona", "Disponible según el plan"],
  },
  "/vendedor/agentes": {
    summary: "Abre tu tienda a agentes de ventas: ellos comparten tus productos y tú les pagas una comisión que tú fijas.",
    points: ["Apruebas a cada agente y decides su porcentaje", "Ves sus pedidos y lo que ganan", "Pagos por tienda, solo los sábados"],
  },
  "/vendedor/perfil": {
    summary: "Tus datos de acceso y los de tu tienda: nombre, logo, contacto y contraseña.",
    points: ["Datos del negocio y del dueño", "Logo y portada", "Cambio de contraseña"],
  },
};

const slug = (path) => (path === "/vendedor" ? path : String(path ?? "").replace(/\/$/, ""));

export function hasTour(path) {
  return !!TOUR[slug(path)];
}

function PayNotice({ inReview, onOpenSetup }) {
  const cls = "flex min-h-11 flex-shrink-0 items-center justify-center rounded-xl bg-primary px-4 text-[13px] font-bold text-white hover:bg-primary/90";
  return (
    <div role="status" className="mt-5 flex flex-col gap-3 rounded-2xl border border-tertiary-accent/30 bg-tertiary-accent/[0.06] p-4 sm:flex-row sm:items-center">
      <Lock className="h-5 w-5 flex-shrink-0 text-tertiary-accent" aria-hidden="true" />
      <p className="min-w-0 flex-1 text-[13px] text-on-surface">
        <strong>Esta sección se abre cuando el equipo apruebe tu cuenta.</strong> {inReview ? "Ya tenemos tu pago y tus datos, y los estamos revisando." : "Hasta entonces el panel es solo un recorrido: no se puede cambiar nada."}
      </p>
      {onOpenSetup ? (
        <button type="button" onClick={onOpenSetup} className={cls}>
          Terminar mi configuración
        </button>
      ) : (
        <Link to={inReview ? "/vendedor/pago-manual" : "/vendedor/activar"} className={cls}>
          {inReview ? "Ver mi pago" : "Elegir plan y pagar"}
        </Link>
      )}
    </div>
  );
}

// `item`: el enlace del menú de la sección (título e ícono). `nav`: todos los enlaces, para el resumen de la portada.
export default function PanelTour({ path, item, nav = [], inReview = false, onOpenSetup = null }) {
  const key = slug(path);
  const info = TOUR[key] ?? TOUR["/vendedor"];
  const Icon = item?.icon;
  const overview = key === "/vendedor";
  return (
    <div className="max-w-[760px]">
      <div className="flex items-center gap-3">
        {Icon && <Icon className="h-6 w-6 flex-shrink-0 text-tertiary-accent" aria-hidden="true" />}
        <h1 className="font-display text-[22px] font-extrabold leading-tight tracking-tight text-on-surface sm:text-[26px]">{overview ? info.title : item?.label ?? "Sección"}</h1>
      </div>
      <p className="mt-2 text-[14px] text-on-surface-variant">{info.summary}</p>
      <ul className="mt-4 flex flex-col gap-2">
        {info.points.map((p) => (
          <li key={p} className="flex items-start gap-2 text-[13.5px] text-on-surface">
            <span className="mt-2 h-1.5 w-1.5 flex-shrink-0 rounded-full bg-tertiary-accent" aria-hidden="true" /> {p}
          </li>
        ))}
      </ul>
      <TourExamples path={key} />
      {!overview && <PayNotice inReview={inReview} onOpenSetup={onOpenSetup} />}
      {overview && (
        <section className="mt-6">
          <h2 className="text-[14px] font-bold text-on-surface">Las secciones de tu panel</h2>
          <ul className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2">
            {nav
              .filter((n) => n.to !== "/vendedor" && TOUR[slug(n.to)])
              .map((n) => (
                <li key={n.to}>
                  <Link to={n.to} className="flex min-h-11 items-start gap-3 rounded-xl border border-surface-container-high bg-surface-container-lowest p-3 hover:border-tertiary-accent/50">
                    <n.icon className="mt-0.5 h-[18px] w-[18px] flex-shrink-0 text-tertiary-accent" aria-hidden="true" />
                    <span className="min-w-0">
                      <span className="block text-[13.5px] font-bold text-on-surface">{n.label}</span>
                      <span className="line-clamp-2 block text-[12px] leading-[17px] text-on-surface-variant">{TOUR[slug(n.to)].summary}</span>
                    </span>
                  </Link>
                </li>
              ))}
          </ul>
        </section>
      )}
    </div>
  );
}
