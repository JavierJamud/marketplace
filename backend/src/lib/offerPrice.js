// El precio anterior solo es una oferta si es mayor que el actual. Con uno igual o más bajo no se muestra a los clientes
// (la tienda lo sigue viendo en su panel).
export function offerPrice(price, oldPrice) {
  return oldPrice != null && Number(oldPrice) > Number(price) ? oldPrice : null;
}

export function discountPercent(product) {
  if (offerPrice(product.price, product.oldPrice) === null) return 0;
  return Math.round(100 - (Number(product.price) / Number(product.oldPrice)) * 100);
}
