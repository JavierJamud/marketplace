import { z } from "zod";
import { prisma } from "../lib/prisma.js";
import { AppError } from "../utils/AppError.js";
import { learnPlatform, listKnowledge, KNOWLEDGE_AREAS } from "../services/platformKnowledge.service.js";

// Admin → Conocimiento: lo que el asistente aprendió de la plataforma (AUTO) y las notas del admin (MANUAL).

const areaSchema = z.enum(Object.keys(KNOWLEDGE_AREAS));
const noteSchema = z.object({
  area: areaSchema,
  title: z.string().trim().min(3, "Escribe un título.").max(120),
  summary: z.string().trim().min(5, "Cuéntale al asistente qué debe saber.").max(2000),
  recommendation: z.string().trim().max(1000).optional().nullable(),
  importance: z.number().int().min(1).max(3).default(2),
});

export async function listAll(_req, res) {
  const entries = await listKnowledge();
  const lastLearned = entries.filter((e) => e.kind === "AUTO").reduce((m, e) => (!m || e.learnedAt > m ? e.learnedAt : m), null);
  res.json({ entries, areas: KNOWLEDGE_AREAS, lastLearned });
}

export async function learnNow(_req, res) {
  const result = await learnPlatform();
  res.json({ ...result, entries: await listKnowledge() });
}

export async function createNote(req, res) {
  const data = noteSchema.parse(req.body);
  const entry = await prisma.platformKnowledge.create({ data: { key: `nota-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`, kind: "MANUAL", recommendation: data.recommendation || null, ...data } });
  res.status(201).json({ entry });
}

export async function updateEntry(req, res) {
  const existing = await prisma.platformKnowledge.findUnique({ where: { id: req.params.id } });
  if (!existing) throw new AppError("No encontré esa entrada.", 404);
  // Una entrada aprendida se puede apagar o editar. Si se edita queda fijada (el aprendizaje ya no la pisa);
  // con pinned=false se suelta y vuelve a aprenderse sola.
  if (existing.kind === "AUTO") {
    const auto = z
      .object({ active: z.boolean().optional(), pinned: z.boolean().optional(), title: z.string().trim().min(3).max(160).optional(), summary: z.string().trim().min(5).max(4000).optional(), recommendation: z.string().trim().max(1500).nullable().optional() })
      .parse(req.body);
    const edited = auto.title !== undefined || auto.summary !== undefined || auto.recommendation !== undefined;
    const data = { ...auto, ...(edited && auto.pinned === undefined ? { pinned: true } : {}) };
    return res.json({ entry: await prisma.platformKnowledge.update({ where: { id: existing.id }, data }) });
  }
  const data = noteSchema.partial().extend({ active: z.boolean().optional() }).parse(req.body);
  res.json({ entry: await prisma.platformKnowledge.update({ where: { id: existing.id }, data: { ...data, recommendation: data.recommendation === undefined ? undefined : data.recommendation || null } }) });
}

export async function removeNote(req, res) {
  const existing = await prisma.platformKnowledge.findUnique({ where: { id: req.params.id } });
  if (!existing) throw new AppError("No encontré esa entrada.", 404);
  if (existing.kind !== "MANUAL") throw new AppError("Solo se pueden borrar tus notas. Lo aprendido se puede ocultar o editar.", 400);
  await prisma.platformKnowledge.delete({ where: { id: existing.id } });
  res.json({ ok: true });
}
