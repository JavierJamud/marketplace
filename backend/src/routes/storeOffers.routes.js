import { Router } from "express";
import * as storeOffersController from "../controllers/storeOffers.controller.js";
import { authenticate } from "../middleware/auth.js";
import { requireVendorAccess, requireVendorWrite } from "../middleware/requireVendorAccess.js";

const router = Router();

// Panel de vendedor.
router.get("/me/list", authenticate, requireVendorAccess("ofertas-tienda"), storeOffersController.listMyStoreOffers);
router.post("/", authenticate, requireVendorWrite("ofertas-tienda"), storeOffersController.createStoreOffer);
// Productos en carritos y la oferta para ellos (crea también el código: el equipo necesita las dos secciones con escritura).
router.get("/me/cart-demand", authenticate, requireVendorAccess("resumen", "ofertas-tienda", "productos"), storeOffersController.getMyCartDemand);
router.post("/cart", authenticate, requireVendorWrite("ofertas-tienda"), requireVendorWrite("codigos-descuento"), storeOffersController.createCartOffer);
router.patch("/:id", authenticate, requireVendorWrite("ofertas-tienda"), storeOffersController.updateStoreOffer);
// Pausar / reanudar la oferta de un producto (desde la fila del producto en Productos).
router.post("/:id/pause", authenticate, requireVendorWrite("ofertas-tienda"), storeOffersController.setProductOfferPaused);

export default router;
