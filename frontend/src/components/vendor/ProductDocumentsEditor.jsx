import { useRef, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { FileText, X } from "lucide-react";
import { api } from "../../lib/api.js";
import toast from "../../lib/toast.jsx";
import { Select } from "../ui/Select.jsx";
import { MAX_PRODUCT_DOCUMENTS, PRODUCT_DOCUMENT_KINDS, documentFileProblem, documentFormData, formatFileSize, productDocumentLabel } from "../../lib/productDocument.js";

const SECTION_BOX = "rounded-xl border border-surface-container-high bg-surface-container/30 p-4";

// Documentos PDF del producto en el formulario de la tienda. Con el producto ya creado cada PDF se sube al agregarlo; con uno
// nuevo quedan en `pendingDocs` y el formulario los sube justo después de crearlo.
export function ProductDocumentsEditor({ savedProduct, setSavedProduct, pendingDocs, setPendingDocs }) {
  const queryClient = useQueryClient();
  const fileRef = useRef(null);
  const [kind, setKind] = useState("FICHA_TECNICA");
  const [title, setTitle] = useState("");
  const [file, setFile] = useState(null);
  const [confirmId, setConfirmId] = useState(null);

  const docs = savedProduct ? savedProduct.documents ?? [] : pendingDocs;
  const full = docs.length >= MAX_PRODUCT_DOCUMENTS;
  const needsName = kind === "OTRO" && !title.trim();

  const upload = useMutation({
    mutationFn: async (draft) => (await api.post(`/products/${savedProduct.id}/documents`, documentFormData(draft), { headers: { "Content-Type": "multipart/form-data" } })).data,
    onSuccess: (data) => {
      setSavedProduct((p) => ({ ...p, documents: [...(p.documents ?? []), data.document] }));
      queryClient.invalidateQueries({ queryKey: ["my-products"] });
      toast.success("Documento agregado.");
      reset();
    },
    onError: (err) => toast.error(err.response?.data?.error ?? "No se pudo subir el documento."),
  });

  const remove = useMutation({
    mutationFn: async (docId) => (await api.delete(`/products/${savedProduct.id}/documents/${docId}`)).data,
    onSuccess: (_d, docId) => {
      setSavedProduct((p) => ({ ...p, documents: (p.documents ?? []).filter((d) => d.id !== docId) }));
      queryClient.invalidateQueries({ queryKey: ["my-products"] });
      setConfirmId(null);
    },
    onError: (err) => {
      toast.error(err.response?.data?.error ?? "No se pudo quitar el documento.");
      setConfirmId(null);
    },
  });

  function reset() {
    setFile(null);
    setTitle("");
    setKind("FICHA_TECNICA");
    if (fileRef.current) fileRef.current.value = "";
  }

  function add() {
    const problem = documentFileProblem(file);
    if (problem) return toast.warning(problem);
    if (needsName) return toast.warning("Escribe el nombre del documento.");
    const draft = { file, kind, title: title.trim() };
    if (savedProduct) return upload.mutate(draft);
    setPendingDocs((list) => [...list, { ...draft, key: `${Date.now()}-${list.length}` }]);
    reset();
  }

  return (
    <div id="producto-documentos" className={SECTION_BOX}>
      <span className="mb-1 block text-[13px] font-bold text-on-surface">Documentos del producto (opcional)</span>
      <p className="mb-3 text-label-sm text-outline">
        Ficha técnica, manual de usuario, garantía… en PDF de hasta 10 MB. Tus clientes los abren desde la página del producto, sin que la ralenticen.
      </p>

      {docs.length > 0 && (
        <ul className="mb-3 flex flex-col gap-2">
          {docs.map((d) => {
            const id = d.id ?? d.key;
            return (
              <li key={id} className="flex items-center gap-2.5 rounded-lg border border-surface-container-high bg-surface-container-lowest px-2.5 py-2">
                <FileText className="h-5 w-5 flex-shrink-0 text-error" aria-hidden="true" />
                <span className="min-w-0 flex-1">
                  <span className="line-clamp-2 break-words text-[13.5px] font-bold text-on-surface">{d.title || productDocumentLabel(d.kind)}</span>
                  <span className="block text-[11.5px] text-outline">
                    {productDocumentLabel(d.kind)} · {formatFileSize(d.sizeBytes ?? d.file?.size)}
                    {!savedProduct && " · se sube al crear el producto"}
                  </span>
                </span>
                {savedProduct && confirmId === id ? (
                  <span className="flex flex-shrink-0 items-center gap-1.5 text-[12.5px]">
                    <button type="button" onClick={() => remove.mutate(id)} disabled={remove.isPending} className="min-h-11 rounded-md px-2.5 font-bold text-error">
                      Quitar
                    </button>
                    <button type="button" onClick={() => setConfirmId(null)} className="min-h-11 rounded-md px-2.5 font-bold text-on-surface-variant">
                      No
                    </button>
                  </span>
                ) : (
                  <button
                    type="button"
                    onClick={() => (savedProduct ? setConfirmId(id) : setPendingDocs((list) => list.filter((x) => x.key !== id)))}
                    aria-label={`Quitar ${d.title || productDocumentLabel(d.kind)}`}
                    className="flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-full text-on-surface-variant hover:bg-surface-container"
                  >
                    <X className="h-4 w-4" />
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      )}

      {full ? (
        <p className="text-label-sm text-outline">Llegaste al máximo de {MAX_PRODUCT_DOCUMENTS} documentos. Quita uno para agregar otro.</p>
      ) : (
        <div className="flex flex-col gap-2.5">
          <Select label="Tipo de documento" value={kind} onChange={(e) => setKind(e.target.value)}>
            {PRODUCT_DOCUMENT_KINDS.map((k) => (
              <option key={k.id} value={k.id}>
                {k.label}
              </option>
            ))}
          </Select>
          <label className="block">
            <span className="mb-1 block text-label-md text-on-surface-variant">
              Nombre que verá el cliente{kind === "OTRO" ? <span className="text-error"> *</span> : " (opcional)"}
            </span>
            <input
              value={title}
              maxLength={80}
              onChange={(e) => setTitle(e.target.value)}
              placeholder={kind === "OTRO" ? "Ej: Ficha de seguridad" : `Ej: ${productDocumentLabel(kind)} del inversor 5 kW`}
              className="h-11 w-full rounded border border-outline-variant bg-surface-container-lowest px-3 text-[13.5px] outline-none focus:border-primary-container"
            />
          </label>
          <label className="block">
            <span className="mb-1 block text-label-md text-on-surface-variant">Archivo PDF</span>
            <input
              ref={fileRef}
              type="file"
              accept="application/pdf,.pdf"
              onChange={(e) => setFile(e.target.files?.[0] ?? null)}
              className="block w-full text-[13px] text-on-surface-variant file:mr-3 file:min-h-11 file:rounded-full file:border-0 file:bg-surface-container file:px-4 file:text-[13px] file:font-bold file:text-on-surface"
            />
          </label>
          <button
            type="button"
            onClick={add}
            disabled={upload.isPending || !file}
            className="min-h-11 self-start rounded-full border border-outline-variant px-4 text-[13px] font-bold text-on-surface-variant hover:bg-surface-container disabled:opacity-50"
          >
            {upload.isPending ? "Subiendo..." : "Agregar documento"}
          </button>
        </div>
      )}
    </div>
  );
}
