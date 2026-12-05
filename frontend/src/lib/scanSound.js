// Sonidos del escáner. Tres situaciones, tres sonidos que no se confunden:
//   ok    una lectura buena: un "bip" corto y limpio, como la caja de una tienda.
//   dup   algo que ya estaba agregado: suena a error (más grave, dos golpes), no a éxito.
//   error el código no existe o no se puede usar: un zumbido bajo y más largo.
// Cada sonido se sintetiza (no hay archivos que descargar). Un solo AudioContext para toda la página; el navegador solo lo deja sonar
// después de un toque de la persona, por eso se "despierta" con unlockScanSound() al abrir el escáner o tocar un botón.
let ctx = null;

function context() {
  if (ctx) return ctx;
  try {
    const AC = window.AudioContext || window.webkitAudioContext;
    ctx = AC ? new AC() : null;
  } catch {
    ctx = null;
  }
  return ctx;
}

export function unlockScanSound() {
  const c = context();
  if (c?.state === "suspended") c.resume().catch(() => {});
}

// freqEnd: el tono se desliza de freq a freqEnd durante su duración.
function tone(c, { freq, freqEnd, start = 0, length = 0.09, type = "sine", volume = 0.12 }) {
  const osc = c.createOscillator();
  const gain = c.createGain();
  const t0 = c.currentTime + start;
  osc.type = type;
  osc.frequency.setValueAtTime(freq, t0);
  if (freqEnd) osc.frequency.exponentialRampToValueAtTime(freqEnd, t0 + length);
  gain.gain.setValueAtTime(0.0001, t0);
  gain.gain.exponentialRampToValueAtTime(volume, t0 + 0.008);
  gain.gain.exponentialRampToValueAtTime(0.0001, t0 + length);
  osc.connect(gain).connect(c.destination);
  osc.start(t0);
  osc.stop(t0 + length + 0.02);
}

// Catálogo: `label` es como se llama al probarlos. El elegido de cada grupo está en CHOSEN.
export const SOUND_PRESETS = {
  ok: {
    clasica: { label: "Caja clásica", vibrate: 35, tones: [{ freq: 1850, length: 0.085, type: "square", volume: 0.09 }] },
    doble: { label: "Doble bip ascendente", vibrate: 35, tones: [{ freq: 1318, length: 0.06 }, { freq: 1760, start: 0.07, length: 0.09 }] },
    campana: { label: "Campanita de cristal", vibrate: 30, tones: [{ freq: 1568, length: 0.3 }, { freq: 3136, length: 0.14, volume: 0.04 }] },
    pop: { label: "Pop suave", vibrate: 30, tones: [{ freq: 700, freqEnd: 1500, length: 0.1 }] },
    contactless: { label: "Pago sin contacto", vibrate: 35, tones: [{ freq: 1047, length: 0.06 }, { freq: 1319, start: 0.065, length: 0.06 }, { freq: 1568, start: 0.13, length: 0.1 }] },
    laser: { label: "Láser de supermercado", vibrate: 35, tones: [{ freq: 2600, freqEnd: 2000, length: 0.09, type: "triangle", volume: 0.14 }] },
    marimba: { label: "Marimba", vibrate: 30, tones: [{ freq: 1175, length: 0.17, volume: 0.14 }, { freq: 2350, length: 0.08, volume: 0.04 }] },
    clic: { label: "Clic digital", vibrate: 25, tones: [{ freq: 3000, length: 0.025, type: "square", volume: 0.05 }, { freq: 1400, start: 0.012, length: 0.07 }] },
  },
  dup: {
    grave2: { label: "Dos golpes graves", vibrate: [40, 60, 40], tones: [{ freq: 520, length: 0.1, type: "triangle", volume: 0.16 }, { freq: 520, start: 0.15, length: 0.1, type: "triangle", volume: 0.16 }] },
    descenso: { label: "Descenso", vibrate: [40, 60, 40], tones: [{ freq: 700, freqEnd: 380, length: 0.24, volume: 0.16 }] },
    buzz2: { label: "Doble zumbido", vibrate: [50, 60, 50], tones: [{ freq: 240, length: 0.1, type: "sawtooth", volume: 0.12 }, { freq: 240, start: 0.15, length: 0.1, type: "sawtooth", volume: 0.12 }] },
    triple: { label: "Tres pitidos secos", vibrate: [30, 40, 30, 40, 30], tones: [0, 0.09, 0.18].map((s) => ({ freq: 900, start: s, length: 0.05, type: "square", volume: 0.07 })) },
  },
  error: {
    zumbido: { label: "Zumbido largo", vibrate: 160, tones: [{ freq: 190, length: 0.26, type: "sawtooth", volume: 0.13 }] },
    fallo: { label: "Fallo descendente", vibrate: 160, tones: [{ freq: 420, freqEnd: 160, length: 0.3, type: "square", volume: 0.1 }] },
    buzzer: { label: "Buzzer de concurso", vibrate: 180, tones: [{ freq: 140, length: 0.32, type: "square", volume: 0.12 }] },
    uhoh: { label: "Uh-oh", vibrate: [60, 40, 90], tones: [{ freq: 520, length: 0.12, type: "triangle", volume: 0.16 }, { freq: 390, start: 0.14, length: 0.2, type: "triangle", volume: 0.16 }] },
  },
};

// Los sonidos que usa la plataforma hoy.
const CHOSEN = { ok: "doble", dup: "buzz2", error: "fallo" };

// "warn" se conserva por compatibilidad: es lo mismo que "dup".
export function playScanSound(kind = "ok", preset) {
  const group = kind === "warn" ? "dup" : SOUND_PRESETS[kind] ? kind : "ok";
  const sound = SOUND_PRESETS[group][preset ?? CHOSEN[group]] ?? SOUND_PRESETS[group][CHOSEN[group]];
  try {
    navigator.vibrate?.(sound.vibrate);
  } catch {
    /* sin vibración */
  }
  const c = context();
  if (!c) return;
  try {
    if (c.state === "suspended") c.resume().catch(() => {});
    for (const t of sound.tones) tone(c, t);
  } catch {
    /* sin sonido */
  }
}
