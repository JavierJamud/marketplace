// Ayudas de las facturas del panel (pantallas en components/vendor/invoices y pages/vendor/VendorInvoice*.jsx).
import { api } from "./api.js";
import { currencyLabel } from "./catalog.js";

export const INVOICES_KEY = ["vendor-invoices"];
export const INVOICE_SETTINGS_KEY = ["vendor-invoice-settings"];
// Los datos de facturación se leen al abrir cada pantalla: un cambio de otra sesión (o del equipo) se ve enseguida.
export const FRESH = { staleTime: 0, refetchOnMount: "always" };

export const money = (n, currency) => `${Number(n).toLocaleString("es-CU", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${currencyLabel(currency)}`;
export const totalsLabel = (totals) => (totals ?? []).map((t) => money(t.total, t.currency)).join(" + ");
// Las fechas de factura se guardan sin hora: se muestran tal cual.
export const dayLabel = (iso) => new Intl.DateTimeFormat("es-ES", { timeZone: "UTC", day: "numeric", month: "short", year: "numeric" }).format(new Date(iso));
export const momentLabel = (iso) => new Intl.DateTimeFormat("es-ES", { timeZone: "America/Havana", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }).format(new Date(iso));
export const todayInCuba = () => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Havana" }).format(new Date());

// "factura_Nombre de la tienda_NUMERO.pdf", igual que el servidor.
export function invoiceFileName(storeName, number) {
  const safe = String(storeName ?? "tienda").replace(/[\\/:*?"<>|\u0000-\u001f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 80) || "tienda";
  return `factura_${safe}${number ? `_${number}` : ""}.pdf`;
}

export const fetchInvoicePdf = async (id, { view = false } = {}) => (await api.get(`/vendor-invoices/${id}/pdf`, { params: view ? { ver: 1 } : {}, responseType: "blob" })).data;

export function saveBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  // Algunos teléfonos tardan en empezar la descarga: la dirección se libera después.
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

export const pdfAsFile = (blob, filename) => new File([blob], filename, { type: "application/pdf" });
export const canShareFile = (file) => {
  try {
    return typeof navigator !== "undefined" && !!navigator.share && !!navigator.canShare?.({ files: [file] });
  } catch {
    return false;
  }
};
