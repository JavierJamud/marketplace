import { ImagePlus, MapPin, ShieldCheck, Store } from "lucide-react";

// Pasos para completar una tienda. Los comparten la página "Completa tu tienda", la ventana de configuración de una tienda nueva
// y la revisión del admin. `keys` son las del checklist del servidor (GET /vendors/me/trial), que decide qué está hecho; los
// `id` son también las partes que el equipo puede devolver para corregir (SETUP_SECTIONS en activation.service.js).
export const SETUP_STEPS = [
  { id: "datos", title: "Datos de tu tienda", short: "Datos", icon: Store, keys: ["companyName", "ownerName", "whatsapp", "email", "businessCategoryId", "description"] },
  { id: "logo", title: "Logo", icon: ImagePlus, keys: ["logoUrl"] },
  { id: "zona", title: "Dónde vendes", short: "Zona", icon: MapPin, keys: ["locations"] },
  { id: "identidad", title: "Verificación de identidad", short: "Identidad", icon: ShieldCheck, keys: ["companyAddress", "registrationCountryId", "legalProvinceId", "idDocument", "selfie"] },
];

export const SETUP_SECTION_LABEL = { datos: "Datos de la tienda", logo: "Logo", zona: "Dónde vende", identidad: "Documentos e identidad" };
