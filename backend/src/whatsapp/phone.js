// Los teléfonos se guardan en formato internacional ("+5355512345"). Para comparar y para WhatsApp solo importan los dígitos.
export function digitsOf(phone) {
  return String(phone ?? "").replace(/\D/g, "");
}

export function normalizePhone(phone) {
  const digits = digitsOf(phone);
  return digits.length >= 8 && digits.length <= 15 ? `+${digits}` : null;
}

export function samePhone(a, b) {
  const x = digitsOf(a);
  return x.length >= 8 && x === digitsOf(b);
}

// WhatsApp escribe algunos números con un dígito de más que la gente no marca: México +52 1 ... y Argentina +54 9 ... Sin
// quitarlo, el mensaje de la persona parecía venir de otro número.
export function whatsappDigits(phone) {
  const d = digitsOf(phone);
  if (d.length === 13 && d.startsWith("521")) return `52${d.slice(3)}`;
  if (d.length === 13 && d.startsWith("549")) return `54${d.slice(3)}`;
  return d;
}

export function sameWhatsappPhone(a, b) {
  const x = whatsappDigits(a);
  return x.length >= 8 && x === whatsappDigits(b);
}

// Las formas en que puede estar guardado un mismo número (como llega de WhatsApp y como lo escribe la persona).
export function phoneVariants(phone) {
  return [...new Set([normalizePhone(phone), normalizePhone(whatsappDigits(phone))].filter(Boolean))];
}
