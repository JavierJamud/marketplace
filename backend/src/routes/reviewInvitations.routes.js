import { Router } from "express";
import rateLimit from "express-rate-limit";
import * as controller from "../controllers/reviewInvitations.controller.js";

// Página pública a la que lleva el enlace del correo de agradecimiento. Sin sesión; el enlace es el permiso. Tope por IP.
const router = Router();
const limit = rateLimit({ windowMs: 10 * 60 * 1000, limit: 60, standardHeaders: true, legacyHeaders: false, message: { error: "Demasiados intentos. Espera unos minutos." } });

router.get("/:token", limit, controller.getPublicInvitation);
router.post("/:token/review", limit, controller.submitPublicReview);

export default router;
