// Pantalla de la tienda para soporte. Mientras hay un permiso vigente, el navegador de la tienda manda los cambios de su
// pantalla (grabación del DOM con rrweb: no es video) y el admin los reproduce. Solo viven en la memoria del servidor: no se
// guardan en la base y se borran cuando termina el permiso. Si el servidor se reinicia, la tienda manda otra copia completa.
const MAX_BYTES = 8 * 1024 * 1024; // lo guardado por permiso; al pasarse se pide una copia nueva y se descarta lo viejo
const MAX_BATCH_EVENTS = 5000;
const WATCH_MS = 8000; // el admin cuenta como "mirando" si consultó en los últimos segundos
const KEEP_MS = 26 * 60 * 60 * 1000;

const screens = new Map();
const RRWEB_META = 4;
const RRWEB_FULL_SNAPSHOT = 2;

const bytesOf = (events) => events.reduce((n, e) => n + JSON.stringify(e).length, 0);

// Solo objetos con la forma de un evento: lo demás no se guarda.
function cleanEvents(events) {
  if (!Array.isArray(events) || events.length > MAX_BATCH_EVENTS) return null;
  for (const e of events) {
    if (!e || typeof e !== "object" || !Number.isInteger(e.type) || typeof e.timestamp !== "number") return null;
  }
  return events;
}

export function pushScreen(accessId, input) {
  const now = Date.now();
  const prev = screens.get(accessId);
  const watching = prev ? now - prev.watchedAt < WATCH_MS : false;
  const base = { gen: (prev?.gen ?? 0) + 1, events: [], bytes: 0, stream: null, path: input.path ?? null, private: !!input.private, updatedAt: now, watchedAt: prev?.watchedAt ?? 0 };

  if (input.stop) {
    screens.set(accessId, { ...base, state: "stopped" });
    return { watching: false, needSnapshot: false };
  }
  if (input.hidden) {
    screens.set(accessId, { ...base, state: "hidden" });
    return { watching, needSnapshot: false };
  }
  const events = cleanEvents(input.events);
  if (!events) return { error: "Datos de pantalla no válidos." };

  if (input.reset) {
    // Una copia completa empieza con el evento de medidas y trae la foto del documento.
    if (events[0]?.type !== RRWEB_META || !events.some((e) => e.type === RRWEB_FULL_SNAPSHOT)) return { watching, needSnapshot: true };
    const bytes = bytesOf(events);
    if (bytes > MAX_BYTES) return { error: "La pantalla es demasiado grande." };
    screens.set(accessId, { ...base, state: "live", stream: input.stream, events, bytes });
    return { watching, needSnapshot: false };
  }

  if (!prev || prev.state !== "live" || !prev.events.length) return { watching, needSnapshot: true };
  // Otra pestaña de la tienda tiene la pantalla: esta se ignora hasta que pida la suya con una copia completa.
  if (prev.stream !== input.stream) return { watching, needSnapshot: false, ignored: true };
  prev.events.push(...events);
  prev.bytes += bytesOf(events);
  prev.path = input.path ?? prev.path;
  prev.private = !!input.private;
  prev.updatedAt = now;
  return { watching, needSnapshot: prev.bytes > MAX_BYTES };
}

// Lo que el admin todavía no tiene. Si la copia cambió (`gen` distinto), va completa y con reset.
export function readScreen(accessId, { gen = 0, after = 0 } = {}) {
  const s = screens.get(accessId);
  if (!s) return { state: "empty", gen: 0, events: [], next: 0, reset: gen !== 0 };
  s.watchedAt = Date.now();
  const same = gen === s.gen;
  return {
    state: s.state,
    gen: s.gen,
    path: s.path,
    private: !!s.private,
    updatedAt: s.updatedAt,
    reset: !same,
    events: same ? s.events.slice(after) : s.events,
    next: s.events.length,
  };
}

export function screenSummary(accessId) {
  const s = screens.get(accessId);
  if (!s) return { state: "empty", updatedAt: null, watching: false };
  return { state: s.state, updatedAt: s.updatedAt, watching: Date.now() - s.watchedAt < WATCH_MS };
}

export function dropScreen(accessId) {
  screens.delete(accessId);
}

setInterval(() => {
  const limit = Date.now() - KEEP_MS;
  for (const [id, s] of screens) if (s.updatedAt < limit) screens.delete(id);
}, 10 * 60 * 1000).unref();
