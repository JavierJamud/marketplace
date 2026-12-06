// Número de cuenta o tarjeta de quien pagó en CUP: en los listados del admin solo se ve el final; el número completo se pide con un
// botón y cada vez que se pide queda en el registro de actividad (controllers/adminPayerAccount.controller.js).
export function maskAccount(value) {
  const digits = String(value ?? "").replace(/\s+/g, "");
  if (!digits) return null;
  if (digits.length <= 4) return "••••";
  return `•••• ${digits.slice(-4)}`;
}

// Devuelve la copia del pago/solicitud con el número enmascarado y la marca para que la pantalla muestre el botón "Ver completo".
export function withMaskedAccount(row) {
  if (!row) return row;
  return { ...row, payerAccountNumber: maskAccount(row.payerAccountNumber), payerAccountMasked: Boolean(row.payerAccountNumber) };
}
