import { createContext, useContext, useState, useCallback, useEffect, useRef } from "react";
import { useNavigate, useLocation } from "react-router-dom";
import { api, setSessionExpiredHandler } from "../lib/api.js";
import { getBrowserId, getDeviceToken, setDeviceToken } from "../lib/deviceId.js";
import { IdleWarningModal } from "../components/IdleWarningModal.jsx";
import { queryClient, queryPersister } from "../lib/queryClient.js";
import { detachPush, currentPushEndpoint } from "../lib/pwa.js";
import toast from "../lib/toast.jsx";
import { isSupportMode, leaveSupportMode } from "../lib/supportSession.js";

const AuthContext = createContext(null);

const ACCESS_TOKEN_KEY = "accessToken";
const REFRESH_TOKEN_KEY = "refreshToken";
const LAST_ACTIVITY_KEY = "zeudin_last_activity";

// 30 minutos sin actividad cierran la sesión de clientes, tiendas y admin (pedido explícito). A los 25 aparece el aviso
// "¿Sigues ahí?" con 5 minutos de cuenta regresiva; sin el clic en "Sigo aquí", se cierra. El servidor aplica el mismo
// límite por su lado (backend/src/lib/sessionPolicy.js) para una pestaña cerrada o un teléfono apagado.
const IDLE_WARNING_MS = 25 * 60 * 1000;
const IDLE_COUNTDOWN_MS = 5 * 60 * 1000;
const ACTIVITY_EVENTS = ["mousedown", "keydown", "scroll", "touchstart"];
const ACTIVITY_THROTTLE_MS = 15 * 1000; // no escribir en localStorage en cada pixel de scroll

// Bloque 60: un solo lugar para decidir a dónde mandar a alguien que se
// queda sin sesión (logout explícito, inactividad, sincronización entre
// pestañas, refresh fallido) — según en qué panel estaba, NUNCA según qué
// rol tenía (si estaba viendo /vendedor/* como vendedor, vuelve a
// /vendedor/ingresar sin importar qué más sea cierto de la cuenta).
export function loginPathFor(pathname) {
  if (pathname?.startsWith("/vendedor")) return "/vendedor/ingresar";
  if (pathname?.startsWith("/admin")) return "/admin/ingresar";
  // Solo el panel del socio (/socio y /socio/...): /socios/solicitar es una página pública y no debe mandar al login.
  if (pathname === "/socio" || pathname?.startsWith("/socio/")) return "/socio/ingresar";
  // Panel del agente de ventas (/agente y /agente/...): /agentes-de-ventas y /agentes/registro son páginas públicas.
  if (pathname === "/agente" || pathname?.startsWith("/agente/")) return "/agentes/ingresar";
  return "/";
}

// Al cerrarse por inactividad se manda a la pantalla de ingreso de cada uno; el cliente, al ingreso de clientes.
function idleLoginPathFor(pathname) {
  const path = loginPathFor(pathname);
  return path === "/" ? "/cuenta" : path;
}

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);
  const [idleWarningActive, setIdleWarningActive] = useState(false);
  const [idleSecondsLeft, setIdleSecondsLeft] = useState(0);
  const navigate = useNavigate();
  const location = useLocation();

  // Los listeners globales (storage, idle interval) se registran una sola
  // vez — leen el pathname/user más reciente por ref en vez de quedar
  // encerrados con el valor del momento en que se registraron.
  const locationRef = useRef(location);
  locationRef.current = location;
  const userRef = useRef(user);
  userRef.current = user;

  const loadMe = useCallback(async () => {
    const token = isSupportMode || localStorage.getItem(ACCESS_TOKEN_KEY);
    if (!token) {
      setLoading(false);
      return;
    }
    try {
      const { data } = await api.get("/auth/me");
      setUser(data.user);
    } catch {
      if (isSupportMode) return leaveSupportMode({ ended: true });
      localStorage.removeItem(ACCESS_TOKEN_KEY);
      localStorage.removeItem(REFRESH_TOKEN_KEY);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadMe();
  }, [loadMe]);

  // Limpieza local — nunca borra browserId/deviceToken (eso identifica el
  // navegador/"dispositivo de confianza", sobrevive a un logout normal a
  // propósito, ver deviceId.js).
  const clearLocalSession = useCallback(() => {
    localStorage.removeItem(ACCESS_TOKEN_KEY);
    localStorage.removeItem(REFRESH_TOKEN_KEY);
    // Bug real: si esto no se borra acá, un login posterior hereda la marca
    // de tiempo vieja (de la sesión que recién expiró por inactividad) y el
    // primer tick del intervalo de abajo la lee como "ya pasaron 35 min",
    // cerrando la sesión recién creada casi al instante. Cada login vuelve a
    // sellar su propia marca de todos modos (ver login/verifyTwoFactor/
    // verifyRegistration), pero limpiar acá evita que quede flotando entre
    // el cierre y el próximo login.
    localStorage.removeItem(LAST_ACTIVITY_KEY);
    // Bloque 136 (pedido explícito, junto con el caché persistido nuevo —
    // ver queryClient.js): sin esto, el caché de React Query de la cuenta
    // que se acaba de ir (pedidos, mensajes, datos de "/vendors/me", etc.)
    // se quedaría vivo en memoria Y en localStorage, visible un instante
    // (o filtrado del todo si el próximo login falla/tarda) a la PRÓXIMA
    // cuenta que entre en este mismo navegador. Se limpian los 2: el
    // caché en memoria (queryClient.clear()) y la copia en localStorage
    // (queryPersister.removeClient()).
    queryClient.clear();
    queryPersister.removeClient();
    setUser(null);
    setIdleWarningActive(false);
  }, []);

  // Único punto que de verdad "cierra todo" sin que un componente lo pida a
  // mano — expiración por inactividad, refresh fallido (api.js) y
  // sincronización entre pestañas pasan por acá.
  // reason "idle": se cerró por inactividad (lo detectó este navegador o el servidor); se avisa y se manda al ingreso.
  const forceLogout = useCallback(
    (reason) => {
      // Soporte: "cerrar sesión" (también por inactividad) es salir de la tienda; la sesión del admin sigue como estaba.
      if (isSupportMode) return leaveSupportMode();
      const refreshToken = localStorage.getItem(REFRESH_TOKEN_KEY);
      // Se revoca también en el servidor (sin esperar): si no, la sesión quedaría viva hasta que el servidor la venza solo.
      if (refreshToken) api.post("/auth/logout", { refreshToken }).catch(() => {});
      const wasLoggedIn = !!userRef.current;
      clearLocalSession();
      // Solo si estaba usando la cuenta en esta pestaña: quien vuelve al sitio al otro día no es mandado al ingreso.
      if (reason === "idle" && wasLoggedIn) {
        navigate(idleLoginPathFor(locationRef.current.pathname), { replace: true });
        toast.info("Tu sesión se cerró porque pasaron 30 minutos sin actividad. Vuelve a iniciar sesión.");
        return;
      }
      navigate(loginPathFor(locationRef.current.pathname), { replace: true });
    },
    [clearLocalSession, navigate]
  );

  // api.js no es un componente — no puede navegar ni leer el user actual
  // directo, así que se conecta acá una sola vez.
  useEffect(() => {
    setSessionExpiredHandler(forceLogout);
    return () => setSessionExpiredHandler(null);
  }, [forceLogout]);

  // Bloque 60: si otra pestaña de este mismo navegador borra el accessToken
  // (logout, "cerrar en todos los dispositivos", expiración), esta pestaña
  // se entera vía el evento `storage` (el navegador nunca lo dispara en la
  // MISMA pestaña que hizo el cambio, solo en las demás) y se cierra
  // igual — ninguna debe quedar con la vista de adentro sin datos.
  useEffect(() => {
    // Id de la persona dueña de un token de acceso (campo "sub" del JWT), sin verificarlo: solo sirve para saber si otra
    // pestaña entró con una cuenta distinta.
    function tokenOwner(token) {
      try {
        return JSON.parse(atob(token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/"))).sub ?? null;
      } catch {
        return null;
      }
    }
    function onStorage(e) {
      if (isSupportMode || e.key !== ACCESS_TOKEN_KEY) return;
      if (!e.newValue) {
        if (!userRef.current) return;
        clearLocalSession();
        navigate(loginPathFor(locationRef.current.pathname), { replace: true });
        return;
      }
      // Otra pestaña inició sesión. En este navegador hay una sola sesión y todas las pestañas muestran esa cuenta (pedido
      // del dueño): esta pestaña la carga también, aunque estuviera sin sesión o con otra cuenta. Un token renovado de la
      // misma cuenta no cambia nada. Si la cuenta nueva no puede ver la página actual, ProtectedRoute lleva a su ingreso, y
      // el ingreso, con sesión abierta, lleva a su panel (Account.jsx).
      const owner = tokenOwner(e.newValue);
      if (owner && owner === userRef.current?.id) return;
      queryClient.clear();
      setIdleWarningActive(false);
      loadMe();
    }
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, [clearLocalSession, navigate, loadMe]);

  // --- Expiración por inactividad (30 min, con aviso a los 25) para todos los roles ---
  useEffect(() => {
    if (!user) return;

    let lastThrottledWrite = 0;
    function markActivity() {
      const now = Date.now();
      if (now - lastThrottledWrite < ACTIVITY_THROTTLE_MS) return;
      lastThrottledWrite = now;
      localStorage.setItem(LAST_ACTIVITY_KEY, String(now));
    }
    // Actividad ambiente (mover el mouse, hacer scroll) solo cuenta MIENTRAS
    // el aviso todavía no se muestra — pedido explícito: una vez que
    // aparece "¿sigues ahí?", solo el clic en ESE botón reinicia el reloj.
    function onActivity() {
      if (!idleWarningActive) markActivity();
    }
    ACTIVITY_EVENTS.forEach((ev) => window.addEventListener(ev, onActivity, { passive: true }));
    if (!localStorage.getItem(LAST_ACTIVITY_KEY)) markActivity();

    const interval = setInterval(() => {
      const last = Number(localStorage.getItem(LAST_ACTIVITY_KEY) ?? Date.now());
      const idleFor = Date.now() - last;

      if (idleFor >= IDLE_WARNING_MS + IDLE_COUNTDOWN_MS) {
        forceLogout("idle");
        return;
      }
      if (idleFor >= IDLE_WARNING_MS) {
        setIdleWarningActive(true);
        setIdleSecondsLeft(Math.max(0, Math.round((IDLE_WARNING_MS + IDLE_COUNTDOWN_MS - idleFor) / 1000)));
      } else if (idleWarningActive) {
        setIdleWarningActive(false);
      }
    }, 1000);

    return () => {
      ACTIVITY_EVENTS.forEach((ev) => window.removeEventListener(ev, onActivity));
      clearInterval(interval);
    };
  }, [user, idleWarningActive, forceLogout]);

  // Botón "Sigo aquí" del aviso — único gesto que reinicia el reloj mientras
  // el aviso está activo.
  const confirmStillHere = useCallback(() => {
    localStorage.setItem(LAST_ACTIVITY_KEY, String(Date.now()));
    setIdleWarningActive(false);
  }, []);

  // Bloque 76 (pedido explícito, bug real reportado en vivo): `context`
  // ("admin"/"vendor", ausente = /cuenta) le dice al backend qué formulario
  // se usó — así una cuenta admin probando /vendedor/ingresar (o viceversa)
  // se corta ANTES de mandar el código de verificación, en vez de recién
  // después de completarlo (ver auth.controller.js).
  const login = async (email, password, context) => {
    const { data } = await api.post("/auth/login", { email, password, browserId: getBrowserId(), deviceToken: getDeviceToken(), context });
    // Bloque 60: el código de login pasa a ser obligatorio para todos salvo
    // que este navegador ya sea de confianza (ver login() en el backend) —
    // el backend NUNCA emite tokens acá si hace falta, solo avisa que mandó
    // un código. Account.jsx detecta esta forma (sin accessToken) y muestra
    // el paso de "ingresa el código".
    // Bloque 273: `method` es "totp" (app autenticadora, predeterminado si la activó) o "email".
    if (data.requiresTwoFactor) return { requiresTwoFactor: true, email: data.email, twoFactorExpiresAt: data.twoFactorExpiresAt, method: data.method ?? "email", challengeToken: data.challengeToken ?? "" };
    // Bloque 183 (pedido explícito — "el sistema automáticamente detecte
    // que ese usuario no tiene una contraseña válida aún... se le enviará
    // un código"): mismo patrón que requiresTwoFactor de arriba — el
    // backend YA mandó el código de reset en esta misma llamada (reusa
    // forgotPassword/resetPassword, ver login() en auth.controller.js),
    // Account.jsx solo tiene que saltar directo al paso de "ingresa el
    // código" en vez de pedirlo nuevo.
    if (data.requiresPasswordSetup) return { requiresPasswordSetup: true, email: data.email };
    localStorage.setItem(ACCESS_TOKEN_KEY, data.accessToken);
    localStorage.setItem(REFRESH_TOKEN_KEY, data.refreshToken);
    // Toda sesión nueva sella su propia marca de actividad "ahora" — nunca
    // depender de que el bootstrap del efecto de inactividad la escriba
    // (ese solo actúa si la clave no existe para nada, y acá puede existir
    // una vieja de una sesión anterior ya cerrada).
    localStorage.setItem(LAST_ACTIVITY_KEY, String(Date.now()));
    setUser(data.user);
    // GET /settings depende de quién pide (los planes ocultos con detalle solo van a su tienda y al admin): la copia pedida
    // como visitante no sirve para la sesión que empieza.
    queryClient.invalidateQueries({ queryKey: ["site-settings"] });
    return data.user;
  };

  // Segundo paso del login — mismo resultado final que login() (tokens +
  // user), validando el código de 6 dígitos. Además marca este navegador
  // como de confianza por 30 días (deviceToken) para no volver a pedirlo.
  const verifyTwoFactor = async (email, code, context, challengeToken) => {
    const { data } = await api.post("/auth/2fa/verify", { email, code, browserId: getBrowserId(), context, challengeToken: challengeToken || undefined });
    localStorage.setItem(ACCESS_TOKEN_KEY, data.accessToken);
    localStorage.setItem(REFRESH_TOKEN_KEY, data.refreshToken);
    localStorage.setItem(LAST_ACTIVITY_KEY, String(Date.now()));
    setDeviceToken(data.deviceToken);
    setUser(data.user);
    // GET /settings depende de quién pide (los planes ocultos con detalle solo van a su tienda y al admin): la copia pedida
    // como visitante no sirve para la sesión que empieza.
    queryClient.invalidateQueries({ queryKey: ["site-settings"] });
    return data.user;
  };

  // Bloque 59: el registro ya NUNCA crea la cuenta ni emite tokens acá — el
  // backend manda un código de 6 dígitos al correo y solo avisa que lo
  // mandó. Account.jsx detecta `requiresVerification` (misma forma que
  // `requiresTwoFactor` en login()) y muestra el paso de "ingresa el código".
  const register = async (payload) => {
    const { data } = await api.post("/auth/register", payload);
    return { requiresVerification: true, email: data.email, codeExpiresAt: data.codeExpiresAt };
  };

  // Segundo paso del registro — recién acá se crea la cuenta de verdad y se
  // emiten tokens (mismo resultado final que verifyTwoFactor arriba, pero
  // validando el código de confirmación de correo). También marca este
  // navegador como de confianza (ya probó ser dueño del correo, no hace
  // falta pedirle un segundo código de login apenas después). `linkedOrdersCount`
  // le avisa a Account.jsx si había pedidos de invitado con este mismo
  // correo que ya quedaron vinculados a la cuenta recién creada.
  // forStore: registro de una cuenta de vendedor (separada de la de cliente aunque use el mismo correo).
  // forAgent: registro de una cuenta de agente de ventas (tercer lado, aparte de cliente y tienda).
  const verifyRegistration = async (email, code, forStore = false, forAgent = false) => {
    const { data } = await api.post("/auth/verify-registration", { email, code, browserId: getBrowserId(), forStore, forAgent });
    // La contraseña es el último paso: con el correo confirmado el servidor entrega un permiso corto para crearla (completeRegistration).
    if (data.passwordRequired) return { passwordRequired: true, signupToken: data.signupToken };
    return startRegisteredSession(data);
  };

  // Último paso del registro: con el correo ya confirmado, la contraseña crea la cuenta y abre la sesión.
  const completeRegistration = async (signupToken, password) => {
    const { data } = await api.post("/auth/complete-registration", { signupToken, password, browserId: getBrowserId() });
    return startRegisteredSession(data);
  };

  const startRegisteredSession = (data) => {
    localStorage.setItem(ACCESS_TOKEN_KEY, data.accessToken);
    localStorage.setItem(REFRESH_TOKEN_KEY, data.refreshToken);
    localStorage.setItem(LAST_ACTIVITY_KEY, String(Date.now()));
    setDeviceToken(data.deviceToken);
    setUser(data.user);
    // GET /settings depende de quién pide (los planes ocultos con detalle solo van a su tienda y al admin): la copia pedida
    // como visitante no sirve para la sesión que empieza.
    queryClient.invalidateQueries({ queryKey: ["site-settings"] });
    return { user: data.user, linkedOrdersCount: data.linkedOrdersCount ?? 0 };
  };

  // Bloque 60: ahora async — avisa al backend para revocar la sesión de
  // verdad (best-effort, nunca bloquea si falla la llamada) en vez de solo
  // borrar el token del lado del cliente y dejarlo igual de válido en el
  // servidor. Nunca toca browserId/deviceToken — eso es "recordar este
  // dispositivo", sobrevive a un logout normal a propósito.
  // Bug real (cerrar sesión se quedaba trabado varios segundos en el celular): antes esperaba 2 a 4 viajes al servidor
  // seguidos (quitar el aviso push, renovar el token si había vencido, revocar la sesión). Ahora la sesión se borra
  // aquí al instante y el servidor recibe un solo pedido sin esperar: revoca la sesión y quita el aviso push de este
  // dispositivo con el refresh token, que no vence a la hora como el de acceso.
  const logout = async () => {
    if (isSupportMode) return leaveSupportMode();
    const refreshToken = localStorage.getItem(REFRESH_TOKEN_KEY);
    const pushEndpoint = await currentPushEndpoint();
    if (refreshToken) api.post("/auth/logout", { refreshToken, pushEndpoint }, { timeout: 20000 }).catch(() => {});
    clearLocalSession();
  };

  // "Cerrar sesión en todos los dispositivos" (VendorProfile.jsx) — revoca
  // TODAS las sesiones del usuario y borra todos sus dispositivos de
  // confianza del lado del servidor; esta pestaña es uno de esos
  // dispositivos, así que también se limpia acá.
  const logoutAllDevices = async () => {
    await detachPush().catch(() => {});
    await api.post("/auth/logout-all");
    clearLocalSession();
  };

  return (
    <AuthContext.Provider
      value={{
        user,
        loading,
        login,
        verifyTwoFactor,
        register,
        verifyRegistration,
        completeRegistration,
        logout,
        logoutAllDevices,
        // Bloque 71: expuesto para ChangeEmailModal.jsx — confirmar el
        // cambio de correo ya revoca la sesión del lado del servidor (ver
        // confirmMyEmailChange en auth.controller.js), así que acá solo
        // hace falta limpiar el lado del cliente, sin otra llamada HTTP
        // (llamar a logoutAllDevices() de nuevo pegaría contra un endpoint
        // `authenticate` con una sesión que ya quedó revocada, 401 antes de
        // poder limpiar nada).
        clearLocalSession,
        refetch: loadMe,
      }}
    >
      {children}
      {idleWarningActive && <IdleWarningModal secondsLeft={idleSecondsLeft} onConfirm={confirmStillHere} />}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth debe usarse dentro de <AuthProvider>");
  return ctx;
}
