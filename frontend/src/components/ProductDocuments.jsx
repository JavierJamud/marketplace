import { FileText } from "lucide-react";
import { imgUrl } from "../lib/imgUrl.js";
import { formatFileSize } from "../lib/productDocument.js";

// Documentos PDF del producto en la ficha pública (ficha técnica, manual...). Solo se dibuja la lista: el PDF no se pide hasta
// que el cliente toca "Ver", que lo abre en una pestaña nueva desde donde puede leerlo o descargarlo.
export function ProductDocuments({ documents }) {
  if (!documents?.length) return null;
  return (
    <section aria-label="Documentos del producto" className="mb-5">
      <h2 className="mb-2 text-[13px] font-bold text-on-surface">Documentos</h2>
      <ul className="flex flex-col gap-2">
        {documents.map((d) => (
          <li key={d.id} className="flex items-center gap-3 rounded-xl border border-surface-container-high bg-surface-container-lowest p-2.5">
            <span className="flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-lg bg-error/10 text-error" aria-hidden="true">
              <FileText className="h-5 w-5" />
            </span>
            <span className="min-w-0 flex-1">
              <span className="line-clamp-2 break-words text-[14px] font-bold text-on-surface">{d.title}</span>
              <span className="block text-[12px] text-outline">PDF · {formatFileSize(d.sizeBytes)}</span>
            </span>
            <a
              href={imgUrl(d.url)}
              target="_blank"
              rel="noopener noreferrer"
              aria-label={`Ver ${d.title} (se abre en una pestaña nueva)`}
              className="inline-flex min-h-11 flex-shrink-0 items-center rounded-full bg-primary-container px-4 text-[13px] font-bold text-white hover:opacity-90"
            >
              Ver
            </a>
          </li>
        ))}
      </ul>
    </section>
  );
}
