import { Prisma } from "@prisma/client";
import { offerPrice } from "./offerPrice.js";

// Columnas de Product que nunca salen en una respuesta pública: cuánto se mira y se toca cada producto (lo podría leer la
// competencia), el código de barras, y datos internos de cupo, moderación y avisos. El ranking las usa en el servidor.
export const PRIVATE_PRODUCT_FIELDS = [
  "viewCount",
  "clickCount",
  "searchClickCount",
  "totalDwellMs",
  "lastActivityAt",
  "lowStockNotifiedAt",
  "barcode",
  "quotaPinnedAt",
  "suspendedAt",
  "suspendedReason",
  "activatedAt",
  "editedAt",
  "priceDropFrom",
  "priceDroppedAt",
  "priceDropNotifiedAt",
  // Comisión del agente: es un acuerdo interno de la tienda, el público no la ve.
  "commissionMode",
  "commissionValue",
  "commissionCurrency",
];

// Columnas revisadas que sí ve el público. Una columna nueva que no esté en ninguna de las dos listas no sale.
export const PUBLIC_PRODUCT_FIELDS = [
  "id",
  "vendorId",
  "categoryId",
  "name",
  "slug",
  "description",
  "price",
  "oldPrice",
  "currency",
  "shippingMode",
  "shippingLocal",
  "shippingOther",
  "shippingCurrency",
  "shippingPerUnit",
  "stock",
  "unlimitedStock",
  "images",
  "badge",
  "condition",
  "sizes",
  "sizeStock",
  "tags",
  "paymentMethods",
  "isFeatured",
  "isActive",
  "availableForTableMenu",
  "hiddenFromStore",
  "overQuota",
  "tableRestricted",
  "createdAt",
  "soldAtMain",
  "salesCount",
  "rating",
  "reviewCount",
];

const PRODUCT_COLUMNS = (Prisma.dmmf?.datamodel?.models?.find((m) => m.name === "Product")?.fields ?? []).filter((f) => f.kind !== "object").map((f) => f.name);
const PUBLIC_SET = new Set(PUBLIC_PRODUCT_FIELDS);
const PRIVATE_SET = new Set(PRIVATE_PRODUCT_FIELDS);

export function unclassifiedProductFields() {
  return PRODUCT_COLUMNS.filter((f) => !PUBLIC_SET.has(f) && !PRIVATE_SET.has(f));
}

const unclassified = unclassifiedProductFields();
if (unclassified.length) {
  console.warn(`[publicProduct] Columnas de Product sin clasificar (no se envían al público hasta sumarlas a una lista): ${unclassified.join(", ")}`);
}

export function toPublicProduct(product) {
  if (!product || typeof product !== "object") return product;
  const safe = { ...product };
  for (const field of PRIVATE_PRODUCT_FIELDS) delete safe[field];
  for (const field of unclassified) delete safe[field];
  if ("oldPrice" in safe) safe.oldPrice = offerPrice(safe.price, safe.oldPrice);
  return safe;
}
