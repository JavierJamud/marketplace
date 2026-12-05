// Series o códigos por unidad: la misma limpieza que hace el servidor (lib/productUnits.js), para mostrar el conteo mientras se escribe.
const CODE_RE = /^[A-Z0-9][A-Z0-9._/-]{0,79}$/;

export const normalizeSerial = (raw) => String(raw ?? "").trim().toUpperCase().replace(/\s+/g, "");

// Texto pegado (una por línea, o separadas por espacio, coma o punto y coma) -> series únicas, las que no sirven y cuántas se repetían.
export function parseSerials(text) {
  const seen = new Set();
  const codes = [];
  const invalid = [];
  let repeated = 0;
  for (const part of String(text ?? "").split(/[\s,;]+/)) {
    const code = normalizeSerial(part);
    if (!code) continue;
    if (!CODE_RE.test(code)) {
      invalid.push(part.trim().slice(0, 40));
      continue;
    }
    if (seen.has(code)) {
      repeated += 1;
      continue;
    }
    seen.add(code);
    codes.push(code);
  }
  return { codes, invalid, repeated };
}
