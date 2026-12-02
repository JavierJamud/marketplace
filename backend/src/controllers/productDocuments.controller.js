import { z } from "zod";
import { prisma } from "../lib/prisma.js";
import { AppError } from "../utils/AppError.js";
import { resolveMyVendor } from "../utils/resolveVendor.js";
import { deleteUploadedImages } from "../lib/uploadFiles.js";
import { discardUploadedFile, looksLikePdf, PUBLIC_DOCUMENT_SELECT } from "../lib/productDocuments.js";
import { MAX_PRODUCT_DOCUMENTS, PRODUCT_DOCUMENT_KIND_IDS, productDocumentLabel } from "../constants/productDocument.js";
import { logActivity, actorRoleForVendorAction } from "../lib/activityLog.js";

const kindSchema = z.enum(PRODUCT_DOCUMENT_KIND_IDS);
const titleSchema = z.string().trim().max(80, "El nombre del documento es muy largo (máximo 80 caracteres).");

// "Otro documento" no tiene nombre propio: la tienda lo escribe. El resto usa el del tipo si no escribe uno.
function resolveTitle(kind, rawTitle) {
  const title = (rawTitle ?? "").trim();
  if (title) return title;
  if (kind === "OTRO") throw new AppError("Escribe el nombre del documento (por ejemplo: Ficha de seguridad).", 400);
  return productDocumentLabel(kind);
}

// Llega con multipart: el archivo en "file" (ya guardado por productDocUpload) y los textos "kind" y "title".
export async function addProductDocument(req, res) {
  const file = req.file;
  if (!file) throw new AppError("Elige un archivo PDF de hasta 10 MB.", 400);
  try {
    if (!(await looksLikePdf(file.path))) throw new AppError("Ese archivo no es un PDF válido.", 400);
    const kind = kindSchema.parse(req.body?.kind ?? "FICHA_TECNICA");
    const title = resolveTitle(kind, titleSchema.parse(req.body?.title ?? ""));
    const productId = req.uploadProduct.id;
    const count = await prisma.productDocument.count({ where: { productId } });
    if (count >= MAX_PRODUCT_DOCUMENTS) throw new AppError(`Un producto admite hasta ${MAX_PRODUCT_DOCUMENTS} documentos. Quita uno para subir otro.`, 409);
    const last = await prisma.productDocument.findFirst({ where: { productId }, orderBy: { position: "desc" }, select: { position: true } });
    const document = await prisma.productDocument.create({
      data: { productId, kind, title, url: `/uploads/product-docs/${req.uploadVendorSlug}/${file.filename}`, sizeBytes: file.size, position: (last?.position ?? -1) + 1 },
      select: PUBLIC_DOCUMENT_SELECT,
    });
    logActivity({ actorId: req.user.id, actorRole: actorRoleForVendorAction(req), vendorId: req.uploadProduct.vendorId, action: "product_document_added", description: `Agregó "${title}" al producto "${req.uploadProduct.name}"` });
    res.status(201).json({ document });
  } catch (err) {
    await discardUploadedFile(file.path);
    throw err;
  }
}

async function ownDocument(req) {
  const vendor = await resolveMyVendor(req.user.id);
  const doc = await prisma.productDocument.findUnique({ where: { id: req.params.docId }, include: { product: { select: { id: true, name: true, vendorId: true } } } });
  if (!doc || doc.productId !== req.params.id || doc.product.vendorId !== vendor.id) throw new AppError("Documento no encontrado.", 404);
  return { vendor, doc };
}

const patchSchema = z.object({ kind: kindSchema.optional(), title: titleSchema.optional() });

export async function updateProductDocument(req, res) {
  const { doc } = await ownDocument(req);
  const body = patchSchema.parse(req.body ?? {});
  const kind = body.kind ?? doc.kind;
  const title = resolveTitle(kind, body.title ?? doc.title);
  const document = await prisma.productDocument.update({ where: { id: doc.id }, data: { kind, title }, select: PUBLIC_DOCUMENT_SELECT });
  res.json({ document });
}

export async function removeProductDocument(req, res) {
  const { vendor, doc } = await ownDocument(req);
  await prisma.productDocument.delete({ where: { id: doc.id } });
  void deleteUploadedImages([doc.url]);
  logActivity({ actorId: req.user.id, actorRole: actorRoleForVendorAction(req), vendorId: vendor.id, action: "product_document_removed", description: `Quitó "${doc.title}" del producto "${doc.product.name}"` });
  res.json({ ok: true });
}
