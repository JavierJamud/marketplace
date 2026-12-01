import { Link } from "react-router-dom";
import { MapPin, Flame, Truck } from "lucide-react";
import { api } from "../lib/api.js";
import { imgUrl, thumbUrl } from "../lib/imgUrl.js";
import { isWaitingImage } from "../lib/imageStates.js";
import { formatPrice } from "../lib/format.js";
import { VerifiedBadge } from "./ui/VerifiedBadge.jsx";
import { StarRating } from "./ui/StarRating.jsx";
import { AddToCartControl } from "./AddToCartControl.jsx";
import { Skeleton, SkeletonGroup } from "./ui/Skeleton.jsx";
import { shippingAt } from "../lib/shipping.js";
import { conditionLabel, isNotNew } from "../lib/productCondition.js";

// Mismo umbral que LOW_STOCK_THRESHOLD en VendorProducts.jsx/vendors.controller.js.
const LOW_STOCK_THRESHOLD = 3;

// Bloque 51 (pedido explícito, con boceto de referencia): el marco de la
// imagen usa un borde punteado fino en vez de sólido. Orden del texto:
// nombre → ubicación → descripción (con "...leer más") → precio. Bloque 52
// (follow-up): se pidió que la tarjeta se note más contra el fondo de la
// página — antes la sombra solo aparecía al hover, así que en reposo la
// tarjeta (blanca) se perdía contra el fondo (gris clarito, surface-container)
// sin ningún borde. Ahora lleva una sombra sutil SIEMPRE (se intensifica al
// hover) para que el borde de la tarjeta se note incluso quieta.
// Bloque 98 (pedido explícito): "trackSource" identifica desde qué listado
// se hizo clic (home/catálogo/tienda/resultados de búsqueda) — alimenta
// clickCount/searchClickCount del algoritmo de "Destacados"
// (lib/productRanking.js). "catalog" cubre cualquier listado genérico que
// no le pase nada explícito, para no tener que tocar cada call site.
//
// Bloque 240 (pedido explícito — "todas las tarjetas de los productos de las
// tiendas y de la página principal con el mismo estilo y estructura"): esta
// es la ÚNICA tarjeta vertical de producto (Home, catálogo, tienda,
// relacionados, favoritos). Antes la tienda tenía un markup propio con otro
// radio (26px), otra proporción (12/7), sin descuento/rating/miniaturas. Lo
// que cambia de un lugar a otro entra por props, nunca por copiar el JSX:
//  - vendor: cuando el producto no trae `product.vendor` (getVendorBySlug
//    devuelve los productos anidados DENTRO del vendedor).
//  - hideVendor: dentro de la propia tienda no se repite su nombre ni su
//    ubicación en cada tarjeta.
//  - topRightSlot: esquina superior derecha de la foto (el corazón de
//    favoritos); "Más vendido" se baja a la esquina inferior para no pisarse.
//  - action: reemplaza el control de carrito (los agotados piden el producto
//    con RequestProductButton en vez de agregarlo).
// El menú de restaurante/mesas NO usa esta tarjeta a propósito: es una carta
// horizontal (DigitalMenuProductCard).
export const PRODUCT_GRID_CLASS = "grid grid-cols-2 gap-4 sm:grid-cols-3 sm:gap-5 md:grid-cols-4 lg:grid-cols-5";

// Esqueleto de la tarjeta: mismo contenedor, misma foto 7/4 y mismas filas (tienda, nombre en dos líneas, lugar, precio y
// botón de carrito) que la tarjeta real de abajo, para que al llegar los datos no se mueva nada.
export function ProductCardSkeleton({ hideVendor = false }) {
  return (
    <div aria-hidden="true" className="flex h-full flex-col overflow-hidden rounded-[22px] bg-surface-container-lowest shadow-[0_1px_3px_rgba(27,27,29,0.07),0_1px_2px_rgba(27,27,29,0.05)]">
      <div className="p-[2px] pb-0">
        <div className="aspect-[7/4] w-full">
          <Skeleton height="100%" borderRadius={20} containerClassName="block h-full leading-none" />
        </div>
      </div>
      <div className="flex flex-1 flex-col p-3 pt-2">
        {!hideVendor && <Skeleton width="55%" height={11} className="mb-1" />}
        <Skeleton count={2} height={14} className="mb-0.5" />
        {!hideVendor && <Skeleton width="40%" height={10} className="mb-1" />}
        <div className="mt-auto flex items-center justify-between gap-2 pt-1">
          <Skeleton width={64} height={18} />
          <Skeleton width={36} height={36} borderRadius={10} />
        </div>
      </div>
    </div>
  );
}

// Grilla de esqueletos con las mismas columnas que la grilla real (por defecto PRODUCT_GRID_CLASS).
export function ProductGridSkeleton({ count = 10, className = PRODUCT_GRID_CLASS, itemClassName, hideVendor, label = "Cargando productos" }) {
  return (
    <SkeletonGroup label={label} className={className}>
      {Array.from({ length: count }, (_, i) => (
        <div key={i} className={typeof itemClassName === "function" ? itemClassName(i) : itemClassName}>
          <ProductCardSkeleton hideVendor={hideVendor} />
        </div>
      ))}
    </SkeletonGroup>
  );
}

export function ProductCard({ product, trackSource = "catalog", vendor, hideVendor = false, topRightSlot = null, action }) {
  const v = vendor ?? product.vendor;

  // images[] guarda paths relativos ("/uploads/products/<tienda>/<archivo>")
  // servidos por el backend, no por el frontend — hay que anteponer el origin.
  // Bloque 49: también puede ser un link externo pegado por el vendedor — en
  // ese caso ya es absoluto y no hay que tocarlo.
  // Bloque 51: acá se pide la MINIATURA, no la foto grande — esta tarjeta se
  // ve a ~300px y una grilla de catálogo monta 12+ a la vez. `image` queda
  // como respaldo del onError de abajo, para las fotos viejas (anteriores al
  // Bloque 51) que no tienen miniatura generada.
  const firstImage = product.images?.[0];
  const image = imgUrl(firstImage);
  const thumb = thumbUrl(firstImage);
  // El precio anterior solo cuenta si es mayor que el actual: el servidor no lo exige al guardar, y con uno más bajo salía
  // "--20%" y un tachado más caro que el precio real. Si el redondeo da 0% tampoco se muestra (y así React no pinta un "0").
  const hasOldPrice = product.oldPrice != null && Number(product.oldPrice) > Number(product.price);
  const discountPct = hasOldPrice ? Math.round(100 - (Number(product.price) / Number(product.oldPrice)) * 100) : 0;
  const discount = discountPct > 0 ? discountPct : null;
  // Bloque 56: "disponible siempre" nunca se muestra como agotado/bajo stock.
  const isOutOfStock = !product.unlimitedStock && product.stock === 0;
  const isLowStock = !product.unlimitedStock && !isOutOfStock && product.stock != null && product.stock <= LOW_STOCK_THRESHOLD;
  const points = product.salePoints ?? [];
  const shownPoint = points.find((o) => o.pointId === product.pointId) ?? points[0];
  const placeLabel = shownPoint?.name ?? (!hideVendor ? v?.locations?.[0]?.municipality?.name ?? v?.locations?.[0]?.province?.name ?? null : null);
  const morePlaces = Math.max(0, points.length - 1);
  const productHref = `/producto/${v?.slug}/${product.slug}`;
  // Envío vigente (el de la tienda manda sobre el del producto, ver lib/shipping.js).
  const shipping = shippingAt(product, v, shownPoint);
  // Cualquier cosa que no sea el <Link> de la tarjeta (carrito, corazón,
  // pedir producto) corta el clic antes de que navegue — ver el comentario
  // largo del Bloque 155 más abajo.
  const stopCardClick = {
    onClick: (e) => {
      e.preventDefault();
      e.stopPropagation();
    },
    onMouseDown: (e) => e.stopPropagation(),
  };

  return (
    // Pedido explícito: toda la tarjeta debe abrir el producto al hacer
    // clic en cualquier parte, no solo en la imagen o el título — mismo
    // criterio que StoreCard.jsx (que ya era un único <Link> completo).
    // AddToCartControl es el único control interactivo adentro; su wrapper
    // corta la propagación del clic para que agregar al carrito no navegue.
    <Link
      to={productHref}
      // Desde la sección de un punto de venta, la ficha se abre en ese punto.
      state={product.chosenPointId ? { punto: product.chosenPointId } : undefined}
      onClick={() => api.post(`/products/${product.id}/track-click`, { source: trackSource }).catch(() => {})}
      className="group flex h-full flex-col overflow-hidden rounded-[22px] bg-surface-container-lowest shadow-[0_1px_3px_rgba(27,27,29,0.07),0_1px_2px_rgba(27,27,29,0.05)] transition-shadow hover:shadow-lg"
    >
      <div className="p-[2px] pb-0">
        <div className="relative aspect-[7/4] w-full overflow-hidden rounded-[20px] border border-dashed border-outline-variant bg-surface-container">
          {/* Agotado: el aviso va sobre la foto (misma esquina del descuento,
              que ahí no tiene sentido) y la foto se pasa a grises. */}
          {isOutOfStock ? (
            <span className="absolute left-1.5 top-1.5 z-10 rounded-full bg-error px-2 py-0.5 text-[9.5px] font-bold text-white shadow sm:left-2 sm:top-2 sm:text-[10.5px]">
              Sin stock
            </span>
          ) : isNotNew(product.condition) ? (
            // Un producto que no es nuevo muestra su estado ("De uso", "Como nuevo"...) en el lugar de la etiqueta: es lo primero
            // que tiene que saber quien compra. Color propio (azul oscuro) para no confundirlo con una oferta ni con "Nuevo".
            <span className="absolute left-1.5 top-1.5 z-10 max-w-[45%] truncate rounded-full bg-primary px-1.5 py-0.5 text-[9.5px] font-bold text-white sm:left-2 sm:top-2 sm:px-2 sm:text-[10.5px]">
              {conditionLabel(product.condition)}
            </span>
          ) : (
            (product.badge || discount) && (
              <span
                className={`absolute left-1.5 top-1.5 z-10 max-w-[45%] truncate rounded-full px-1.5 py-0.5 text-[9.5px] font-bold text-white sm:left-2 sm:top-2 sm:px-2 sm:text-[10.5px] ${
                  discount ? "bg-error" : "bg-tertiary-accent"
                }`}
              >
                {product.badge ?? `-${discount}%`}
              </span>
            )
          )}
          {product.isBestSeller && (
            <span
              className={`absolute z-10 flex max-w-[48%] items-center gap-0.5 rounded-full bg-secondary px-1.5 py-0.5 text-[9.5px] font-bold text-white sm:gap-1 sm:px-2 sm:text-[10.5px] ${
                topRightSlot ? "bottom-1.5 left-1.5 sm:bottom-2 sm:left-2" : "right-1.5 top-1.5 sm:right-2 sm:top-2"
              }`}
            >
              <Flame className="h-2.5 w-2.5 flex-shrink-0 sm:h-3 sm:w-3" />
              <span className="truncate">Más vendido</span>
            </span>
          )}
          {topRightSlot && (
            <div className="absolute right-1.5 top-1.5 z-10 sm:right-2 sm:top-2" {...stopCardClick}>
              {topRightSlot}
            </div>
          )}
          {thumb ? (
            <img
              src={thumb}
              alt={product.name}
              loading="lazy"
              className={`h-full w-full object-cover ${isOutOfStock ? "grayscale" : ""}`}
              onError={(e) => {
                // La miniatura no existe (foto vieja): se cae a la grande en
                // vez de dejar el hueco. `onerror = null` evita un bucle si
                // la grande también falla. Si la foto solo espera la conexión
                // (lib/imageStates.js), se queda la carga y no se cambia.
                if (isWaitingImage(e.currentTarget)) return;
                if (e.currentTarget.src !== image) {
                  e.currentTarget.onerror = null;
                  e.currentTarget.src = image;
                }
              }}
            />
          ) : (
            <div className="flex h-full w-full items-center justify-center text-label-sm text-outline">Sin foto</div>
          )}
        </div>
      </div>
      <div className="flex flex-1 flex-col p-3 pt-2">
        {/* Decisión del dueño: la categoría del producto no va en la tarjeta (le quitaba espacio al nombre); se ve al abrir
            el producto. */}
        {!hideVendor && (
          <div className="mb-0.5 flex min-w-0 items-center gap-1.5">
            <span className="truncate text-[11.5px] font-bold text-tertiary-accent">{v?.companyName}</span>
            {v?.isVerified && <VerifiedBadge size="sm" />}
          </div>
        )}
        {/* Bloque 116 (pedido explícito): estrellas + cantidad de reseñas DE
            ESTE PRODUCTO (no de la tienda) — mismo componente/estilo que ya
            usa StoreCard.jsx, encima del título y debajo de la imagen. Solo
            se muestra si ya tiene al menos 1 reseña con estrellas — un
            producto sin reseñas no muestra "0.0 ★ (0)". */}
        {product.reviewCount > 0 && (
          <StarRating value={Number(product.rating)} size="h-3.5 w-3.5" showValue count={product.reviewCount} className="mb-1" />
        )}
        <span className="mb-0.5 line-clamp-2 text-[13.5px] font-bold leading-[18px] text-on-surface">{product.name}</span>
        {/* Con puntos de venta: dónde está este producto (también en la página de la tienda). Sin ellos, el lugar de la tienda. */}
        {placeLabel && (
          <div className="mb-1 flex min-w-0 items-center gap-1 text-[11px] text-outline">
            <MapPin className="h-3 w-3 flex-shrink-0" aria-hidden="true" />
            <span className="truncate">{placeLabel}</span>
            {/* Aparte para que un nombre largo no se coma el aviso de que hay más lugares. */}
            {morePlaces > 0 && <span className="flex-shrink-0">y {morePlaces} más</span>}
          </div>
        )}
        {/* Bloque 248 (auditoría 004, hallazgos 6 y 16): en celular (2 columnas) la
            descripción y el chip de rubro no caben sin hacer la tarjeta de ~330px,
            así que solo se muestran desde sm. Se quitó el "...leer más": la
            tarjeta entera ya es un enlace, no era una acción aparte. El gris pasa
            a on-surface-variant (el anterior daba 4,48:1). */}
        {product.description && (
          <p className="mb-1 max-sm:hidden line-clamp-2 text-[11.5px] leading-4 text-on-surface-variant">{product.description}</p>
        )}
        {isLowStock && (
          <span className="mb-1.5 w-fit rounded-full bg-secondary/10 px-2 py-0.5 text-[10px] font-bold text-secondary">
            {product.stock === 1 ? "¡Última unidad!" : `¡Últimas ${product.stock} unidades!`}
          </span>
        )}
        {/* Envío: gratis en verde azulado; con costo o a coordinar en gris, para que el cliente lo sepa antes de abrir el producto. */}
        <span className={`mb-1 flex items-center gap-1 text-[11px] font-semibold ${shipping.kind === "free" ? "text-tertiary-accent" : "text-on-surface-variant"}`} title={shipping.text}>
          <Truck className="h-3 w-3 flex-shrink-0" aria-hidden="true" />
          <span className="truncate">{shipping.short}</span>
        </span>
        <div className="mt-auto flex flex-wrap items-center justify-between gap-x-2 gap-y-1.5 pt-1">
          {/* Bloque 155 (bug real reportado en vivo, con captura): antes el
              precio anterior iba al lado del precio real dentro del mismo
              div sin flex — ambos <span> son inline, así que quedaban en la
              misma línea en vez de uno debajo del otro. flex-col los apila:
              precio real arriba, precio anterior tachado y más chico debajo
              en su propia línea. */}
          <div className="flex flex-col">
            <span className="whitespace-nowrap text-[14.5px] font-bold text-on-surface">{formatPrice(product.price, product.currency)}</span>
            {hasOldPrice && (
              <span className="text-[11.5px] leading-tight text-outline line-through">{formatPrice(product.oldPrice, product.currency)}</span>
            )}
          </div>
          {/* Bloque 155 (bug real reportado en vivo — hacer clic en el
              número de cantidad del stepper, ya con el producto en el
              carrito, recargaba la página entera en vez de quedarse en la
              tarjeta): ese número es un <span> sin su propio onClick — antes
              acá solo se llamaba stopPropagation(), que corta la
              propagación SINTÉTICA de React (por eso nunca disparaba el
              onClick del <Link> padre) pero nunca cancela la acción nativa
              del navegador para un <a>, que depende solo de que alguien
              llame preventDefault() en algún punto del recorrido real del
              evento. Como el <Link> nunca llegaba a ejecutar su propio
              onClick (la propagación ya se había cortado antes), nadie
              llamaba preventDefault() y el navegador hacía una navegación
              dura de verdad al href — de ahí la recarga completa (y lo
              mismo otra vez al volver atrás, porque fue historial real de
              navegador, no un cambio de ruta de React Router). Los botones
              +/- de adentro ya llamaban preventDefault() ellos mismos y por
              eso nunca fallaban — el número (y cualquier hueco vacío del
              stepper) no tenía ninguno. */}
          {/* Siempre abajo a la derecha, también cuando las tallas o el contador bajan a otra línea. */}
          <div className="ml-auto self-end" {...stopCardClick}>
            {action !== undefined ? action : <AddToCartControl product={vendor ? { ...product, vendorId: vendor.id, vendor } : product} />}
          </div>
        </div>
      </div>
    </Link>
  );
}
