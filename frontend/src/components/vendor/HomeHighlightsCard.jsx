import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { ImageOff, TrendingUp } from "lucide-react";
import { api } from "../../lib/api.js";
import { imgUrl } from "../../lib/imgUrl.js";
import { CARD, CardHeader } from "../dashboard/DashboardCard.jsx";

// Productos de la tienda que hoy cumplen para salir en la tarjeta destacada de la portada. Sin ninguno no se muestra nada.
export function HomeHighlightsCard() {
  const { data } = useQuery({ queryKey: ["my-home-highlights"], queryFn: async () => (await api.get("/products/me/highlights")).data.products, staleTime: 5 * 60 * 1000 });
  if (!data?.length) return null;
  return (
    <section className={`${CARD} mb-5 p-5`}>
      <CardHeader icon={TrendingUp} tone="green" title="Pueden salir destacados en la portada" subtitle="En una tarjeta más grande, entre los demás productos" />
      <ul className="mt-3 divide-y divide-surface-container">
        {data.map((p) => (
          <li key={p.productId} className="flex items-center gap-3 py-3 first:pt-0 last:pb-0">
            <div className="flex h-12 w-12 flex-shrink-0 items-center justify-center overflow-hidden rounded-xl bg-surface-container">
              {p.image ? <img src={imgUrl(p.image)} alt="" className="h-full w-full object-cover" /> : <ImageOff className="h-4 w-4 text-outline" aria-hidden="true" />}
            </div>
            <div className="min-w-0 flex-1">
              <p className="break-words text-[13.5px] font-semibold text-on-surface">{p.name}</p>
              <p className="text-[12.5px] text-on-surface-variant">
                <span className="font-bold text-secondary">{p.label}</span>: {p.reason}
              </p>
            </div>
          </li>
        ))}
      </ul>
      <p className="mt-3 text-[12.5px] text-on-surface-variant">
        Se turnan con los de otras tiendas y salen como mucho tres de cada tienda a la vez. Mantén su foto, descripción y existencias al día.
      </p>
      <Link to="/vendedor/productos" className="mt-1 inline-flex min-h-11 items-center text-[13px] font-bold text-tertiary-accent underline">
        Ver mis productos
      </Link>
    </section>
  );
}
