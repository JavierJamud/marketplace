// Sonidos del escáner, como la caja de un supermercado: un pitido corto y agudo cuando se lee algo bueno, dos más graves cuando hay
// un aviso (ya estaba en el pedido) y un zumbido bajo cuando algo falla. Un solo AudioContext para toda la página; el navegador solo
// lo deja sonar después de un toque de la persona, por eso se "despierta" con unlockScanSound() al abrir el escáner o tocar un botón.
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

function tone(c, { freq, start = 0, length = 0.09, type = "square", volume = 0.1 }) {
  const osc = c.createOscillator();
  const gain = c.createGain();
  const t0 = c.currentTime + start;
  osc.type = type;
  osc.frequency.value = freq;
  gain.gain.setValueAtTime(0.0001, t0);
  gain.gain.exponentialRampToValueAtTime(volume, t0 + 0.008);
  gain.gain.exponentialRampToValueAtTime(0.0001, t0 + length);
  osc.connect(gain).connect(c.destination);
  osc.start(t0);
  osc.stop(t0 + length + 0.02);
}

const SOUNDS = {
  ok: { tones: [{ freq: 1850, length: 0.085 }], vibrate: 35 },
  warn: { tones: [{ freq: 880, length: 0.07 }, { freq: 880, start: 0.1, length: 0.07 }], vibrate: [30, 50, 30] },
  error: { tones: [{ freq: 190, length: 0.26, type: "sawtooth", volume: 0.13 }], vibrate: 160 },
};

export function playScanSound(kind = "ok") {
  const sound = SOUNDS[kind] ?? SOUNDS.ok;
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
