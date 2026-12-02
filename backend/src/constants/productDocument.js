// Tipos de documento que una tienda puede adjuntar a un producto (PDF). El cliente ve el nombre; el tipo decide el nombre por
// defecto. "OTRO" obliga a escribir el nombre. Copia en frontend/src/lib/productDocument.js.
export const PRODUCT_DOCUMENT_KINDS = [
  { id: "FICHA_TECNICA", label: "Ficha técnica" },
  { id: "MANUAL", label: "Manual de usuario" },
  { id: "INSTALACION", label: "Guía de instalación" },
  { id: "GARANTIA", label: "Garantía" },
  { id: "CERTIFICADO", label: "Certificado" },
  { id: "CATALOGO", label: "Catálogo" },
  { id: "OTRO", label: "Otro documento" },
];
export const PRODUCT_DOCUMENT_KIND_IDS = PRODUCT_DOCUMENT_KINDS.map((k) => k.id);
export const productDocumentLabel = (id) => PRODUCT_DOCUMENT_KINDS.find((k) => k.id === id)?.label ?? "Documento";
export const MAX_PRODUCT_DOCUMENTS = 5;
export const MAX_PRODUCT_DOCUMENT_BYTES = 10 * 1024 * 1024;
