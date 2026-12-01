// Entiende la respuesta de la tienda a una solicitud de soporte por WhatsApp: "confirm", "reject" o null (no se entendió).
// A propósito sin IA: esto da acceso al panel, así que solo cuenta lo que se reconoce con claridad. Tolera mayúsculas, tildes,
// signos, letras repetidas ("siiii") y errores de escritura (confirmr, rechasar, comfirmar). Ante la duda devuelve null y el
// sistema pide que escriba CONFIRMAR o RECHAZAR; nunca adivina.

const CONFIRM_LONG = ["confirmar", "confirmo", "confirmado", "confirmada", "confirma", "acepto", "aceptar", "aceptado", "permito", "permitir", "permitido", "autorizo", "autorizar", "autorizado", "apruebo", "aprobar", "aprobado", "adelante"];
const REJECT_LONG = ["rechazar", "rechazo", "rechazado", "rechazada", "rechaza", "niego", "negar", "denegar", "deniego", "denegado", "cancelar", "cancelo"];
const CONFIRM_SHORT = new Set(["si", "ok", "okey", "okay", "dale", "vale", "claro", "yes", "sip", "sep"]);
const REJECT_SHORT = new Set(["no", "nop", "nel", "nunca", "tampoco"]);
const NEGATORS = new Set(["no", "nunca", "tampoco", "jamas"]);

// Minúsculas, sin tildes ni símbolos. Una coma o un punto queda como "|": separa ideas ("no, rechazar" no es una negación).
export const strip = (text) =>
  String(text ?? "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    // Una letra repetida tres veces o más ("siiii", "confirmaaar") cuenta como una.
    .replace(/([a-z])\1{2,}/g, "$1")
    .replace(/[,.;:!?¡¿\n]/g, " | ")
    .replace(/[^a-z0-9|\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();

function distance(a, b, limit) {
  if (Math.abs(a.length - b.length) > limit) return limit + 1;
  const prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let last = prev[0];
    prev[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const keep = prev[j];
      prev[j] = Math.min(prev[j] + 1, prev[j - 1] + 1, last + (a[i - 1] === b[j - 1] ? 0 : 1));
      last = keep;
    }
  }
  return prev[b.length];
}

// Palabras largas: un error (5 a 6 letras) o dos (7 o más). Las cortas solo valen exactas.
function nearest(word, list) {
  if (word.length < 5) return false;
  const limit = word.length >= 7 ? 2 : 1;
  return list.some((w) => distance(word, w, limit) <= limit);
}

function classify(word) {
  // "sii", "noo", "okk": las cortas también valen con una letra repetida.
  const single = word.replace(/(.)\1+/g, "$1");
  if (CONFIRM_SHORT.has(word) || (word.length <= 5 && CONFIRM_SHORT.has(single))) return "confirm";
  if (REJECT_SHORT.has(word) || (word.length <= 5 && REJECT_SHORT.has(single))) return "reject";
  if (nearest(word, CONFIRM_LONG)) return "confirm";
  if (nearest(word, REJECT_LONG)) return "reject";
  return null;
}

export function understandSupportReply(text) {
  const raw = String(text ?? "");
  const words = strip(raw).split(" ").filter(Boolean);
  const real = words.filter((w) => w !== "|").length;
  if (real > 8) return null; // una conversación, no una respuesta

  if (real === 0) {
    // Solo un emoji: ✅ y 👍 confirman, ❌ y 👎 rechazan.
    const yes = /[✅👍☑✔]/u.test(raw);
    const no = /[❌👎🚫⛔✖]/u.test(raw);
    return yes === no ? null : yes ? "confirm" : "reject";
  }

  let confirm = false;
  let reject = false;
  let doubleNegative = false;
  for (let i = 0; i < words.length; i++) {
    const kind = classify(words[i]);
    if (!kind) continue;
    // Un "no" en las dos palabras anteriores, sin coma de por medio, lo niega: "no lo permito".
    const negated = NEGATORS.has(words[i - 1]) || (words[i - 1] !== "|" && NEGATORS.has(words[i - 2]));
    if (kind === "confirm") {
      if (negated) reject = true; // "no confirmo", "no lo permito"
      else confirm = true;
    } else if (NEGATORS.has(words[i])) {
      reject = true; // "no" suelto o "nunca"
    } else if (negated) {
      if (NEGATORS.has(words[i - 1])) doubleNegative = true; // "no rechazo": ambiguo
      else reject = true; // "no gracias, rechazar"
    } else {
      reject = true;
    }
  }
  if (doubleNegative || confirm === reject) return null;
  return confirm ? "confirm" : "reject";
}
