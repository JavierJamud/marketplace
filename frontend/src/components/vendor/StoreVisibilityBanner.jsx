import { Link } from "react-router-dom";
import { EyeOff } from "lucide-react";

// Con cero productos a la vista la tienda no se muestra a los clientes (también si la tienda borra todos). Lo dice claro: la
// tienda ya existe y el producto no es parte de su configuración.
export function StoreVisibilityBanner({ vendor }) {
  const catalog = vendor?.catalog;
  if (!catalog || catalog.visible > 0 || vendor.isBlocked || vendor.status !== "ACTIVE") return null;
  const empty = catalog.total === 0;
  return (
    <section aria-label="Visibilidad de tu tienda" className="mb-5 flex flex-col gap-4 rounded-2xl border border-secondary/30 bg-surface-container-lowest p-4 sm:flex-row sm:items-center sm:justify-between sm:p-5">
      <div className="flex min-w-0 items-start gap-3.5">
        <span className="flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-xl bg-secondary-container/25 text-secondary">
          <EyeOff className="h-5 w-5" aria-hidden="true" />
        </span>
        <div className="min-w-0">
          <h2 className="font-display text-[17px] font-extrabold leading-tight text-on-surface">
            {empty ? "Tu tienda ya está creada, pero tus clientes todavía no la ven" : "Ahora mismo tus clientes no ven tu tienda"}
          </h2>
          <p className="mt-1 text-[13px] text-on-surface-variant">
            {empty
              ? "Se muestra sola cuando publiques al menos un producto. Si algún día te quedas sin productos publicados, deja de verse hasta que publiques otro."
              : `Ninguno de tus productos está a la vista en ella. Necesitas al menos uno activo y dentro de tu plan${vendor.isRestaurant ? (vendor.menuPublic === false ? ", que no sea del menú (lo tienes oculto en Configuración)" : ", que no sea «Solo para la mesa»") : ""}.`}
          </p>
        </div>
      </div>
      <Link
        to={empty ? "/vendedor/productos?nuevo=1" : "/vendedor/productos"}
        className="flex min-h-11 flex-shrink-0 items-center justify-center rounded-xl bg-secondary-container px-5 text-[13.5px] font-bold text-on-secondary-container hover:brightness-95 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
      >
        {empty ? "Publicar un producto" : "Revisar mis productos"}
      </Link>
    </section>
  );
}
