import cron from "node-cron";
import { learnPlatform } from "../services/platformKnowledge.service.js";

// El asistente del admin vuelve a aprender de la plataforma cada madrugada (4:10 de Cuba), para que sus
// recomendaciones salgan de datos del día. El botón "Actualizar ahora" de Admin → Conocimiento hace lo mismo.
export function startPlatformKnowledgeJob() {
  cron.schedule(
    "10 4 * * *",
    () => learnPlatform().then((r) => console.log(`[knowledge] aprendido=${r.learned} fallos=${r.failed.length}`)).catch((err) => console.error("[knowledge] error:", err)),
    { timezone: "America/Havana" },
  );
}
