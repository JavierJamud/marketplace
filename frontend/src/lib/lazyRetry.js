import { lazy } from "react";

// Igual que lazy(), pero si el archivo de la pantalla no llega (señal débil, o justo cuando se publica una versión nueva) lo
// vuelve a pedir dos veces antes de rendirse. Solo si los tres intentos fallan llega el error a ErrorBoundary, que recarga.
const WAITS_MS = [600, 1500];

export function lazyRetry(factory) {
  return lazy(async () => {
    for (let attempt = 0; ; attempt++) {
      try {
        const module = await factory();
        // Un archivo que no bajó puede llegar como `undefined` en vez de un error: React fallaría al leer su `default`. Se trata
        // como un fallo más (se reintenta y, si sigue, ErrorBoundary recarga la página).
        if (!module || typeof module !== "object") throw new Error("Failed to fetch dynamically imported module: la pantalla no llegó completa");
        return module;
      } catch (err) {
        if (attempt >= WAITS_MS.length) throw err;
        await new Promise((r) => setTimeout(r, WAITS_MS[attempt]));
      }
    }
  });
}
