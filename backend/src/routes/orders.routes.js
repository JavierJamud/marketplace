import { scopeStaffOrder } from "../lib/staffPoint.js";
import { Router } from "express";
import * as ordersController from "../controllers/orders.controller.js";
import * as invoicesController from "../controllers/invoices.controller.js";
import { authenticate } from "../middleware/auth.js";
import { requireVendorAccess, requireVendorWrite } from "../middleware/requireVendorAccess.js";
import { ordersRateLimit, shippingQuoteRateLimit, trackOrderRateLimit } from "../middleware/rateLimit.js";
import { trackOrder } from "../controllers/orderTracking.controller.js";

const router = Router();

router.post("/", ordersRateLimit, ordersController.createOrder);
// Rastreo público: correo + número del pedido (página /rastrear-pedido).
router.post("/track", trackOrderRateLimit, trackOrder);
// Envío que se cobraría por un carrito (carrito y checkout). Público, igual que crear el pedido.
router.post("/shipping-quote", shippingQuoteRateLimit, ordersController.quoteShipping);

// Panel de vendedor — Bloque 183: sección "pedidos" (ver tables.routes.js,
// mismo criterio). Bloque 185: listar/ver es solo acceso a la sección; el
// resto (cambiar estado, editar, borrar, mandar factura) exige "manage".
router.get("/me", authenticate, requireVendorAccess("pedidos"), ordersController.listMyOrders);
router.get("/me/email-usage", authenticate, requireVendorAccess("pedidos"), ordersController.getEmailUsage);
router.patch("/:id/status", authenticate, requireVendorWrite("pedidos"), scopeStaffOrder, ordersController.updateOrderStatus);
router.post("/:id/email", authenticate, requireVendorWrite("pedidos"), scopeStaffOrder, ordersController.sendManualEmail);

// Bloque 29: gestión de pedidos Pendientes
router.post("/:id/confirm", authenticate, requireVendorWrite("pedidos"), scopeStaffOrder, ordersController.confirmOrderSale);
router.post("/:id/reactivate", authenticate, requireVendorWrite("pedidos"), scopeStaffOrder, ordersController.reactivateOrder);
router.patch("/:id/items", authenticate, requireVendorWrite("pedidos"), scopeStaffOrder, ordersController.updateOrderItems);
router.delete("/:id", authenticate, requireVendorWrite("pedidos"), scopeStaffOrder, ordersController.deleteOrder);

// Bloque 29: factura/garantía en PDF, solo sobre pedidos ya confirmados.
router.post("/:id/invoice/download", authenticate, requireVendorAccess("pedidos"), scopeStaffOrder, invoicesController.downloadInvoice);
router.post("/:id/invoice/email", authenticate, requireVendorWrite("pedidos"), scopeStaffOrder, invoicesController.emailInvoice);
router.post("/:id/warranty/download", authenticate, requireVendorAccess("pedidos"), scopeStaffOrder, invoicesController.downloadWarranty);
router.post("/:id/warranty/email", authenticate, requireVendorWrite("pedidos"), scopeStaffOrder, invoicesController.emailWarranty);

export default router;
