import { readFile, stat, unlink } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import { imageSize } from "image-size";
import { prisma } from "../lib/prisma.js";
import { AppError } from "../utils/AppError.js";
import { isStaffRole } from "../lib/roles.js";
import { logActivity } from "../lib/activityLog.js";
import { KYC_UPLOAD_DIR } from "./verification.controller.js";

// Cuenta propia del agente de ventas (rol SALES_AGENT). Aquí vive su perfil y el envío de su verificación de identidad. Los
// documentos son privados: solo los ve el propio agente y la administración (más adelante, la tienda a la que pida trabajar),
// siempre por un endpoint con sesión, nunca por una URL pública.

// Versión de las reglas del programa que acepta al terminar su verificación. Si cambian, sube este valor.
export const AGENT_TERMS_VERSION = "2026-12";

const MIN_FILE_BYTES = 5 * 1024;
const MIN_DIMENSION_PX = 200;

async function validateImage(filename) {
  try {
    const filepath = join(KYC_UPLOAD_DIR, filename);
    const stats = await stat(filepath);
    if (stats.size < MIN_FILE_BYTES) return { ok: false, reason: "archivo demasiado pequeño" };
    const dimensions = imageSize(await readFile(filepath));
    if (!dimensions.width || !dimensions.height) return { ok: false, reason: "formato inválido" };
    if (dimensions.width < MIN_DIMENSION_PX || dimensions.height < MIN_DIMENSION_PX) return { ok: false, reason: "resolución insuficiente" };
    return { ok: true };
  } catch {
    return { ok: false, reason: "archivo corrupto o ilegible" };
  }
}

// Borra los archivos subidos de un envío que se rechaza, para no dejar documentos sueltos en el servidor.
async function discardUploads(files) {
  await Promise.all(
    Object.values(files ?? {})
      .flat()
      .map((f) => unlink(join(KYC_UPLOAD_DIR, f.filename)).catch(() => {}))
  );
}

function publicProfile(agent, user) {
  return {
    id: agent.id,
    code: agent.code,
    fullName: user.fullName,
    email: user.email,
    phone: user.phone,
    idDocumentType: agent.idDocumentType,
    idNumber: agent.idNumber,
    kycSubmitted: !!agent.kycSubmittedAt,
    kycSubmittedAt: agent.kycSubmittedAt,
    hasFiles: { selfie: !!agent.selfieUrl, idFront: !!agent.idPhotoFrontUrl, idBack: !!agent.idPhotoBackUrl, video: !!agent.selfieVideoUrl },
    termsAcceptedAt: agent.termsAcceptedAt,
    termsVersion: agent.termsVersion,
    createdAt: agent.createdAt,
  };
}

async function myAgent(userId) {
  const agent = await prisma.salesAgent.findUnique({ where: { userId }, include: { user: { select: { fullName: true, email: true, phone: true } } } });
  if (!agent) throw new AppError("No tienes un perfil de agente de ventas.", 404);
  return agent;
}

export async function getMyAgentProfile(req, res) {
  const agent = await myAgent(req.user.id);
  res.json({ agent: publicProfile(agent, agent.user) });
}

const kycSchema = z.object({
  idDocumentType: z.enum(["NATIONAL_ID", "PASSPORT", "INTERNATIONAL_ID"]),
  idNumber: z.string().trim().min(4, "Escribe el número de tu documento.").max(30),
  acceptTerms: z.preprocess((v) => v === true || v === "true", z.literal(true, { errorMap: () => ({ message: "Debes aceptar las reglas del programa." }) })),
});

// Envío de la verificación: documento (frente y reverso, salvo pasaporte), selfie y, si el navegador lo grabó, el video corto.
// Se puede repetir mientras ninguna tienda la haya revisado (más adelante, tras un rechazo); cada envío reemplaza al anterior.
export async function submitMyKyc(req, res) {
  const files = req.files ?? {};
  try {
    const agent = await myAgent(req.user.id);
    const data = kycSchema.parse(req.body);
    const selfie = files.selfie?.[0];
    const idFront = files.idDocument?.[0];
    const idBack = files.idDocumentBack?.[0];
    const video = files.selfieVideo?.[0];
    if (!selfie || !idFront) throw new AppError("Necesitas capturar tu selfie y tu documento con la cámara antes de enviar.", 400);
    if (data.idDocumentType !== "PASSPORT" && !idBack) throw new AppError("Falta la foto del reverso del documento.", 400);

    const checks = await Promise.all([validateImage(selfie.filename), validateImage(idFront.filename), idBack ? validateImage(idBack.filename) : { ok: true }]);
    const labels = ["selfie", "documento", "reverso"];
    const bad = checks.map((c, i) => (c.ok ? null : `${labels[i]} (${c.reason})`)).filter(Boolean);
    if (bad.length) throw new AppError(`No se pudo procesar la captura: ${bad.join("; ")}. Vuelve a intentarlo.`, 400);

    // Lo anterior se reemplaza: se borran los archivos del envío previo.
    const old = [agent.selfieUrl, agent.idPhotoFrontUrl, agent.idPhotoBackUrl, agent.selfieVideoUrl].filter(Boolean);
    await prisma.salesAgent.update({
      where: { id: agent.id },
      data: {
        idDocumentType: data.idDocumentType,
        idNumber: data.idNumber,
        selfieUrl: selfie.filename,
        idPhotoFrontUrl: idFront.filename,
        idPhotoBackUrl: data.idDocumentType !== "PASSPORT" ? idBack?.filename ?? null : null,
        selfieVideoUrl: video?.filename ?? null,
        kycSubmittedAt: new Date(),
        termsAcceptedAt: new Date(),
        termsVersion: AGENT_TERMS_VERSION,
      },
    });
    await Promise.all(old.map((name) => unlink(join(KYC_UPLOAD_DIR, name)).catch(() => {})));
    logActivity({ actorId: req.user.id, actorRole: "SALES_AGENT", action: "agent_kyc_submitted", description: "Un agente de ventas envió su verificación de identidad" });
    const fresh = await myAgent(req.user.id);
    res.json({ agent: publicProfile(fresh, fresh.user) });
  } catch (err) {
    await discardUploads(files);
    throw err;
  }
}

// Documento privado del agente: lo ve él mismo o la administración. Cuando las tiendas puedan revisar solicitudes, la tienda a la
// que el agente le pidió trabajar también podrá verlo, y solo ella.
export async function getAgentFile(req, res) {
  const { agentId, type } = req.params;
  const agent = await prisma.salesAgent.findUnique({ where: { id: agentId } });
  if (!agent) throw new AppError("No encontrado.", 404);
  const isSelf = agent.userId === req.user.id;
  // La tienda a la que el agente le pidió trabajar (solicitud pendiente, aprobada o en pausa) puede ver sus documentos, y solo ella.
  let isReviewingStore = false;
  if (!isSelf && req.user.role === "VENDOR") {
    const vendor = await prisma.vendor.findUnique({ where: { userId: req.user.id }, select: { id: true } });
    isReviewingStore = !!vendor && !!(await prisma.agentMembership.findFirst({ where: { agentId: agent.id, vendorId: vendor.id, status: { in: ["PENDING", "APPROVED", "PAUSED"] } }, select: { id: true } }));
  }
  if (!isSelf && !isReviewingStore && !isStaffRole(req.user.role)) throw new AppError("No tienes permiso para ver este documento.", 403);

  const filename = type === "selfie" ? agent.selfieUrl : type === "video" ? agent.selfieVideoUrl : type === "idBack" ? agent.idPhotoBackUrl : agent.idPhotoFrontUrl;
  if (!filename) throw new AppError("Documento no encontrado.", 404);
  let buffer;
  try {
    buffer = await readFile(join(KYC_UPLOAD_DIR, filename));
  } catch {
    throw new AppError("Documento no encontrado.", 404);
  }
  const ext = filename.split(".").pop()?.toLowerCase();
  const contentType = { jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", webp: "image/webp", pdf: "application/pdf", webm: "video/webm", mp4: "video/mp4" }[ext] ?? "application/octet-stream";
  res.setHeader("Content-Type", contentType);
  res.setHeader("Cache-Control", "no-store");
  res.send(buffer);
}
