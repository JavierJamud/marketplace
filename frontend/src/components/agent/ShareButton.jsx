import { useEffect, useRef, useState } from "react";
import { Check, Copy, Facebook, MessageCircle, Send, Share2 } from "lucide-react";
import toast from "../../lib/toast.jsx";
import { Button } from "../ui/Button.jsx";

// Botón de compartir de los enlaces del agente (llevan su código): en el teléfono abre la hoja del sistema; donde no existe, un menú.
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
export function ShareButton({ url, text, label = "Compartir", variant = "outline", fullOnMobile = false }) {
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
