// Tipos de documento PDF de un producto. Copia de backend/src/constants/productDocument.js: si cambia uno, cambia el otro.
export const PRODUCT_DOCUMENT_KINDS = [
  { id: "FICHA_TECNICA", label: "Ficha técnica" },
  { id: "MANUAL", label: "Manual de usuario" },
  { id: "INSTALACION", label: "Guía de instalación" },
  { id: "GARANTIA", label: "Garantía" },
  { id: "CERTIFICADO", label: "Certificado" },
  { id: "CATALOGO", label: "Catálogo" },
  { id: "OTRO", label: "Otro documento" },
];
export const MAX_PRODUCT_DOCUMENTS = 5;
export const MAX_PRODUCT_DOCUMENT_BYTES = 10 * 1024 * 1024;

export const productDocumentLabel = (id) => PRODUCT_DOCUMENT_KINDS.find((k) => k.id === id)?.label ?? "Documento";

export function formatFileSize(bytes) {
  const n = Number(bytes) || 0;
  if (n >= 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(1).replace(".", ",")} MB`;
  return `${Math.max(1, Math.round(n / 1024))} KB`;
}

// Mensaje si el archivo no sirve, o null. El servidor vuelve a comprobarlo; esto solo ahorra la subida.
export function documentFileProblem(file) {
  if (!file) return "Elige un archivo PDF.";
  if (!/\.pdf$/i.test(file.name)) return "El documento tiene que ser un PDF.";
  if (file.size > MAX_PRODUCT_DOCUMENT_BYTES) return "El PDF pesa más de 10 MB. Comprímelo y vuelve a subirlo.";
  return null;
}

// Cuerpo multipart de un documento (el archivo va en "file").
export function documentFormData({ file, kind, title }) {
  const body = new FormData();
  body.append("kind", kind);
  body.append("title", title ?? "");
  body.append("file", file);
  return body;
}
