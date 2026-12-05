import { Router } from "express";
import * as reviewsController from "../controllers/reviews.controller.js";
import { authenticate } from "../middleware/auth.js";
import { requireVendorAccess, requireVendorWrite } from "../middleware/requireVendorAccess.js";
import * as invitations from "../controllers/reviewInvitations.controller.js";
import { reviewImageUpload } from "../middleware/reviewImageUpload.js";

const router = Router();

// Bloque 52: .array("images", 4) va siempre (aunque no traiga archivos) —
// tiendas no verificadas simplemente no mandan ninguno, mismo endpoint sirve
// a las dos situaciones.
router.post("/", authenticate, reviewImageUpload.array("images", 2), reviewsController.createReview);

// Bloque 69 (pedido explícito): cualquier usuario logueado puede reportar un
// comentario que ve (Store.jsx/Product.jsx) — el mismo endpoint también lo
// usa el vendedor desde su panel (VendorReviews.jsx) sobre reseñas de su
// propia tienda, ver reportReview en el controller para el gate real.
// La tienda ve a quién ya se le invitó a reseñar y envía la invitación a mano (Reseñas, en su panel).
router.get("/invitations", authenticate, requireVendorAccess("resenas"), invitations.listInvitations);
router.post("/invitations/send", authenticate, requireVendorWrite("resenas"), invitations.sendInvitation);

router.post("/:id/report", authenticate, reviewsController.reportReview);

export default router;

