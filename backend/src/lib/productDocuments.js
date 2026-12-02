import { join } from "node:path";
import { open, unlink } from "node:fs/promises";
import { prisma } from "./prisma.js";
import { UPLOADS_ROOT, deleteUploadedImages } from "./uploadFiles.js";

// Los PDF de producto son públicos como las fotos, pero van en su propia carpeta: uploads/product-docs/<tienda>/<archivo>.pdf.
export const PRODUCT_DOC_UPLOAD_DIR = join(UPLOADS_ROOT, "product-docs");

// Un PDF de verdad empieza por "%PDF-". La extensión y el tipo los manda el navegador y se pueden falsear.
export async function looksLikePdf(filePath) {
  let handle;
  try {
    handle = await open(filePath, "r");
    const buf = Buffer.alloc(5);
    await handle.read(buf, 0, 5, 0);
    return buf.toString("latin1") === "%PDF-";
  } catch {
    return false;
  } finally {
    await handle?.close().catch(() => {});
  }
}

export const discardUploadedFile = (filePath) => (filePath ? unlink(filePath).catch(() => {}) : Promise.resolve());

// Lo que ve el público: solo lo necesario para listar y abrir, sin ids internos.
export const PUBLIC_DOCUMENT_SELECT = { id: true, kind: true, title: true, url: true, sizeBytes: true };
export const productDocumentsInclude = { documents: { orderBy: { position: "asc" }, select: PUBLIC_DOCUMENT_SELECT } };

// Borra del disco los PDF de un producto que se va a eliminar (las filas se van solas con la cascada). Nunca falla.
export async function deleteProductDocumentFiles(productId) {
  try {
    const docs = await prisma.productDocument.findMany({ where: { productId }, select: { url: true } });
    await deleteUploadedImages(docs.map((d) => d.url));
  } catch {
    // El producto se borra igual; un PDF huérfano no rompe nada.
  }
}
