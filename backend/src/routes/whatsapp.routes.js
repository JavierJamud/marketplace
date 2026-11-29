import { Router } from "express";
import * as whatsappController from "../controllers/whatsapp.controller.js";
import { authenticate } from "../middleware/auth.js";
import { whatsappVerifyRateLimit } from "../middleware/rateLimit.js";

const router = Router();

// Verificar que un número tiene WhatsApp y es de quien dice (cuenta, tienda o usuario del equipo): la persona nos envía el
// código que se le enseña. Pide sesión iniciada.
router.get("/availability", whatsappController.getAvailability);
router.get("/status", authenticate, whatsappController.getStatus);
router.post("/verify/start", authenticate, whatsappVerifyRateLimit, whatsappController.startVerification);
router.get("/verify/state", authenticate, whatsappController.getVerificationState);
router.post("/disable", authenticate, whatsappController.disableWhatsapp);
router.post("/vendor/enable", authenticate, whatsappController.enableVendorWhatsapp);
router.post("/staff/enable", authenticate, whatsappController.enableStaffWhatsapp);
router.post("/promos", authenticate, whatsappController.setWhatsappPromos);

export default router;
