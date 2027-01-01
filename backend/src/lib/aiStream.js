// Lectura de lo que escribe la IA: el texto que va saliendo en vivo y el objeto JSON final de los chats.

// Extrae, mientras llega el JSON del asistente, solo el texto del campo "final"
// ya decodificado, para escribirlo en vivo. Si la respuesta es un pedido de
// herramienta ({"tool":...}) no emite nada.
export function createFinalTextStreamer(onText, key = "final") {
  let buffer = "";
  let started = false;
  let finished = false;
  let pos = 0;
  let pendingEscape = "";
  const START = new RegExp(`"${key}"\\s*:\\s*"`);

  function decodeSlice(raw) {
    let out = "";
    let i = 0;
    const s = pendingEscape + raw;
    pendingEscape = "";
    while (i < s.length) {
      const ch = s[i];
      if (ch === "\\") {
        const next = s[i + 1];
        if (next === undefined) {
          pendingEscape = ch;
          break;
        }
        if (next === "u") {
          if (i + 6 > s.length) {
            pendingEscape = s.slice(i);
            break;
          }
          out += String.fromCharCode(parseInt(s.slice(i + 2, i + 6), 16) || 63);
          i += 6;
          continue;
        }
        out += next === "n" ? "\n" : next === "t" ? "\t" : next;
        i += 2;
        continue;
      }
      if (ch === '"') {
        finished = true;
        break;
      }
      out += ch;
      i++;
    }
    return out;
  }

  return {
    push(piece) {
      if (finished) return;
      buffer += piece;
      if (!started) {
        const m = START.exec(buffer);
        if (!m) return;
        started = true;
        pos = m.index + m[0].length;
      }
      const text = decodeSlice(buffer.slice(pos));
      pos = buffer.length;
      const clean = text.replace(/\*\*/g, "").replace(/\s*—\s*/g, ", ");
      if (clean) onText(clean);
    },
    get started() {
      return started;
    },
  };
}

// Respuesta de los chats de tienda y general, a partir del texto completo.
function extractJsonObject(raw) {
  const start = raw.indexOf("{");
  const end = raw.lastIndexOf("}");
  if (start === -1 || end === -1 || end < start) return raw;
  return raw.slice(start, end + 1);
}

export function parseChatJson(raw) {
  try {
    const p = JSON.parse(extractJsonObject(raw));
    const strings = (v) => (Array.isArray(v) ? v.filter((x) => typeof x === "string") : []);
    return {
      text: String(p.text ?? "").trim(),
      productIds: strings(p.productIds),
      addToCart: Array.isArray(p.addToCart) ? p.addToCart : [],
      removeFromCart: strings(p.removeFromCart),
      reduceCart: Array.isArray(p.reduceCart) ? p.reduceCart.filter((r) => r && typeof r === "object") : [],
      clearCart: p.clearCart === true,
      vendorIds: strings(p.vendorIds),
      showAllStoresButton: p.showAllStoresButton === true,
      suggestedFollowUps: strings(p.suggestedFollowUps),
    };
  } catch {
    return { text: salvageText(raw), productIds: [], addToCart: [], removeFromCart: [], reduceCart: [], clearCart: false, vendorIds: [], showAllStoresButton: false, suggestedFollowUps: [] };
  }
}

// Si la respuesta llegó como un JSON cortado a la mitad (el modelo se quedó sin espacio), el cliente no debe ver llaves ni comillas:
// se rescata el texto que alcanzó a escribir en el campo "text".
function salvageText(raw) {
  const trimmed = String(raw ?? "").trim();
  if (!trimmed.startsWith("{") && !trimmed.startsWith("```")) return raw;
  const m = /"text"\s*:\s*"((?:[^"\\]|\\.)*)/.exec(trimmed);
  if (!m) return "";
  try {
    // Una barra suelta al final (corte justo en un escape) rompería el JSON: se quita antes de decodificar.
    return JSON.parse(`"${m[1].replace(/\\$/, "")}"`).trim();
  } catch {
    return m[1].replace(/\\n/g, " ").replace(/\\"/g, '"').trim();
  }
}

// La palabra JSON tiene que aparecer en los mensajes para poder pedir response_format json_object.
export function buildChatMessages({ systemParts, history, message }) {
  const systemText = systemParts
    .filter((p) => typeof p.text === "string")
    .map((p) => p.text)
    .join("\n\n");
  return [
    { role: "system", content: `${systemText}\n\nResponde siempre en formato JSON, con el objeto exacto descripto arriba.` },
    ...history.map((m) => ({ role: m.role === "model" ? "assistant" : "user", content: m.content })),
    { role: "user", content: message },
  ];
}
