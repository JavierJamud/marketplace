import cron from "node-cron";
import { sweepReviewInvitations } from "../services/reviewInvitations.service.js";

// Cada hora: a los pedidos entregados hace más de 24 horas, el agradecimiento con el enlace para dejar su reseña.
export function startReviewInvitationsJob() {
  cron.schedule("40 * * * *", async () => {
    try {
      const n = await sweepReviewInvitations();
      if (n) console.log(`[reseñas] ${n} invitación(es) a reseñar enviadas`);
    } catch (err) {
      console.error("[reseñas] invitaciones:", err?.message ?? err);
    }
  });
}
