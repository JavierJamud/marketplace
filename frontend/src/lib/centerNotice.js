// Avisos centrados en la pantalla que se cierran solos (components/ui/CenterNotice.jsx): lo que falta para guardar algo y la
// confirmación de que algo se creó. No tapan la pantalla ni piden un clic: se puede seguir escribiendo debajo.
//
//   showCenterNotice({ kind: "missing", title: "Para crear el producto falta:", items: ["Una foto", "El precio"] });
//   showCenterNotice({ kind: "success", title: "¡Producto creado!", text: "Ya está publicado en tu tienda." });
let current = null;
let nextId = 1;
const listeners = new Set();

export function showCenterNotice(notice) {
  // El tiempo de lectura crece con la cantidad de líneas; lo creado se confirma rápido.
  const duration = notice.duration ?? (notice.kind === "success" ? 2800 : Math.min(7000, 2500 + 700 * (notice.items?.length ?? 0)));
  current = { ...notice, id: nextId++, duration };
  listeners.forEach((l) => l());
}

export function dismissCenterNotice() {
  current = null;
  listeners.forEach((l) => l());
}

export function subscribeCenterNotice(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export const getCenterNotice = () => current;
