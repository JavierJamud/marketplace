import { useEffect, useSyncExternalStore } from "react";
import { AlertCircle } from "lucide-react";
import { dismissCenterNotice, getCenterNotice, subscribeCenterNotice } from "../../lib/centerNotice.js";

// Aviso centrado y de cierre automático (lib/centerNotice.js). Está por encima de las ventanas pero no recibe clics, así que no
// estorba lo que hay debajo; tocar la tarjeta lo cierra antes. "success" lleva la marca de verificación dibujándose; con
// "reducir movimiento" aparece ya dibujada.
export function CenterNotice() {
  const notice = useSyncExternalStore(subscribeCenterNotice, getCenterNotice);

  useEffect(() => {
    if (!notice) return undefined;
    const id = setTimeout(dismissCenterNotice, notice.duration);
    return () => clearTimeout(id);
  }, [notice]);

  if (!notice) return null;
  const success = notice.kind === "success";
  return (
    <div className="pointer-events-none fixed inset-0 z-[180] flex items-center justify-center p-5">
      <div
        key={notice.id}
        role={success ? "status" : "alert"}
        aria-live={success ? "polite" : "assertive"}
        onClick={dismissCenterNotice}
        className="pointer-events-auto w-full max-w-[320px] rounded-3xl bg-primary px-6 py-6 text-center text-white shadow-[0_24px_60px_-12px_rgba(14,26,40,0.6)] motion-safe:animate-modal-pop"
      >
        {success ? (
          <span className="mx-auto mb-3 flex h-16 w-16 items-center justify-center rounded-full bg-verified motion-safe:animate-check-pop">
            <svg viewBox="0 0 24 24" className="h-9 w-9" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M5 12.5l4.5 4.5L19 7.5" pathLength="1" strokeDasharray="1" className="motion-safe:animate-check-draw" />
            </svg>
          </span>
        ) : (
          <span className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-secondary-container text-primary">
            <AlertCircle className="h-7 w-7" aria-hidden="true" />
          </span>
        )}
        <p className="text-[17px] font-bold leading-snug">{notice.title}</p>
        {notice.items?.length > 0 && (
          <ul className="mt-2.5 space-y-1.5 text-left text-[14.5px] leading-snug">
            {notice.items.map((item) => (
              <li key={item} className="flex items-start gap-2">
                <span aria-hidden="true" className="mt-[7px] h-1.5 w-1.5 flex-shrink-0 rounded-full bg-secondary-container" />
                <span>{item}</span>
              </li>
            ))}
          </ul>
        )}
        {notice.text && <p className="mt-1.5 text-[14px] leading-snug text-white/80">{notice.text}</p>}
      </div>
    </div>
  );
}
