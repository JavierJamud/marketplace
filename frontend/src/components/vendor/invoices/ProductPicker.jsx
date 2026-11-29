import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Check, Plus } from "lucide-react";
import { api } from "../../../lib/api.js";
import { Button } from "../../ui/Button.jsx";
import { SearchBox } from "../../ui/SearchBox.jsx";
import { ListSkeleton } from "../../ui/Skeleton.jsx";
import { useDebouncedSearch } from "../../../lib/useListParams.js";
import { Modal } from "./Modal.jsx";
import { money } from "../../../lib/invoices.js";

// Agregar productos de la tienda a la factura, con el precio y las existencias del punto elegido.
export function ProductPicker({ pointId, onAdd, onClose, added }) {
  const [q, setQ] = useState("");
  const [text, setText] = useDebouncedSearch(q, setQ);
  const { data, isPending, isError, error } = useQuery({
    queryKey: ["invoice-products", pointId ?? "", q],
    queryFn: async () => (await api.get("/vendor-invoices/products", { params: { q: q || undefined, punto: pointId || undefined } })).data,
  });

  return (
    <Modal title="Agregar de mi tienda" onClose={onClose} footer={<Button type="button" onClick={onClose}>Listo</Button>}>
      <SearchBox className="mb-3" value={text} onChange={setText} label="Buscar producto" placeholder="Nombre o código de barras" />
      {isPending && <ListSkeleton />}
      {isError && <p role="alert" className="text-body-md text-error">{error.response?.data?.error ?? "No se pudieron cargar tus productos."}</p>}
      {data && data.products.length === 0 && <p className="py-6 text-center text-body-md text-on-surface-variant">Ningún producto coincide.</p>}
      <ul className="divide-y divide-surface-container-high">
        {data?.products.map((p) => {
          const times = added.filter((id) => id === p.id).length;
          return (
            <li key={p.id} className="flex items-center justify-between gap-3 py-2">
              <span className="min-w-0">
                <span className="block break-words text-[13.5px] font-semibold text-on-surface">{p.name}</span>
                <span className="block text-[12px] text-outline">
                  {money(p.price, p.currency)} · {p.unlimitedStock ? "disponible siempre" : `${p.stock} ${p.stock === 1 ? "unidad" : "unidades"}`}
                </span>
              </span>
              <button type="button" onClick={() => onAdd(p)} aria-label={`Agregar ${p.name}`} className="flex min-h-11 flex-shrink-0 items-center gap-1.5 rounded-full border border-outline-variant px-3.5 text-[12.5px] font-bold text-on-surface hover:border-tertiary-accent">
                {times ? <Check className="h-4 w-4 text-tertiary-accent" aria-hidden="true" /> : <Plus className="h-4 w-4" aria-hidden="true" />}
                {times ? `Agregado (${times})` : "Agregar"}
              </button>
            </li>
          );
        })}
      </ul>
    </Modal>
  );
}
