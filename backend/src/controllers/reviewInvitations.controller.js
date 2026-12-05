import { z } from "zod";
import { resolveMyVendor } from "../utils/resolveVendor.js";
import { logActivity, actorRoleForVendorAction } from "../lib/activityLog.js";
import * as service from "../services/reviewInvitations.service.js";

// --- La tienda -------------------------------------------------------------------------------------------------------------
export async function listInvitations(req, res) {
  const vendor = await resolveMyVendor(req.user.id);
  res.json({ orders: await service.listForVendor(vendor.id) });
}

const sendSchema = z.object({ orderId: z.string().min(1).max(40) });

// Manda (o vuelve a mandar) la invitación de un pedido; devuelve también el enlace para compartirlo por WhatsApp si no hay correo.
export async function sendInvitation(req, res) {
  const vendor = await resolveMyVendor(req.user.id);
  const { orderId } = sendSchema.parse(req.body);
  const result = await service.sendInvitationForOrder(orderId, { mode: "MANUAL", vendorId: vendor.id });
  logActivity({
    actorId: req.user.id, actorRole: actorRoleForVendorAction(req), vendorId: vendor.id, action: "review_invitation_sent",
    description: result.emailed ? "Envió a un cliente la invitación a dejar su reseña" : "Preparó el enlace para que un cliente deje su reseña",
    meta: { orderId, emailed: result.emailed, reason: result.reason },
  });
  res.json({ emailed: result.emailed, reason: result.reason, link: result.link });
}

// --- El cliente (sin sesión) ------------------------------------------------------------------------------------------------
export async function getPublicInvitation(req, res) {
  res.setHeader("Cache-Control", "no-store");
  res.json(await service.invitationInfo(req.params.token));
}

const reviewSchema = z.object({
  productId: z.string().max(40).nullish(),
  rating: z.number().int().min(1).max(5).nullish(),
  title: z.string().trim().max(40).nullish(),
  comment: z.string().trim().min(1, "Escribe tu comentario.").max(1000),
});

export async function submitPublicReview(req, res) {
  const data = reviewSchema.parse(req.body ?? {});
  res.status(201).json(await service.submitReview(req.params.token, data));
}
