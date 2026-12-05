import { scopeStaffOrder } from "../lib/staffPoint.js";
import { Router } from "express";
import * as ordersController from "../controllers/orders.controller.js";
import * as invoicesController from "../controllers/invoices.controller.js";
import { authenticate } from "../middleware/auth.js";
import { requireVendorAccess, requireVendorWrite } from "../middleware/requireVendorAccess.js";
import { ordersRateLimit, shippingQuoteRateLimit, trackOrderRateLimit } from "../middleware/rateLimit.js";
import { trackOrder } from "../controllers/orderTracking.controller.js";
import { requireRole } from "../middleware/requireRole.js";
import { requireDirectOrders } from "../middleware/requireDirectOrders.js";
import * as agentOrders from "../controllers/agentOrders.controller.js";

const router = Router();

router.post("/", ordersRateLimit, ordersController.createOrder);
// Rastreo público: correo + número del pedido (página /rastrear-pedido).
router.post("/track", trackOrderRateLimit, trackOrder);
// Envío que se cobraría por un carrito (carrito y checkout). Público, igual que crear el pedido.
router.post("/shipping-quote", shippingQuoteRateLimit, ordersController.quoteShipping);

// Panel de vendedor — Bloque 183: sección "pedidos" (ver tables.routes.js,
// mismo criterio). Bloque 185: listar/ver es solo acceso a la sección; el
// resto (cambiar estado, editar, borrar, mandar factura) exige "manage".
// Código de agente: ¿la tienda tiene agentes? y ¿el código escrito existe? (públicas, para el carrito)
router.get("/agent-code/status", ordersRateLimit, agentOrders.agentCodeStatus);
router.post("/agent-code/check", ordersRateLimit, agentOrders.checkAgentCode);
// Pedidos manuales y propuestas de pedido de los agentes: solo el dueño de la tienda los registra y los aprueba.
router.get("/assignable", authenticate, requireRole("VENDOR"), requireVendorWrite("pedidos"), agentOrders.listAssignableOrders);
router.post("/:id/assign-agent", authenticate, requireRole("VENDOR"), requireVendorWrite("pedidos"), agentOrders.assignOrderToAgent);
router.get("/manual/catalog", authenticate, requireDirectOrders, requireVendorAccess("pedidos"), agentOrders.getManualCatalog);
router.post("/manual", authenticate, requireDirectOrders, requireVendorWrite("pedidos"), agentOrders.createManualOrder);
router.get("/agent-drafts", authenticate, requireRole("VENDOR"), agentOrders.listAgentDrafts);
router.post("/agent-drafts/:draftId/approve", authenticate, requireRole("VENDOR"), requireVendorWrite("pedidos"), agentOrders.approveAgentDraft);
router.post("/agent-drafts/:draftId/reject", authenticate, requireRole("VENDOR"), requireVendorWrite("pedidos"), agentOrders.rejectAgentDraft);
router.get("/me", authenticate, requireVendorAccess("pedidos"), ordersController.listMyOrders);
router.get("/me/calendar", authenticate, requireVendorAccess("pedidos"), ordersController.getOrdersCalendar);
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
router.get("/:id/client-signature", authenticate, requireVendorAccess("pedidos"), scopeStaffOrder, invoicesController.getOrderClientSignature);
router.post("/:id/warranty/download", authenticate, requireVendorAccess("pedidos"), scopeStaffOrder, invoicesController.downloadWarranty);
router.post("/:id/warranty/email", authenticate, requireVendorWrite("pedidos"), scopeStaffOrder, invoicesController.emailWarranty);

export default router;
