import { useAuth } from "../context/AuthContext.jsx";
import { panelForRole } from "./accountPanel.js";

// Adónde lleva "entrar a mi tienda": con una sesión de tienda abierta, directo a su panel; si no, a la pantalla de ingreso
// del vendedor.
export function useStoreAccess() {
  const { user } = useAuth();
  const hasStore = user?.role === "VENDOR" || user?.role === "VENDOR_STAFF";
  return hasStore ? { hasStore, to: panelForRole(user.role).href, label: "Ir a mi panel" } : { hasStore, to: "/vendedor/ingresar", label: "Entrar a mi tienda" };
}
