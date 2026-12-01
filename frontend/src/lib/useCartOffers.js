import { useQuery, useMutation } from "@tanstack/react-query";
import { api } from "./api.js";
import toast from "./toast.jsx";
import { useCart } from "../context/CartContext.jsx";
import { validateDiscount } from "./discounts.js";
import { formatPrice } from "./format.js";

// Ofertas vigentes de los productos que están en el carrito (la tienda las lanza desde su panel).
export function useCartOffers() {
  const { items, vendorId, point, discount, setDiscount } = useCart();
  const ids = [...new Set(items.map((i) => i.productId))].sort().join(",");
  const { data } = useQuery({
    queryKey: ["cart-offers", ids],
    queryFn: async () => (await api.get("/cart/offers", { params: { ids } })).data.offers,
    enabled: !!ids,
    staleTime: 60 * 1000,
    refetchInterval: 5 * 60 * 1000,
    placeholderData: (prev) => prev,
  });
  // Solo las que de verdad descuentan algo de este carrito (mismo producto y moneda) y no están ya puestas.
  const offers = ids ? (data ?? []).filter((o) => o.vendorId === vendorId && o.code !== discount?.code && items.some((i) => i.productId === o.productId && (i.currency ?? "CUP") === o.currency)) : [];

  const apply = useMutation({
    mutationFn: (offer) => validateDiscount({ vendorId, code: offer.code, items, pointId: point?.pointId }),
    onSuccess: (applied) => {
      setDiscount(applied);
      toast.success(`Oferta aplicada: ahorras ${formatPrice(applied.amount, applied.currency)}.`);
    },
    onError: (err) => toast.error(err.response?.data?.error ?? "No se pudo aplicar la oferta."),
  });

  return { offers, apply, hasDiscount: !!discount };
}

export const offerDiscountText = (o) => (o.type === "PERCENTAGE" ? `${o.value} % de descuento` : `${formatPrice(o.value, o.currency)} de descuento`);
export const offerUntilText = (o) => (o.expiresAt ? `Hasta el ${new Date(o.expiresAt).toLocaleDateString("es-CU", { day: "numeric", month: "long" })}.` : "");
