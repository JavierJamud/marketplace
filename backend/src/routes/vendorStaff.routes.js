import { Router } from "express";
import * as vendorStaffController from "../controllers/vendorStaff.controller.js";
import { authenticate } from "../middleware/auth.js";
import { requireRole } from "../middleware/requireRole.js";
import { requireVendorWrite } from "../middleware/requireVendorAccess.js";
import { staffPhotoUpload } from "../middleware/staffPhotoUpload.js";
import * as agentOrders from "../controllers/agentOrders.controller.js";
import * as agentWallet from "../controllers/agentWallet.controller.js";

const router = Router();

// Bloque 183 (pedido explícito — "vamos a crear una nueva sección para
// crear usuarios de sistema... también se podrán administrar los usuarios
// y ver el historial de qué ha hecho cada usuario"): SIEMPRE
// requireRole("VENDOR") a secas, nunca requireVendorAccess — gestionar
// usuarios no es una sección delegable, ni siquiera a otro usuario de
// sistema (evita que alguien con acceso se dé a sí mismo más permisos o
// cree una puerta trasera).
// Además, requireVendorWrite() sin sección (va después de requireRole, así que sigue siendo solo del dueño) comprueba el
// estado de la tienda: una tienda eliminada, bloqueada o pausada no puede crear, editar ni reactivar personal. La
// suspendida por impago sí pasa, igual que en el resto del panel.
const ownerOnly = [requireRole("VENDOR"), requireVendorWrite()];

// Primer ingreso del usuario (foto y confirmación de sus datos). Van ANTES de las rutas con :id para que "me" no se tome como un id.
// Son del propio usuario y no pasan por requireVendorAccess: es justo lo que puede hacer mientras el panel sigue cerrado.
const staffSelf = [authenticate, requireRole("VENDOR_STAFF")];
router.get("/me/onboarding", ...staffSelf, vendorStaffController.getMyOnboarding);
router.post("/me/photo", ...staffSelf, staffPhotoUpload.single("photo"), vendorStaffController.uploadMyOwnPhoto);
router.post("/me/confirm", ...staffSelf, vendorStaffController.confirmMyProfile);
router.post("/me/terms", ...staffSelf, vendorStaffController.acceptMyTerms);
router.post("/me/review", ...staffSelf, vendorStaffController.requestMyReview);
router.put("/me/signature", ...staffSelf, vendorStaffController.saveMyOwnSignature);
router.delete("/me/signature", ...staffSelf, vendorStaffController.deleteMyOwnSignature);
// Panel del agente: su código, sus pedidos (solo lectura) y las propuestas de pedido.
router.get("/me/agent", ...staffSelf, agentOrders.getMyAgentPanel);
router.get("/me/agent/catalog", ...staffSelf, agentOrders.getAgentCatalog);
router.get("/me/agent/scan", ...staffSelf, agentOrders.agentScan);
// Billetera del agente: comisiones ganadas por moneda, historial y solicitud de pago.
router.get("/me/wallet", ...staffSelf, agentWallet.getMyWallet);
router.get("/me/wallet/summary", ...staffSelf, agentWallet.getMyWalletSummary);
// Un solo botón pide todo el fondo, en todas las monedas.
router.post("/me/wallet/payout", ...staffSelf, agentWallet.requestPayoutAll);
router.post("/me/wallet/payout/:requestId/cancel", ...staffSelf, agentWallet.cancelPayout);
router.post("/me/agent/orders", ...staffSelf, agentOrders.createAgentDraft);
router.post("/me/agent/orders/:draftId/cancel", ...staffSelf, agentOrders.cancelAgentDraft);

// Solicitudes de revisión de datos: las responde la tienda.
router.get("/reviews", authenticate, requireRole("VENDOR"), vendorStaffController.listMyStaffReviews);
// Pagos de comisiones: solicitudes de los usuarios y billetera de cada uno (solo el dueño).
router.get("/payouts", authenticate, requireRole("VENDOR"), agentWallet.listPayouts);
// Supervisión del equipo: historial de todo lo que hacen y el interruptor de avisos.
router.get("/activity", authenticate, requireRole("VENDOR"), vendorStaffController.getTeamActivity);
router.get("/supervision", authenticate, requireRole("VENDOR"), vendorStaffController.getSupervisionSettings);
router.patch("/supervision", authenticate, ownerOnly, vendorStaffController.setSupervisionSettings);
router.post("/payouts/:requestId/resolve", authenticate, ownerOnly, agentWallet.resolvePayout);
router.post("/reviews/:reviewId/resolve", authenticate, ownerOnly, vendorStaffController.resolveMyStaffReview);

router.get("/", authenticate, ownerOnly, vendorStaffController.listMyStaff);
router.post("/", authenticate, ownerOnly, staffPhotoUpload.single("photo"), vendorStaffController.createMyStaff);
router.patch("/:id", authenticate, ownerOnly, vendorStaffController.updateMyStaff);
router.post("/:id/photo", authenticate, ownerOnly, staffPhotoUpload.single("photo"), vendorStaffController.uploadMyStaffPhoto);
router.post("/:id/reset-password", authenticate, ownerOnly, vendorStaffController.resetMyStaffPassword);
router.post("/:id/resend-invite", authenticate, ownerOnly, vendorStaffController.resendMyStaffInvite);
router.get("/wallets", authenticate, requireRole("VENDOR"), agentWallet.listTeamWallets);
router.get("/commission-hold", authenticate, requireRole("VENDOR"), agentWallet.getHoldSettings);
router.patch("/commission-hold", authenticate, ownerOnly, agentWallet.setHoldSettings);
router.get("/:id/wallet", authenticate, requireRole("VENDOR"), agentWallet.getStaffWallet);
router.post("/:id/wallet/funds", authenticate, ownerOnly, agentWallet.addFunds);
router.post("/:id/wallet/adjust", authenticate, ownerOnly, agentWallet.adjustWallet);
router.get("/:id/activity", authenticate, ownerOnly, vendorStaffController.getMyStaffActivity);
router.get("/:id/sessions", authenticate, ownerOnly, vendorStaffController.getMyStaffSessions);

// Bloque 183 (pedido explícito — "podrá ver su foto con su nombre, su
// correo, el nombre del negocio... y la sección a la que tiene acceso"):
// el propio usuario de sistema viendo SU perfil — nunca el del dueño.
router.get("/me/profile", authenticate, requireRole("VENDOR_STAFF"), vendorStaffController.getMyStaffProfile);

export default router;
