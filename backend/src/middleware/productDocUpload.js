import multer from "multer";
import crypto from "node:crypto";
import { mkdirSync } from "node:fs";
import { extname, join } from "node:path";
import { PRODUCT_DOC_UPLOAD_DIR } from "../lib/productDocuments.js";
import { MAX_PRODUCT_DOCUMENT_BYTES } from "../constants/productDocument.js";

// Un PDF por solicitud (campo "file"), en uploads/product-docs/<slug-de-la-tienda>/<uuid>.pdf. El slug lo deja
// resolveProductForUpload, que corre antes. El nombre es un uuid: nunca se reutiliza el que mandó el navegador.
const storage = multer.diskStorage({
  destination: (req, _file, cb) => {
    const dir = join(PRODUCT_DOC_UPLOAD_DIR, req.uploadVendorSlug);
    mkdirSync(dir, { recursive: true });
    cb(null, dir);
  },
  filename: (_req, _file, cb) => cb(null, `${crypto.randomUUID()}.pdf`),
});

export const productDocUpload = multer({
  storage,
  limits: { fileSize: MAX_PRODUCT_DOCUMENT_BYTES, files: 1 },
  fileFilter: (_req, file, cb) => cb(null, extname(file.originalname).toLowerCase() === ".pdf"),
});
