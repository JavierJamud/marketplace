import { Router } from "express";
import * as productsController from "../controllers/products.controller.js";
import { authenticate } from "../middleware/auth.js";
import { requireRole } from "../middleware/requireRole.js";
import { requireVendorAccess, requireVendorWrite } from "../middleware/requireVendorAccess.js";
import { productUpload } from "../middleware/productUpload.js";
import { productDocUpload } from "../middleware/productDocUpload.js";
import * as productDocuments from "../controllers/productDocuments.controller.js";
import * as productUnits from "../controllers/productUnits.controller.js";
import { cartStockRateLimit } from "../middleware/rateLimit.js";
import { keepSupportContext } from "../lib/supportContext.js";

const router = Router();

// Stock real de los productos del carrito (público: el carrito existe sin cuenta).
router.post("/stock", cartStockRateLimit, productsController.getCartStock);

// Panel de vendedor (siempre resuelve vendorId desde el usuario autenticado)
// Bloque 185 (bug real reportado en vivo, con captura — "cuando el usuario
// tiene acceso a la sección de mesas y va a crear una cuenta en una mesa,
// no se muestran los productos de esa tienda"): el desplegable de
// productos de CreateManualOrderModal/TableOrderDetailModal pide esta MISMA
// lista — antes exigía la sección "productos" a secas, así que un mesero
// con SOLO "mesas" (el caso de uso real, no gestiona el catálogo) recibía
// 403 acá y el desplegable quedaba vacío en silencio. Elegir un producto ya
// existente para armarle una cuenta a un cliente es lectura, no escritura
// del catálogo — por eso esta ruta acepta cualquiera de las 2 secciones,
// mientras que crear/editar/borrar productos de verdad (de acá para abajo)
// sigue exigiendo "productos" en modo escritura.
// Mismo caso con "pedidos": modificar un pedido (EditOrderModal, EditTableOrderModal) o crear uno manual
// (CreateManualOrderModal) piden esta lista, y quien tenía solo "Pedidos" veía el selector vacío. Caja no la usa (el punto
// de venta trae sus productos por /pos).
router.get("/me/list", authenticate, requireVendorAccess("productos", "mesas", "pedidos"), productsController.listMyProducts);
// Productos de la tienda que hoy cumplen para salir destacados en la portada.
router.get("/me/highlights", authenticate, requireVendorAccess("resumen", "productos"), productsController.getMyHomeHighlights);
router.get("/me/:id/sales", authenticate, requireVendorAccess("productos"), productsController.getMyProductSales);
// Series por unidad: leer un código escaneado, ver, pegar y quitar series.
router.get("/me/scan", authenticate, requireVendorAccess("productos", "pedidos"), productUnits.scanForVendor);
router.post("/me/units/check", authenticate, requireVendorWrite("productos"), productUnits.checkUnits);
router.get("/me/:id/units", authenticate, requireVendorAccess("productos"), productUnits.listUnits);
router.post("/me/:id/units", authenticate, requireVendorWrite("productos"), productUnits.addProductUnits);
router.delete("/me/:id/units/:unitId", authenticate, requireVendorWrite("productos"), productUnits.deleteUnit);
router.post("/me/:id/serial-tracking", authenticate, requireVendorWrite("productos"), productUnits.setSerialTracking);
// Crear exige al menos una foto, que llega en la misma solicitud (multipart): ver createProduct.
router.post("/", authenticate, requireVendorWrite("productos"), productsController.prepareProductCreateUpload, productUpload.array("images", 6), keepSupportContext, productsController.createProduct);
router.patch("/:id", authenticate, requireVendorWrite("productos"), productsController.updateProduct);
router.delete("/:id", authenticate, requireVendorWrite("productos"), productsController.deleteProduct);
// Bloque 52: intercambio manual de cupo (ver swapProductQuota, lib/planConfig.js).
router.post("/:id/activate-quota", authenticate, requireVendorWrite("productos"), productsController.activateQuotaProduct);
router.post(
  "/:id/images",
  authenticate,
  requireVendorWrite("productos"),
  productsController.resolveProductForUpload,
  productUpload.array("images", 6),
  keepSupportContext,
  productsController.addProductImages
);
// Documentos PDF del producto (ficha técnica, manual...): se suben de a uno y no se cargan con la ficha.
router.post("/:id/documents", authenticate, requireVendorWrite("productos"), productsController.resolveProductForUpload, productDocUpload.single("file"), keepSupportContext, productDocuments.addProductDocument);
router.patch("/:id/documents/:docId", authenticate, requireVendorWrite("productos"), productDocuments.updateProductDocument);
router.delete("/:id/documents/:docId", authenticate, requireVendorWrite("productos"), productDocuments.removeProductDocument);
router.delete("/:id/images", authenticate, requireVendorWrite("productos"), productsController.removeProductImage);
router.post("/:id/images/link", authenticate, requireVendorWrite("productos"), productsController.addProductImageLink);
router.patch("/:id/images/reorder", authenticate, requireVendorWrite("productos"), productsController.reorderProductImages);

// Públicas
// Bloque 109 (pedido explícito): antes era pública para visitantes
// anónimos (guestId) — ahora exige sesión real, así el vendedor siempre
// recibe un cliente identificable al que puede contactar cuando reponga.
// Pedir que vuelva un producto agotado es de clientes (cuentas separadas, lib/accountRealm.js).
router.post("/:id/request", authenticate, requireRole("CUSTOMER"), productsController.requestProductRestock);
router.get("/:vendorSlug/:productSlug", productsController.getProductBySlug);
// Bloque 98: señales de "Destacados" (ver lib/productRanking.js) — públicas
// a propósito, cualquier visitante (sin sesión) las genera con solo mirar.
router.post("/:id/track-view", productsController.trackProductView);
router.post("/:id/track-click", productsController.trackProductClick);
router.post("/:id/track-dwell", productsController.trackProductDwell);

export default router;
