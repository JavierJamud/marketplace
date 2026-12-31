import { Package, Star } from "lucide-react";

// Datos de ejemplo del recorrido del panel: cómo se ve cada sección cuando la tienda ya vende. Son inventados, no salen del servidor
// y van siempre bajo el título "Datos de ejemplo", para que nadie los tome por ventas suyas.
const cup = (n) => `${n.toLocaleString("es-CU")} CUP`;

const PRODUCTS = [
  { name: "Café molido, 250 g", price: 1200, stock: 24, sold: 31 },
  { name: "Lámpara recargable LED", price: 4500, stock: 6, sold: 12 },
  { name: "Mochila escolar azul", price: 7800, stock: 3, sold: 9 },
];
const ORDERS = [
  { id: "#1042", who: "Marta R.", what: "2 productos", total: 6900, state: "Nuevo", tone: "bg-secondary-container/40 text-on-surface" },
  { id: "#1041", who: "Yoel P.", what: "1 producto", total: 4500, state: "En camino", tone: "bg-tertiary-accent/10 text-tertiary-accent" },
  { id: "#1040", who: "Dania C.", what: "3 productos", total: 10200, state: "Entregado", tone: "bg-verified/10 text-verified-dark" },
];
const CLIENTS = [
  { who: "Dania C.", orders: 5, spent: 38400, last: "hace 2 días" },
  { who: "Yoel P.", orders: 3, spent: 17100, last: "hace 1 semana" },
  { who: "Marta R.", orders: 1, spent: 6900, last: "hoy" },
];
const REVIEWS = [
  { who: "Dania C.", stars: 5, text: "Llegó el mismo día y bien empacado.", product: "Café molido, 250 g" },
  { who: "Yoel P.", stars: 4, text: "Buena luz, la batería dura toda la noche.", product: "Lámpara recargable LED" },
];
const INVOICES = [
  { id: "F-0018", who: "Dania C.", total: 10200, date: "12 de enero" },
  { id: "F-0017", who: "Yoel P.", total: 4500, date: "11 de enero" },
];

const Rows = ({ children }) => <ul className="divide-y divide-surface-container-high">{children}</ul>;
const Row = ({ children }) => <li className="flex min-h-14 items-center gap-3 py-2.5 text-[13.5px] text-on-surface">{children}</li>;
const Text = ({ title, sub }) => (
  <span className="min-w-0 flex-1">
    <span className="block truncate font-bold">{title}</span>
    <span className="block truncate text-[12.5px] text-on-surface-variant">{sub}</span>
  </span>
);

const OrderRows = () => (
  <Rows>
    {ORDERS.map((o) => (
      <Row key={o.id}>
        <Text title={`${o.id} · ${o.who}`} sub={`${o.what}, ${cup(o.total)}`} />
        <span className={`flex-shrink-0 rounded-full px-2.5 py-1 text-[12px] font-bold ${o.tone}`}>{o.state}</span>
      </Row>
    ))}
  </Rows>
);

const EXAMPLES = {
  "/vendedor": () => (
    <>
      <dl className="mb-2 grid grid-cols-3 gap-3 border-b border-surface-container-high pb-4">
        {[["Ventas de hoy", cup(21600)], ["Pedidos nuevos", "1"], ["Visitas", "148"]].map(([label, value]) => (
          <div key={label} className="min-w-0">
            <dt className="text-[12px] text-on-surface-variant">{label}</dt>
            <dd className="mt-0.5 text-[17px] font-extrabold tabular-nums text-on-surface sm:text-[20px]">{value}</dd>
          </div>
        ))}
      </dl>
      <OrderRows />
    </>
  ),
  "/vendedor/productos": () => (
    <Rows>
      {PRODUCTS.map((p) => (
        <Row key={p.name}>
          <span className="flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-xl bg-surface-container text-on-surface-variant">
            <Package className="h-5 w-5" aria-hidden="true" />
          </span>
          <Text title={p.name} sub={`${cup(p.price)}, ${p.stock} en existencia`} />
          <span className="flex-shrink-0 text-[12.5px] text-on-surface-variant">{p.sold} vendidos</span>
        </Row>
      ))}
    </Rows>
  ),
  "/vendedor/pedidos": OrderRows,
  "/vendedor/clientes": () => (
    <Rows>
      {CLIENTS.map((c) => (
        <Row key={c.who}>
          <Text title={c.who} sub={`${c.orders} ${c.orders === 1 ? "pedido" : "pedidos"}, el último ${c.last}`} />
          <span className="flex-shrink-0 font-bold tabular-nums">{cup(c.spent)}</span>
        </Row>
      ))}
    </Rows>
  ),
  "/vendedor/resenas": () => (
    <Rows>
      {REVIEWS.map((r) => (
        <li key={r.who} className="py-3 text-[13.5px] text-on-surface">
          <span className="flex items-center gap-2">
            <strong>{r.who}</strong>
            <span className="flex" role="img" aria-label={`${r.stars} de 5 estrellas`}>
              {[1, 2, 3, 4, 5].map((n) => (
                <Star key={n} className={`h-3.5 w-3.5 ${n <= r.stars ? "fill-secondary-container text-secondary-container" : "text-outline-variant"}`} aria-hidden="true" />
              ))}
            </span>
          </span>
          <span className="mt-1 block">{r.text}</span>
          <span className="block text-[12.5px] text-on-surface-variant">{r.product}</span>
        </li>
      ))}
    </Rows>
  ),
  "/vendedor/facturas": () => (
    <Rows>
      {INVOICES.map((f) => (
        <Row key={f.id}>
          <Text title={`${f.id} · ${f.who}`} sub={f.date} />
          <span className="flex-shrink-0 font-bold tabular-nums">{cup(f.total)}</span>
        </Row>
      ))}
    </Rows>
  ),
};

export function TourExamples({ path }) {
  const Example = EXAMPLES[path];
  if (!Example) return null;
  return (
    <section className="mt-6 rounded-2xl border border-dashed border-outline-variant bg-surface-container-lowest p-4 sm:p-5" aria-label="Datos de ejemplo">
      <h2 className="text-[14px] font-bold text-on-surface">Datos de ejemplo</h2>
      <p className="mb-3 text-[12.5px] text-on-surface-variant">Así se ve cuando ya vendes. Nada de esto es de tu tienda.</p>
      <Example />
    </section>
  );
}
