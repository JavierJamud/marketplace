import { Router } from "express";
import * as agent from "../controllers/salesAgent.controller.js";
import * as memberships from "../controllers/agentMemberships.controller.js";
import * as payouts from "../controllers/agentPayouts.controller.js";
import * as assistant from "../controllers/businessAssistant.controller.js";
import * as chatLogs from "../controllers/agentAssistantLogs.controller.js";
import * as inventory from "../controllers/agentInventory.controller.js";
import * as salesOrders from "../controllers/agentSalesOrders.controller.js";
import { assistantRateLimit } from "../middleware/rateLimit.js";
import { requireVendorWrite } from "../middleware/requireVendorAccess.js";
import { authenticate } from "../middleware/auth.js";
import { requireRole } from "../middleware/requireRole.js";
import { kycUpload } from "../middleware/kycUpload.js";

// Cuenta propia del agente de ventas (rol SALES_AGENT). Todo con sesión.
const router = Router();

router.get("/me", authenticate, requireRole("SALES_AGENT"), agent.getMyAgentProfile);
router.post(
  "/me/kyc",
  authenticate,
  requireRole("SALES_AGENT"),
  kycUpload.fields([{ name: "selfie", maxCount: 1 }, { name: "idDocument", maxCount: 1 }, { name: "idDocumentBack", maxCount: 1 }, { name: "selfieVideo", maxCount: 1 }]),
  agent.submitMyKyc
);
// Tiendas y solicitudes del agente.
router.get("/stores", authenticate, requireRole("SALES_AGENT"), memberships.listStores);
router.get("/me/memberships", authenticate, requireRole("SALES_AGENT"), memberships.listMyMemberships);
router.post("/memberships", authenticate, requireRole("SALES_AGENT"), memberships.requestMembership);
router.post("/memberships/:id/cancel", authenticate, requireRole("SALES_AGENT"), memberships.cancelMembershipRequest);
// Chat con IA del agente (solo lo suyo). Sus conversaciones las pueden ver las tiendas con las que trabaja y la administración.
router.get("/me/assistant", authenticate, requireRole("SALES_AGENT"), assistant.getAgentAssistant);
router.post("/me/assistant", authenticate, requireRole("SALES_AGENT"), assistantRateLimit, assistant.askAgentAssistant);
router.get("/me/assistant/conversations/:id", authenticate, requireRole("SALES_AGENT"), assistant.openAgentConversation);
// Sin borrar: las conversaciones quedan registradas para que las tiendas y la administración las revisen (se limpian solas a los 90 días).
// Lo que gana con cada tienda y los pedidos de pago (solo los sábados, a la tienda que corresponde).
router.get("/me/earnings", authenticate, requireRole("SALES_AGENT"), payouts.getMyEarnings);
// Inventario de solo lectura de una tienda que lo aprobó, para compartir sus productos con su código.
router.get("/memberships/:id/products", authenticate, requireRole("SALES_AGENT"), inventory.listStoreProducts);
// Pedidos: crear (si la tienda lo permite) y recibir/aprobar los que llegan con su código.
router.get("/memberships/:id/order-catalog", authenticate, requireRole("SALES_AGENT"), salesOrders.orderCatalog);
router.get("/memberships/:id/orders", authenticate, requireRole("SALES_AGENT"), salesOrders.listOrders);
router.post("/memberships/:id/orders", authenticate, requireRole("SALES_AGENT"), salesOrders.createOrder);
router.post("/memberships/:id/orders/:orderId/approve", authenticate, requireRole("SALES_AGENT"), salesOrders.approveOrder);
router.post("/memberships/:id/orders/:orderId/reject", authenticate, requireRole("SALES_AGENT"), salesOrders.rejectOrder);
router.get("/memberships/:id/entries", authenticate, requireRole("SALES_AGENT"), payouts.getMembershipEntries);
router.post("/memberships/:id/payout", authenticate, requireRole("SALES_AGENT"), payouts.requestPayout);
router.post("/payouts/:requestId/cancel", authenticate, requireRole("SALES_AGENT"), payouts.cancelPayout);
// Lado de la tienda: solo el dueño decide quién trabaja con ella y cuánto gana.
router.get("/vendor/program", authenticate, requireRole("VENDOR"), memberships.getVendorProgram);
router.patch("/vendor/program", authenticate, requireRole("VENDOR"), requireVendorWrite(), memberships.setVendorProgram);
// Registro de las conversaciones de los agentes que trabajan con la tienda (calidad del servicio y entrenamiento de la IA).
router.get("/vendor/assistant-logs", authenticate, requireRole("VENDOR"), chatLogs.listForVendor);
router.get("/vendor/assistant-logs/:id", authenticate, requireRole("VENDOR"), chatLogs.openForVendor);
router.get("/vendor/payouts", authenticate, requireRole("VENDOR"), payouts.listVendorPayouts);
router.post("/vendor/payouts/:requestId/resolve", authenticate, requireRole("VENDOR"), requireVendorWrite(), payouts.resolveVendorPayout);
router.get("/vendor/requests/:id/commissions", authenticate, requireRole("VENDOR"), payouts.listAgentCommissions);
router.patch("/vendor/requests/:id/permissions", authenticate, requireRole("VENDOR"), requireVendorWrite(), salesOrders.setPermissions);
router.post("/vendor/requests/:id/adjust", authenticate, requireRole("VENDOR"), requireVendorWrite(), payouts.adjustMembership);
router.post("/vendor/requests/:id/resolve", authenticate, requireRole("VENDOR"), requireVendorWrite(), memberships.resolveMembership);
// Documento privado: el propio agente, la tienda a la que le pidió trabajar o la administración.
router.get("/:agentId/file/:type", authenticate, agent.getAgentFile);

export default router;
