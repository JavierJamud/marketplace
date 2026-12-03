import { Router } from "express";
import rateLimit from "express-rate-limit";
import * as invoices from "../controllers/vendorInvoices.controller.js";
import { authenticate } from "../middleware/auth.js";
import { requireVendorAccess, requireVendorWrite } from "../middleware/requireVendorAccess.js";

// Facturas de la tienda. Entran quienes tienen la sección "Facturas" o "Pedidos" (esos, solo facturas de pedidos: lo
// decide el controlador).
const router = Router();
const view = [authenticate, requireVendorAccess("facturas", "pedidos")];
const write = [authenticate, requireVendorWrite("facturas", "pedidos")];
// Correos y vistas previas: topes por persona para que una cuenta no pueda enviar sin límite ni saturar el servidor.
const perUser = (limit, windowMinutes, message) =>
  rateLimit({ windowMs: windowMinutes * 60 * 1000, limit, standardHeaders: true, legacyHeaders: false, keyGenerator: (req) => req.user.id, message: { error: message } });
const emailLimit = perUser(30, 60, "Enviaste muchas facturas seguidas. Espera un rato antes de enviar otra.");
const previewLimit = perUser(40, 5, "Demasiadas vistas previas seguidas. Espera un momento.");

router.get("/", ...view, invoices.listInvoices);
router.get("/settings", ...view, invoices.getSettings);
router.put("/settings", ...write, invoices.updateSettings);
router.put("/settings/signature", ...write, invoices.saveSignature);
router.delete("/settings/signature", ...write, invoices.deleteSignature);
router.get("/products", ...write, invoices.searchProducts);
router.get("/clients", ...view, invoices.searchClients);
router.get("/client-signature", ...view, invoices.getClientSignature);
router.delete("/client-signature", ...write, invoices.deleteClientSignature);
router.get("/client-signatures", ...view, invoices.listClientSignatures);
router.get("/order/:orderId", ...view, invoices.getOrderInvoice);
// Firma del cliente a distancia (van antes de las rutas con :id).
router.post("/signature-requests", ...write, emailLimit, invoices.createSignatureRequest);
router.get("/signature-requests/:id", ...view, invoices.getSignatureRequest);
router.post("/signature-requests/:id/resend", ...write, emailLimit, invoices.resendSignatureRequest);
router.post("/signature-requests/:id/cancel", ...write, invoices.cancelSignatureRequest);
router.post("/preview", ...write, previewLimit, invoices.previewInvoice);
router.post("/", ...write, invoices.createInvoice);
router.get("/:id", ...view, invoices.getInvoice);
router.patch("/:id", ...write, invoices.updateInvoice);
router.delete("/:id", ...write, invoices.deleteInvoice);
router.post("/:id/restore", ...write, invoices.restoreInvoice);
router.get("/:id/pdf", ...view, invoices.downloadInvoice);
router.post("/:id/email", ...write, emailLimit, invoices.emailInvoice);
router.post("/:id/share", ...write, invoices.shareInvoice);

export default router;
