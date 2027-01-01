// Última barrera antes de enviar un texto a la IA: ZeuDin puede pasarlo a proveedores externos, así que aquí se tapan
// claves, contraseñas, tarjetas, cuentas bancarias y documentos de identidad, los haya escrito quien los haya escrito.

const HIDDEN = "[dato privado]";

function luhn(digits) {
  let sum = 0;
  for (let i = 0; i < digits.length; i++) {
    let n = Number(digits[digits.length - 1 - i]);
    if (i % 2) n = n * 2 > 9 ? n * 2 - 9 : n * 2;
    sum += n;
  }
  return sum % 10 === 0;
}

// Carné cubano: 11 cifras que empiezan por la fecha de nacimiento (AAMMDD). Un teléfono con prefijo también puede tener 11.
function looksLikeCubanId(digits) {
  const month = Number(digits.slice(2, 4));
  const day = Number(digits.slice(4, 6));
  return month >= 1 && month <= 12 && day >= 1 && day <= 31;
}
const PHONE_CUE = /(\+|whats ?app|wa\.me|tel|m[oó]vil|celular|phone|contacto)[^\d]{0,15}$/i;

export function redactForAi(input) {
  return String(input ?? "")
    .replace(/\b(?:zdn_|sk_(?:live|test)_|rk_(?:live|test)_|pk_(?:live|test)_|whsec_|gsk_|nvapi-|AIza|sk-|re_)[\w-]{16,}/g, HIDDEN)
    .replace(/\beyJ[\w-]{8,}\.[\w-]{8,}\.[\w-]{8,}/g, HIDDEN)
    .replace(/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g, HIDDEN)
    // Solo si lo que sigue parece una contraseña de verdad (con cifras): "la contraseña es personal" queda igual.
    .replace(/((?:contraseña|contrasena|password|passwd|pwd)(?:\s+es)?["']?\s*[:=]?\s*["']?)(?=\S*\d)(?=\S*[^\d\s"',.;)])[^\s"',;)]{6,}/gi, `$1${HIDDEN}`)
    .replace(/\b(cvv2?|cvc)\b(\D{0,6})\d{3,4}\b/gi, `$1$2${HIDDEN}`)
    .replace(/(c[oó]digo\s+(?:de\s+)?(?:verificaci[oó]n|confirmaci[oó]n|seguridad|acceso)[^\d\n]{0,20})\d{4,8}\b/gi, `$1${HIDDEN}`)
    .replace(/(?<!\w)\d{4}([ -]?)\d{4}\1\d{4}\1\d{4}(?!\w)/g, HIDDEN)
    .replace(/(?<!\w)(?:\d{4}[ -]\d{6}[ -]\d{5}|\d{15}|\d{17,19})(?!\w)/g, (m) => (luhn(m.replace(/\D/g, "")) ? HIDDEN : m))
    .replace(/\b[A-Z]{2}\d{2}(?: ?\d{4}){3,7}(?: ?\d{1,3})?\b/g, HIDDEN)
    .replace(/(\b(?:cuenta|cta|account)\b[^\d\n+]{0,25})\d(?: ?\d){7,}(?!\w)/gi, `$1${HIDDEN}`)
    .replace(/((?:\bCI\b|\bDNI\b|\bNIT\b|[Cc]arn[eé]t?|[Pp]asaporte|[Ii]dentidad)[^\d\n+]{0,20}?)\b[A-Z]{0,3}\d{6,12}\b/g, `$1${HIDDEN}`)
    .replace(/(?<![\w.])\d{11}(?![\w])/g, (m, offset, whole) => (looksLikeCubanId(m) && !PHONE_CUE.test(whole.slice(Math.max(0, offset - 30), offset)) ? HIDDEN : m));
}

export const redactMessages = (messages) => messages.map((m) => ({ ...m, content: redactForAi(m.content) }));
