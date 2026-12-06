// Roles de la plataforma. Un agente de soporte es una cuenta de rol SUPPORT que el administrador crea: entra por la misma puerta y al
// mismo panel que un administrador (para todo el código es "ADMIN"), pero solo a las secciones de tiendas, pagos, verificaciones,
// pedidos, clientes, reseñas y tickets (middleware/supportScope.js). La base guarda SUPPORT; la sesión y la respuesta al navegador
// llevan role "ADMIN" y adminLevel "SUPPORT". Así ninguna de las comprobaciones de "es administrador" se rompe, y lo que soporte no
// puede hacer se corta en un solo lugar.
export const isStaffRole = (role) => role === "ADMIN" || role === "SUPPORT";
export const effectiveRole = (role) => (role === "SUPPORT" ? "ADMIN" : role);
export const adminLevelOf = (role) => (role === "SUPPORT" ? "SUPPORT" : role === "ADMIN" ? "FULL" : null);
// Para filtros de base de datos: administradores y agentes de soporte.
export const STAFF_ROLES = ["ADMIN", "SUPPORT"];
