import { useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { PackageSearch, CheckCircle2, ShoppingBag, ShoppingCart, AlertTriangle, Minus, Plus, X } from "lucide-react";
import clsx from "clsx";
import { api } from "../../lib/api.js";
import { formatPrice } from "../../lib/format.js";
import { resolveUnitPrice } from "../../lib/pricing.js";
import { useCart } from "../../context/CartContext.jsx";
import { EmptyState } from "../../components/ui/EmptyState.jsx";
import { Button } from "../../components/ui/Button.jsx";
import { Skeleton, SkeletonGroup } from "../../components/ui/Skeleton.jsx";
import { ConfirmModal } from "../../components/ConfirmModal.jsx";
import { Breadcrumbs } from "../../components/Breadcrumbs.jsx";

function imgUrl(path) {
  if (!path) return null;
  return /^https?:\/\//.test(path) ? path : `${api.defaults.baseURL}${path}`;
}

const keyOf = (item) => `${item.productId}-${item.size ?? ""}`;

function vendorMetaFrom(vendor, point = null) {
  return {
    // Tienda con puntos de venta: de cuál sale lo compartido.
    point,
    vendorId: vendor.id,
    vendorName: vendor.companyName,
    vendorSlug: vendor.slug,
    vendorColor: vendor.color,
    vendorVerified: vendor.isVerified,
    vendorWhatsapp: vendor.whatsapp,
  };
}

// Aviso al centro cuando los productos ya están en el carrito: caen dentro del carrito y aparece "Ver carrito".
function AddedNotice({ items, onClose, onGo }) {
  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-inverse-surface/50 p-4 motion-safe:animate-overlay-in" role="dialog" aria-modal="true" aria-labelledby="added-title">
      <div className="relative w-full max-w-sm rounded-3xl bg-surface-container-lowest px-6 pb-6 pt-8 text-center shadow-2xl motion-safe:animate-modal-pop">
        <button type="button" onClick={onClose} aria-label="Cerrar" className="absolute right-2 top-2 flex h-11 w-11 items-center justify-center rounded-full text-on-surface-variant hover:bg-surface-container">
          <X className="h-5 w-5" aria-hidden="true" />
        </button>
        <div className="relative mx-auto mb-4 h-36 w-36">
          {items.slice(0, 4).map((it, i) => (
            <span
              key={keyOf(it)}
              className="absolute left-1/2 top-0 h-12 w-12 -translate-x-1/2 overflow-hidden rounded-xl border border-surface-container-high bg-surface-container shadow-md motion-safe:animate-drop-in-cart"
              style={{ animationDelay: `${i * 260}ms`, marginLeft: `${(i - (Math.min(items.length, 4) - 1) / 2) * 18}px` }}
            >
              {it.image && <img src={imgUrl(it.image)} alt="" className="h-full w-full object-cover" />}
            </span>
          ))}
          <span className="absolute bottom-0 left-1/2 flex h-20 w-20 -translate-x-1/2 items-center justify-center rounded-full bg-primary-container text-white shadow-lg motion-safe:animate-cart-bump" style={{ animationDelay: "700ms" }}>
            <ShoppingCart className="h-9 w-9" aria-hidden="true" />
          </span>
          <span className="absolute -right-1 bottom-1 flex h-9 w-9 items-center justify-center rounded-full bg-verified text-white shadow motion-safe:animate-check-pop" style={{ animationDelay: "1100ms" }}>
            <CheckCircle2 className="h-6 w-6" aria-hidden="true" />
          </span>
        </div>
        <h2 id="added-title" className="text-title-lg font-bold text-on-surface">¡Productos agregados a tu carrito!</h2>
        <p className="mb-5 mt-1 text-body-md text-on-surface-variant">Ya puedes revisarlos y completar tu pedido.</p>
        <Button className="w-full motion-safe:animate-fade-up" onClick={onGo}>
          <ShoppingCart className="h-4 w-4" aria-hidden="true" /> Ver carrito
        </Button>
        <button type="button" onClick={onClose} className="mt-2 min-h-11 text-[13.5px] font-semibold text-on-surface-variant hover:text-on-surface">
          Seguir viendo
        </button>
      </div>
    </div>
  );
}

// Página que abre alguien que recibió un enlace de "Compartir carrito" (ver ShareCartButton.jsx). Los productos se resuelven
// contra el catálogo REAL en el backend (getSharedCart). Nada se agrega solo al carrito de quien abre el enlace: ve los productos
// compartidos, puede cambiar las unidades o quitar alguno, y los agrega con el botón. Si su carrito es de OTRA tienda, se pide
// confirmación antes de reemplazarlo (un solo vendedor por carrito).
export default function SharedCart() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { vendorId: myVendorId, vendorName: myVendorName, items: myItems, point: myPoint, replaceCart, mergeItems, ownerSettled } = useCart();
  // Por id de enlace: al pasar de un enlace a otro sin salir de la página, el componente sigue montado.
  const [addedId, setAddedId] = useState(null);
  const added = addedId === id;
  const [showNotice, setShowNotice] = useState(false);
  const [needsConfirm, setNeedsConfirm] = useState(false);
  // Cambios de quien mira: unidades por producto y productos quitados de lo que va a agregar.
  const [qty, setQty] = useState({});
  const [removed, setRemoved] = useState({});

  const { data, isLoading, isError } = useQuery({
    queryKey: ["shared-cart", id],
    queryFn: async () => (await api.get(`/shared-carts/${id}`)).data,
    retry: false,
  });

  if (isLoading || (!ownerSettled && !isError)) {
    return (
      <SkeletonGroup label="Cargando el carrito compartido" className="container-app max-w-[640px] py-14">
        <Skeleton width={150} height={13} className="mb-2" />
        <Skeleton width="60%" height={30} className="mb-2" />
        <Skeleton width="85%" height={14} className="mb-8" />
        <div className="flex flex-col gap-3" aria-hidden="true">
          {Array.from({ length: 3 }, (_, i) => (
            <div key={i} className="flex items-center gap-3 rounded-lg border border-surface-container-high bg-surface-container-lowest p-3">
              <Skeleton width={64} height={64} borderRadius={10} />
              <div className="min-w-0 flex-1">
                <Skeleton width="70%" height={14} />
                <Skeleton width="35%" height={13} />
              </div>
            </div>
          ))}
        </div>
      </SkeletonGroup>
    );
  }

  if (isError || !data) {
    return (
      <div className="container-app py-14">
        <EmptyState
          icon={PackageSearch}
          title="Este carrito compartido ya no existe"
          description="El enlace puede haber vencido o la tienda ya no está disponible."
          action={
            <Link to="/catalogo" className="rounded bg-primary-container px-5 py-2.5 text-label-md font-bold text-white hover:brightness-95">
              Ir al catálogo →
            </Link>
          }
        />
      </div>
    );
  }

  const cap = (item) => item.stock ?? 99999;
  const quantityOf = (item) => qty[keyOf(item)] ?? item.quantity;
  const chosen = data.items.filter((i) => !removed[keyOf(i)]).map((i) => ({ ...i, quantity: quantityOf(i) }));
  const total = chosen.reduce((s, i) => s + resolveUnitPrice(i.price, i.priceTiers, i.quantity) * i.quantity, 0);
  const currencies = [...new Set(chosen.map((i) => i.currency))];
  const totalText = currencies.length === 1 ? formatPrice(total, currencies[0]) : null;

  // Un pedido sale de un solo punto: lo compartido desde otro punto no se mezcla, reemplaza (con confirmación).
  const otherPoint = myItems.length > 0 && !!myPoint && !!data.point && myPoint.pointId !== data.point.pointId;
  const differentVendor = myItems.length > 0 && ((myVendorId && myVendorId !== data.vendor.id) || otherPoint);

  function setQuantity(item, next) {
    setQty((q) => ({ ...q, [keyOf(item)]: Math.max(1, Math.min(next, cap(item))) }));
  }

  function commit() {
    if (chosen.length === 0) return;
    if (!myVendorId || differentVendor) replaceCart(vendorMetaFrom(data.vendor, data.point), chosen);
    else mergeItems(chosen, "sum");
    setNeedsConfirm(false);
    setAddedId(id);
    setShowNotice(true);
  }

  function addToCart() {
    if (differentVendor) setNeedsConfirm(true);
    else commit();
  }

  return (
    <div className="container-app max-w-[640px] py-14">
      <Breadcrumbs className="mb-2" items={[{ label: "Carrito compartido" }]} />
      <h1 className="mb-2 font-display text-headline-lg-mobile text-on-surface md:text-headline-lg">{data.vendor.companyName}</h1>
      <p className="mb-8 text-body-md text-on-surface-variant">
        {added ? "Agregaste estos productos a tu carrito." : "Alguien compartió estos productos contigo. Ajusta las unidades y agrégalos a tu carrito."}
      </p>

      {data.droppedCount > 0 && (
        <div className="mb-5 flex items-start gap-2.5 rounded-lg bg-secondary/[0.08] p-3.5 text-[12.5px] text-secondary">
          <AlertTriangle className="mt-0.5 h-4 w-4 flex-shrink-0" />
          {data.droppedCount === 1
            ? "Un producto de este carrito ya no está disponible y no se incluyó."
            : `${data.droppedCount} productos de este carrito ya no están disponibles y no se incluyeron.`}
        </div>
      )}

      {data.items.length === 0 ? (
        <EmptyState icon={PackageSearch} title="Ningún producto de este carrito sigue disponible" description="Puede que se hayan agotado o que la tienda los haya dado de baja." />
      ) : (
        <>
          <div className="flex flex-col gap-3">
            {data.items.map((item) => {
              const gone = !!removed[keyOf(item)];
              const quantity = quantityOf(item);
              return (
                <div
                  key={keyOf(item)}
                  className={clsx("flex items-center gap-3.5 rounded-lg border border-surface-container-high bg-surface-container-lowest p-3.5 transition-opacity", gone && "opacity-45")}
                >
                  <div className="h-16 w-16 flex-shrink-0 overflow-hidden rounded-md bg-surface-container">
                    {item.image && <img src={imgUrl(item.image)} alt="" className="h-full w-full object-cover" />}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5 text-body-sm font-semibold text-on-surface">
                      <span className="break-words">{item.name}</span>
                      {item.size && (
                        <span className="flex-shrink-0 rounded-full bg-surface-container px-1.5 py-0.5 text-[10px] font-bold text-on-surface-variant">Talla {item.size}</span>
                      )}
                    </div>
                    <div className="text-[12.5px] text-outline">{formatPrice(resolveUnitPrice(item.price, item.priceTiers, quantity), item.currency)} c/u</div>
                    {gone ? (
                      <button type="button" onClick={() => setRemoved((r) => ({ ...r, [keyOf(item)]: false }))} className="mt-1 min-h-11 text-[13px] font-bold text-tertiary-accent">
                        Volver a incluirlo
                      </button>
                    ) : (
                      <div className="mt-1.5 flex items-center justify-between gap-2">
                        <div className="inline-flex items-center rounded-full bg-surface-container">
                          <button
                            type="button"
                            onClick={() => setQuantity(item, quantity - 1)}
                            disabled={quantity <= 1 || added}
                            aria-label={`Menos unidades de ${item.name}`}
                            className="flex h-11 w-11 items-center justify-center rounded-full hover:bg-surface-container-high disabled:opacity-40"
                          >
                            <Minus className="h-4 w-4" aria-hidden="true" />
                          </button>
                          <span className="min-w-8 text-center text-[14px] font-bold tabular-nums text-on-surface" aria-live="polite">{quantity}</span>
                          <button
                            type="button"
                            onClick={() => setQuantity(item, quantity + 1)}
                            disabled={quantity >= cap(item) || added}
                            aria-label={`Más unidades de ${item.name}`}
                            className="flex h-11 w-11 items-center justify-center rounded-full hover:bg-surface-container-high disabled:opacity-40"
                          >
                            <Plus className="h-4 w-4" aria-hidden="true" />
                          </button>
                        </div>
                        <span className="text-[14px] font-bold text-on-surface">{formatPrice(resolveUnitPrice(item.price, item.priceTiers, quantity) * quantity, item.currency)}</span>
                      </div>
                    )}
                    {!gone && item.stock != null && quantity >= item.stock && <p className="mt-0.5 text-[11.5px] text-outline">Es todo lo que hay disponible.</p>}
                  </div>
                  {!gone && !added && (
                    <button
                      type="button"
                      onClick={() => setRemoved((r) => ({ ...r, [keyOf(item)]: true }))}
                      aria-label={`Quitar ${item.name}`}
                      className="flex h-11 w-11 flex-shrink-0 items-center justify-center self-start rounded-full text-on-surface-variant hover:bg-surface-container"
                    >
                      <X className="h-4 w-4" aria-hidden="true" />
                    </button>
                  )}
                </div>
              );
            })}
          </div>

          {totalText && chosen.length > 0 && (
            <div className="mt-4 flex items-center justify-between px-1 text-body-md">
              <span className="text-on-surface-variant">Total de lo que vas a agregar</span>
              <span className="text-title-md font-bold text-on-surface">{totalText}</span>
            </div>
          )}

          {added ? (
            <Link to="/carrito" className="mt-6 flex h-12 items-center justify-center gap-2 rounded bg-primary-container text-label-md font-bold text-white hover:brightness-95">
              <ShoppingCart className="h-4 w-4" aria-hidden="true" /> Ver carrito
            </Link>
          ) : (
            <Button className="mt-6 w-full" disabled={chosen.length === 0} onClick={addToCart}>
              <ShoppingBag className="h-4 w-4" aria-hidden="true" /> {chosen.length === 0 ? "Elige al menos un producto" : "Agregar a mi carrito"}
            </Button>
          )}
        </>
      )}

      {showNotice && <AddedNotice items={chosen} onClose={() => setShowNotice(false)} onGo={() => navigate("/carrito")} />}

      <ConfirmModal
        open={needsConfirm}
        title="¿Reemplazar tu carrito?"
        message={
          myVendorId === data.vendor.id
            ? `Tu carrito sale de ${myPoint?.name} y este de ${data.point?.name}. Un pedido sale de un solo punto: para agregar estos productos hay que reemplazar tu carrito.`
            : `Tu carrito actual tiene productos de ${myVendorName}. Para agregar los de ${data.vendor.companyName} hay que reemplazarlo, porque un carrito solo puede tener productos de una tienda a la vez.`
        }
        confirmLabel="Sí, reemplazar"
        confirmDisabled={false}
        onConfirm={commit}
        onCancel={() => setNeedsConfirm(false)}
      />
    </div>
  );
}
