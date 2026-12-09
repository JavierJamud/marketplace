import { useEffect, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { Check, Copy, Facebook, Link2, MessageCircle, Send, Share2, Store, ImageOff } from "lucide-react";
import toast from "../../lib/toast.jsx";
import { api } from "../../lib/api.js";
import { formatPrice } from "../../lib/format.js";
import { Select } from "../../components/ui/Select.jsx";
import { Input } from "../../components/ui/Input.jsx";
import { Button } from "../../components/ui/Button.jsx";
import { ListSkeleton } from "../../components/ui/Skeleton.jsx";

// Inventario de las tiendas que aprobaron al agente, SOLO LECTURA, para compartir. Cada enlace lleva su código (?agente=AG-XXXXXX):
// al abrirlo un cliente, su carrito ya lo trae puesto, y la vista previa del enlace muestra el nombre del agente, su código y el
// logo y el nombre de la tienda (ver og.controller.js).
function imgUrl(path) {
  if (!path) return null;
  return /^https?:\/\//.test(path) ? path : `${api.defaults.baseURL}${path}`;
}

function ShareMenu({ url, text, onClose }) {
  const ref = useRef(null);
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    const away = (e) => ref.current && !ref.current.contains(e.target) && onClose();
    const esc = (e) => e.key === "Escape" && onClose();
    document.addEventListener("mousedown", away);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("mousedown", away);
      document.removeEventListener("keydown", esc);
    };
  }, [onClose]);

  async function copy() {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      toast.error("No se pudo copiar. Mantén presionado el enlace para copiarlo.");
    }
  }
  const enc = encodeURIComponent;
  const item = "flex min-h-10 w-full items-center gap-2.5 rounded-lg px-3 text-left text-[13px] font-semibold text-on-surface hover:bg-surface-container";
  return (
    <div ref={ref} role="menu" className="absolute right-0 top-full z-20 mt-1 w-52 rounded-xl border border-surface-container-high bg-surface-container-lowest p-1 shadow-lg">
      <button type="button" role="menuitem" onClick={copy} className={item}>
        {copied ? <Check className="h-4 w-4 text-verified" aria-hidden="true" /> : <Copy className="h-4 w-4" aria-hidden="true" />} {copied ? "Enlace copiado" : "Copiar enlace"}
      </button>
      <a role="menuitem" href={`https://wa.me/?text=${enc(`${text} ${url}`)}`} target="_blank" rel="noopener noreferrer" className={item}>
        <MessageCircle className="h-4 w-4" aria-hidden="true" /> WhatsApp
      </a>
      <a role="menuitem" href={`https://www.facebook.com/sharer/sharer.php?u=${enc(url)}`} target="_blank" rel="noopener noreferrer" className={item}>
        <Facebook className="h-4 w-4" aria-hidden="true" /> Facebook
      </a>
      <a role="menuitem" href={`https://t.me/share/url?url=${enc(url)}&text=${enc(text)}`} target="_blank" rel="noopener noreferrer" className={item}>
        <Send className="h-4 w-4" aria-hidden="true" /> Telegram
      </a>
    </div>
  );
}

// Un botón: en el teléfono abre la hoja de compartir del sistema; donde no existe, un menú con las redes.
function ShareButton({ url, text, label = "Compartir", variant = "outline", fullOnMobile = false }) {
  const [open, setOpen] = useState(false);
  async function onClick() {
    if (typeof navigator !== "undefined" && navigator.share && window.matchMedia?.("(pointer: coarse)").matches) {
      try {
        await navigator.share({ title: text, text, url });
      } catch {
        /* la persona cerró la hoja */
      }
      return;
    }
    setOpen((v) => !v);
  }
  return (
    <div className={`relative ${fullOnMobile ? "w-full sm:w-auto" : ""}`}>
      <Button size="sm" variant={variant} className={fullOnMobile ? "w-full sm:w-auto" : undefined} onClick={onClick} aria-haspopup="menu" aria-expanded={open}>
        <Share2 className="h-4 w-4" aria-hidden="true" /> {label}
      </Button>
      {open && <ShareMenu url={url} text={text} onClose={() => setOpen(false)} />}
    </div>
  );
}

export default function AgentInventory() {
  const [params, setParams] = useSearchParams();
  const [q, setQ] = useState("");
  const mine = useQuery({ queryKey: ["sales-agent-memberships"], queryFn: async () => (await api.get("/sales-agents/me/memberships")).data.memberships });
  const approved = (mine.data ?? []).filter((m) => m.status === "APPROVED");
  const wanted = params.get("tienda");
  const current = approved.find((m) => m.store.slug === wanted) ?? approved[0] ?? null;

  const inventory = useQuery({
    queryKey: ["sales-agent-inventory", current?.id, q],
    queryFn: async () => (await api.get(`/sales-agents/memberships/${current.id}/products`, { params: { q: q.trim() || undefined } })).data,
    enabled: !!current,
    placeholderData: (prev) => prev,
  });

  const origin = typeof window !== "undefined" ? window.location.origin : "";
  const code = inventory.data?.agent?.code;
  const storeLink = current && code ? `${origin}/tienda/${current.store.slug}?agente=${code}` : "";
  const productLink = (p) => `${origin}/producto/${current.store.slug}/${p.slug}?agente=${code}`;

  if (mine.isLoading) return <ListSkeleton rows={3} />;
  if (approved.length === 0) {
    return (
      <div className="max-w-[760px]">
        <h1 className="font-display text-[22px] font-extrabold tracking-tight text-on-surface">Productos para compartir</h1>
        <p className="mt-3 rounded-xl border border-dashed border-surface-container-high p-6 text-center text-[13.5px] text-on-surface-variant">
          Cuando una tienda te apruebe, aquí verás todos sus productos para compartirlos con tu código. <Link to="/agente/tiendas" className="font-bold text-tertiary-accent underline">Pedir trabajar con una tienda</Link>
        </p>
      </div>
    );
  }

  const logo = imgUrl(current?.store.logoUrl);
  return (
    <div className="max-w-[900px] space-y-4">
      <div>
        <h1 className="font-display text-[22px] font-extrabold tracking-tight text-on-surface">Productos para compartir</h1>
        <p className="mt-0.5 text-[13.5px] text-on-surface-variant">Es solo para ver y compartir. Cada enlace lleva tu código y la vista previa muestra tu nombre, tu código y la tienda.</p>
      </div>

      {inventory.data?.commission && (
        <p className="rounded-xl bg-surface-container px-3 py-2 text-[12.5px] text-on-surface-variant">
          {inventory.data.commission.type === "PERCENT" ? `Esta tienda te paga el ${inventory.data.commission.value} % del precio de cada unidad que vendas.` : `Esta tienda te paga ${inventory.data.commission.value} ${inventory.data.commission.currency} por cada pedido.`}
        </p>
      )}
      <div className="grid gap-3 rounded-xl border border-surface-container-high bg-surface-container-lowest p-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-end">
        <div className="flex min-w-0 items-end gap-3">
          {logo ? <img src={logo} alt="" className="h-10 w-10 flex-shrink-0 rounded-lg border border-surface-container-high object-cover" /> : <div className="flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-lg bg-surface-container text-on-surface-variant"><Store className="h-5 w-5" aria-hidden="true" /></div>}
          <div className="min-w-0 flex-1">
            <Select label="Tienda" value={current.store.slug} onChange={(e) => setParams({ tienda: e.target.value }, { replace: true })}>
              {approved.map((m) => <option key={m.id} value={m.store.slug}>{m.store.name}</option>)}
            </Select>
          </div>
        </div>
        {storeLink && <ShareButton fullOnMobile url={storeLink} text={`${current.store.name}: mira sus productos`} label="Compartir la tienda" variant="primary" />}
      </div>

      <div className="w-full sm:w-72">
        <Input label="Buscar un producto" value={q} onChange={(e) => setQ(e.target.value)} />
      </div>

      {inventory.isLoading ? (
        <ListSkeleton rows={4} />
      ) : (inventory.data?.products ?? []).length === 0 ? (
        <p className="rounded-xl border border-dashed border-surface-container-high p-6 text-center text-[13.5px] text-on-surface-variant">{q ? "Ningún producto coincide." : "Esta tienda todavía no tiene productos publicados."}</p>
      ) : (
        <ul className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-4">
          {inventory.data.products.map((p) => {
            const src = imgUrl(p.image);
            return (
              <li key={p.id} className="flex flex-col overflow-hidden rounded-xl border border-surface-container-high bg-surface-container-lowest">
                <div className="aspect-square bg-surface-container">
                  {src ? <img src={src} alt="" loading="lazy" className="h-full w-full object-cover" /> : <div className="flex h-full w-full items-center justify-center text-outline"><ImageOff className="h-6 w-6" aria-hidden="true" /></div>}
                </div>
                <div className="flex flex-1 flex-col gap-1.5 p-2.5">
                  <p className="line-clamp-2 text-[13px] font-semibold leading-tight text-on-surface">{p.name}</p>
                  <p className="text-[13px] font-bold text-on-surface">
                    {formatPrice(p.price, p.currency)}
                    {p.oldPrice && p.oldPrice > p.price ? <span className="ml-1.5 text-[11.5px] font-normal text-outline line-through">{formatPrice(p.oldPrice, p.currency)}</span> : null}
                  </p>
                  <p className={`text-[11.5px] font-semibold ${!p.inStock ? "text-error" : p.stock !== null && p.stock <= 3 ? "text-[#8a5a00]" : "text-on-surface-variant"}`}>
                    {!p.inStock ? "Agotado" : p.stock === null ? "Disponible siempre" : `Quedan ${p.stock} ${p.stock === 1 ? "unidad" : "unidades"}`}
                  </p>
                  {p.earnPerUnit != null && p.earnPerUnit > 0 && (
                    <p className="rounded-md bg-verified/10 px-1.5 py-1 text-[11.5px] leading-tight text-verified">
                      Ganas <strong>{formatPrice(p.earnPerUnit, p.currency)}</strong> por unidad
                      {p.stock !== 1 ? <span className="block text-[11px] opacity-80">{p.stock !== null && p.stock < 6 ? `Si vendes las ${p.stock}: ${formatPrice(Math.round(p.earnPerUnit * p.stock * 100) / 100, p.currency)}` : `6 unidades: ${formatPrice(Math.round(p.earnPerUnit * 6 * 100) / 100, p.currency)}`}</span> : null}
                    </p>
                  )}
                  <div className="mt-auto pt-1">
                    <ShareButton url={productLink(p)} text={`${p.name} en ${current.store.name}`} />
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
