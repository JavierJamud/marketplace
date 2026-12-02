import { createContext, useContext, useState, useCallback, useEffect, useRef } from "react";
import { useLocation } from "react-router-dom";
import toast from "../lib/toast.jsx";
import { api } from "../lib/api.js";
import { useAuth } from "./AuthContext.jsx";
import { resolveUnitPrice } from "../lib/pricing.js";
import { atPoint, canMoveAll, pickPoint, pointMeta, slimOptions } from "../lib/cartPoints.js";
import { reportCartPresence } from "../lib/cartPresence.js";
import { validateDiscount } from "../lib/discounts.js";

// Regla de negocio clave: el carrito pertenece a UN SOLO vendedor a la vez.
// Si el cliente agrega un producto de otra tienda, se muestra un conflicto
// (CartConflictModal) que ofrece vaciar el carrito actual primero.
// Persistido en localStorage para que sobreviva a un refresh de página.
const CartContext = createContext(null);
const STORAGE_KEY = "zeudin_cart";

// Bloque 143 (pedido explícito — corrige el criterio del Bloque 140: "a
// los productos se le pueda agregar más de 99 unidades, el monto a
// agregar es ilimitado dependiendo del stock del producto"): el Bloque 140
// diagnosticó mal el bug real (captura de un carrito con ~2147483671
// unidades) — asumió que un `stock` faltante era un descuido y agregó un
// techo DURO de 99 para TODOS los productos. Pero el producto de esa
// captura (Champú, `unlimitedStock:true`) SIEMPRE estuvo pensado para no
// tener techo — `AddToCartControl.jsx`/`Product.jsx`/`StoreChatWidget.jsx`
// ya mandaban `stock:null` a propósito para señalar justo eso ("`null`
// (no un número) le dice a CartContext que no hay techo real que
// respetar" — comentario que ya estaba ahí desde antes). Con `??`, `null`
// dispara el fallback igual que `undefined` — el Bloque 140 reemplazó ese
// `?? Infinity` (correcto, respeta el sentinel) por `?? MAX_CART_QUANTITY`,
// rompiendo la función real de "disponible siempre" para CUALQUIER
// producto ilimitado, no solo para el caso roto. `resolveStockCap` es el
// único lugar que decide el techo real, ahora sí correcto: `null` (el
// sentinel real) = sin techo; cualquier otro valor no-numérico (bug de
// verdad, no una decisión del vendedor) = 0, nunca "sin límite" por
// accidente — el techo real de un producto CON stock sigue siendo su
// stock real (puede ser mayor a 99 sin problema, ej. una tienda que vende
// 500 unidades de algo).
function resolveStockCap(stock) {
  if (stock === null) return Infinity;
  const n = Number(stock);
  return Number.isFinite(n) && n >= 0 ? n : 0;
}

function vendorMeta(product) {
  return {
    vendorId: product.vendorId,
    vendorName: product.vendorName,
    vendorSlug: product.vendorSlug,
    vendorColor: product.vendorColor,
    vendorVerified: product.vendorVerified,
    vendorWhatsapp: product.vendorWhatsapp,
  };
}

// Línea nueva del carrito a partir del producto que mandan las tarjetas, la ficha o el chat. Con punto de venta, el precio y
// las existencias son los de ese punto.
function newLine(product, quantity, selectedOptions, option) {
  const line = {
    productId: product.id,
    name: product.name,
    // Bloque 147: foto y enlace de la ficha, tal como llegan de cada punto de entrada.
    image: product.image ?? null,
    slug: product.slug ?? null,
    price: product.price,
    priceTiers: product.priceTiers ?? [],
    currency: product.currency ?? "CUP",
    size: product.size ?? null,
    stock: product.stock,
    selectedOptions,
    ...(option ? { salePoints: slimOptions(product.salePoints) } : {}),
  };
  const priced = option ? atPoint(line, option) : line;
  return { ...priced, quantity: Math.max(1, Math.min(quantity, resolveStockCap(priced.stock))) };
}

const EMPTY_STORED = { vendor: {}, items: [], discount: null, ownerId: null };

function readStored() {
  try {
    const parsed = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "null");
    if (!parsed || typeof parsed !== "object") return EMPTY_STORED;
    // Bloque 140/143: auto-cura una cantidad guardada que no sea un número
    // válido (NaN, negativa, etc. — un carrito de verdad corrupto) contra
    // el techo REAL del producto (resolveStockCap: sin techo si es
    // ilimitado, su stock real si no) — nunca contra un techo arbitrario.
    const items = Array.isArray(parsed.items)
      ? parsed.items.map((i) => ({
          ...i,
          quantity: Math.max(1, Math.min(Number(i.quantity) || 1, resolveStockCap(i.stock))),
        }))
      : [];
    // Un descuento guardado antes de que los códigos tuvieran moneda se descarta: no se sabe a qué productos aplica.
    return {
      vendor: parsed.vendor ?? {},
      items,
      discount: parsed.discount?.currency ? parsed.discount : null,
      ownerId: typeof parsed.ownerId === "string" ? parsed.ownerId : null,
    };
  } catch {
    return EMPTY_STORED;
  }
}

export function CartProvider({ children }) {
  const initial = readStored();
  const [vendor, setVendor] = useState(initial.vendor);
  const [items, setItems] = useState(initial.items); // { productId, name, price, quantity, selectedOptions }
  const [pendingConflict, setPendingConflict] = useState(null);
  // Producto de una tienda con varios puntos de venta: falta saber de cuál lo quiere el cliente (SalePointChoiceModal).
  const [pendingPoint, setPendingPoint] = useState(null);
  // Bloque 52: código de descuento aplicado a ESTE carrito (siempre de la
  // tienda vigente — el carrito es de un solo vendedor). { code, type,
  // value, amount } tal cual lo devuelve POST /discount-codes/validate — se
  // revalida igual server-side al confirmar el pedido (ver Checkout.jsx),
  // esto es solo lo que se muestra mientras se arma la compra.
  const [discount, setDiscount] = useState(initial.discount ?? null);
  // Contador que se incrementa en cada agregado exitoso (no en conflicto ni
  // en cambios de cantidad desde el carrito). El Header lo usa como "key"
  // para reiniciar la animación del ícono sin necesitar un timer propio.
  const [bump, setBump] = useState(0);
  // Mini-carrito: el ícono del Header abre este panel encima de la página
  // actual en vez de navegar a /carrito — solo "Continuar al checkout" (o
  // "Ver carrito completo") cambia de página de verdad. /carrito sigue
  // existiendo como página completa aparte (link directo, compartir, etc.).
  const [isDrawerOpen, setIsDrawerOpen] = useState(false);
  const openCart = useCallback(() => setIsDrawerOpen(true), []);
  const closeCart = useCallback(() => setIsDrawerOpen(false), []);

  // Bloque 54: carrito persistente por cuenta — mientras haya sesión, cada
  // cambio se guarda (debounced) en el servidor (CartSnapshot), y al iniciar
  // sesión en OTRO dispositivo se restaura desde ahí. `useAuth()` funciona
  // acá porque CartProvider está anidado DENTRO de AuthProvider (ver main.jsx).
  const { user: sessionUser, loading: authLoading } = useAuth();
  // Solo una cuenta de cliente guarda carrito en el servidor (cliente y vendedor son cuentas separadas, /cart/me es solo de
  // clientes). Con la sesión de un vendedor o del admin el carrito se comporta como el de un visitante: no se mezcla con
  // ninguna cuenta, y el pago avisa que para comprar hay que entrar como cliente (Checkout.jsx).
  const user = sessionUser?.role === "CUSTOMER" ? sessionUser : null;
  // Id de la cuenta cuyo carrito ya se pidió al servidor (null = ninguna). Es un id y no un sí/no para que entrar con
  // otra cuenta sin pasar por "sin sesión" también la sincronice.
  const hasSyncedRef = useRef(null);
  const saveTimerRef = useRef(null);
  // De qué cuenta es el carrito guardado en este navegador (null = de un invitado). Hace falta para que el carrito de
  // una cuenta no sobreviva a su sesión: antes, al cerrar sesión quedaba en localStorage, y si después entraba otra
  // persona en el mismo navegador, la sincronización de abajo lo daba por "carrito de este dispositivo" y lo guardaba
  // en la cuenta nueva (productos y código de descuento incluidos). Lo de un invitado sí pasa a la cuenta al entrar.
  const [ownerId, setOwnerId] = useState(initial.ownerId);
  // Cuenta cuya sincronización con el servidor ya terminó (bien, o mal y en modo prudente, ver abajo). Hasta entonces no
  // se guarda nada: con el carrito local vacío, el guardado de abajo mandaba DELETE /cart/me antes de que llegara el GET
  // (en una conexión lenta), y borraba el carrito guardado de la cuenta que justo se estaba restaurando.
  const [syncedUserId, setSyncedUserId] = useState(null);
  // Cuenta cuyo GET /cart/me falló (5xx, timeout, sin red): no se sabe qué tiene guardado. Mientras tanto se guarda solo
  // lo que el cliente cambie (PUT) y nunca DELETE, porque un carrito local vacío borraría el de la cuenta sin haberlo
  // visto. skipSaveRef salta el primer guardado, el que dispara la propia sincronización y no un cambio del cliente.
  const serverCartUnknownRef = useRef(null);
  const skipSaveRef = useRef(false);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({ vendor, items, discount, ownerId }));
    } catch {
      /* sin almacenamiento (modo privado, cuota llena): el carrito sigue en memoria */
    }
  }, [vendor, items, discount, ownerId]);

  // Reemplaza el carrito entero (vendedor + ítems + descuento opcional) — se
  // usa al restaurar el carrito guardado en la cuenta (carrito local vacío)
  // y al importar un carrito compartido cuando hace falta reemplazar el
  // propio (ver SharedCart.jsx).
  const replaceCart = useCallback((nextVendor, nextItems, nextDiscount = null) => {
    setVendor(nextVendor);
    setItems(nextItems);
    setDiscount(nextDiscount);
    setBump((b) => b + 1);
  }, []);

  // Fusiona ítems de OTRO carrito (de la misma tienda) con el actual — suma
  // cantidades si el producto+talla ya estaba, respetando el stock de cada
  // uno; agrega el resto como líneas nuevas. Usado al restaurar el carrito
  // de cuenta cuando el dispositivo YA tenía algo de la misma tienda, y al
  // importar un carrito compartido de la misma tienda que ya se está viendo.
  //
  // `mode` decide qué pasa cuando la misma línea ya existe en los dos lados:
  //  - "sum" (carrito compartido de otra persona): se suman, porque se está
  //    AGREGANDO lo de otro a lo mío.
  //  - "max" (restaurar el carrito de la cuenta): se queda la cantidad mayor.
  //    El snapshot de la cuenta casi siempre es el MISMO carrito que ya está
  //    en este dispositivo (se guarda desde acá); sumarlos lo duplicaba en
  //    cada recarga de página (bug real: 1 unidad pasaba a 2, 4, 8...).
  const mergeItems = useCallback((incoming, mode = "sum") => {
    setItems((prev) => {
      const merged = [...prev];
      for (const inc of incoming) {
        const idx = merged.findIndex((i) => i.productId === inc.productId && i.size === inc.size);
        if (idx >= 0) {
          const cap = inc.stock ?? merged[idx].stock ?? Infinity;
          const wanted = mode === "max" ? Math.max(merged[idx].quantity, inc.quantity) : merged[idx].quantity + inc.quantity;
          merged[idx] = { ...merged[idx], quantity: Math.min(wanted, cap) };
        } else {
          merged.push(inc);
        }
      }
      return merged;
    });
    setBump((b) => b + 1);
  }, []);

  // Al iniciar sesión (en cualquier dispositivo): trae el carrito guardado
  // en la cuenta. Si el carrito de ESTE dispositivo está vacío, lo adopta
  // tal cual (el caso principal pedido: "inicio sesión en otro dispositivo y
  // aparece mi carrito"). Si ya tenía algo de la MISMA tienda, lo fusiona.
  // Si tenía algo de OTRA tienda, se prioriza lo que ya había en este
  // dispositivo — el próximo cambio termina pisando el snapshot del server
  // de todas formas, así que no hace falta un modal de conflicto acá.
  //
  // Sin sesión (ya resuelta, no mientras carga): si el carrito era de una cuenta, esa cuenta salió (cerró sesión, venció
  // por inactividad, entró otra en otra pestaña) o su sesión ya no existe al abrir el sitio. Se vacía sin aviso: sigue
  // guardado en la cuenta y vuelve al iniciar sesión. Se cancela antes el guardado pendiente para que no salga un
  // PUT/DELETE con la sesión ya cerrada.
  useEffect(() => {
    if (authLoading) return;
    if (!user) {
      hasSyncedRef.current = null;
      serverCartUnknownRef.current = null;
      setSyncedUserId(null);
      if (ownerId) {
        clearTimeout(saveTimerRef.current);
        setItems([]);
        setVendor({});
        setDiscount(null);
        setPendingConflict(null);
        setOwnerId(null);
      }
      return;
    }
    if (hasSyncedRef.current === user.id) return;
    hasSyncedRef.current = user.id;
    serverCartUnknownRef.current = null;
    // Defensa extra: un carrito que dice ser de OTRA cuenta (p. ej. quedó así por otra pestaña) no se mezcla con esta.
    const foreign = !!ownerId && ownerId !== user.id;
    if (foreign) {
      setItems([]);
      setVendor({});
      setDiscount(null);
    }
    setOwnerId(user.id);
    const userId = user.id;

    (async () => {
      try {
        const { data } = await api.get("/cart/me");
        // La sesión cambió mientras llegaba la respuesta (cerró sesión o entró otra cuenta): ese carrito ya no va aquí.
        if (hasSyncedRef.current !== userId) return;
        if (data.cart?.items?.length) {
          const local = foreign ? EMPTY_STORED : readStored();
          if (!local.items?.length) {
            replaceCart(data.cart.vendorMeta, data.cart.items, data.cart.discount?.currency ? data.cart.discount : null);
          } else if (local.vendor?.vendorId === data.cart.vendorMeta?.vendorId) {
            mergeItems(data.cart.items, "max");
          }
        }
        // Solo con la respuesta en mano se sabe qué tiene la cuenta: desde aquí el guardado puede pisarlo o borrarlo.
        setSyncedUserId(userId);
      } catch {
        // Sin conexión, timeout o sesión vencida: el carrito local sigue funcionando igual, pero el de la cuenta no se
        // conoce, así que el guardado entra en modo prudente (ver serverCartUnknownRef).
        if (hasSyncedRef.current !== userId) return;
        serverCartUnknownRef.current = userId;
        skipSaveRef.current = true;
        setSyncedUserId(userId);
      }
    })();
    // ownerId se lee del render actual a propósito: solo importa en el momento de entrar o salir, no en cada cambio.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user, authLoading, replaceCart, mergeItems]);

  // Guarda (debounced) el carrito en la cuenta en cada cambio mientras haya
  // sesión — vacío = se borra el snapshot (pedido confirmado o vaciado a
  // mano), así no revive productos viejos en el próximo dispositivo.
  // Por id y no por el objeto `user`: AuthContext lo reemplaza al refrescar el perfil, y eso no es un cambio del carrito
  // (en modo prudente habría mandado un PUT sin que el cliente tocara nada).
  const sessionUserId = user?.id ?? null;
  useEffect(() => {
    if (!sessionUserId || syncedUserId !== sessionUserId) return;
    const userId = sessionUserId;
    if (serverCartUnknownRef.current === userId) {
      if (skipSaveRef.current) {
        skipSaveRef.current = false;
        return;
      }
      if (items.length === 0) return;
    }
    if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
    saveTimerRef.current = setTimeout(() => {
      if (items.length === 0) {
        api.delete("/cart/me").catch(() => {});
      } else {
        api
          .put("/cart/me", { vendorMeta: vendor, items, discount })
          // Con el PUT guardado, la cuenta ya tiene este carrito: vaciarlo después sí debe borrarlo.
          .then(() => {
            if (serverCartUnknownRef.current === userId) serverCartUnknownRef.current = null;
          })
          .catch(() => {});
      }
    }, 700);
    return () => clearTimeout(saveTimerRef.current);
  }, [sessionUserId, syncedUserId, vendor, items, discount]);

  const itemsRef = useRef(items);
  itemsRef.current = items;
  // Qué productos hay en el carrito, para el resumen y las ofertas de cada tienda (lib/cartPresence.js). Con sesión de
  // tienda o admin no se cuenta; con cuenta de cliente, solo cuando ya se conoce su carrito guardado.
  const presenceOwner = authLoading ? null : user ? (syncedUserId === user.id && serverCartUnknownRef.current !== user.id ? `u:${user.id}` : null) : sessionUser ? null : "guest";
  const presenceReady = !!presenceOwner && ownerId === (user?.id ?? null);
  const productIdsKey = [...new Set(items.map((i) => i.productId))].sort().join(",");
  useEffect(() => {
    if (!presenceReady) return undefined;
    const timer = setTimeout(() => reportCartPresence(presenceOwner, productIdsKey ? productIdsKey.split(",") : []), 1500);
    return () => clearTimeout(timer);
  }, [presenceReady, presenceOwner, productIdsKey]);

  // El monto del código se calcula al aplicarlo; si después cambian los productos o las cantidades, se vuelve a pedir al
  // servidor para que todas las pantallas (carrito, panel lateral y pago) muestren el descuento real. Si el código ya no
  // aplica, se quita con un aviso.
  const itemsKey = items.map((i) => `${i.productId}:${i.size ?? ""}:${i.quantity}`).join("|");
  const discountCode = discount?.code;
  const discountVendorId = vendor.vendorId ?? null;
  const pointId = vendor.point?.pointId ?? null;
  // Con un código puesto, se vuelve a revisar cada 30 segundos y al volver a la pestaña: si la tienda retiró o pausó la oferta,
  // el código se quita enseguida y no se sigue usando una oferta que ya no existe.
  const [discountTick, setDiscountTick] = useState(0);
  useEffect(() => {
    if (!discountCode) return undefined;
    const bump = () => setDiscountTick((t) => t + 1);
    const timer = setInterval(bump, 30_000);
    const onVisible = () => document.visibilityState === "visible" && bump();
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [discountCode]);
  useEffect(() => {
    if (!discountCode || !discountVendorId || !itemsKey) return undefined;
    let cancelled = false;
    const timer = setTimeout(async () => {
      try {
        const fresh = await validateDiscount({ vendorId: discountVendorId, code: discountCode, items: itemsRef.current, pointId });
        // Mismo monto: se deja el objeto anterior para no volver a guardar ni sincronizar el carrito por nada.
        if (!cancelled) setDiscount((prev) => (!prev || prev.code !== fresh.code ? prev : prev.amount === fresh.amount && prev.currency === fresh.currency ? prev : fresh));
      } catch (err) {
        // Solo un rechazo del código lo quita; un corte de red, un error del servidor o el límite de peticiones (429) lo
        // dejan como estaba (el pedido lo revalida igual al confirmarse).
        if (cancelled || !err.response || err.response.status >= 500 || err.response.status === 429) return;
        setDiscount(null);
        toast.error(`Quitamos el código ${discountCode}: ${err.response.data?.error ?? "ya no aplica a tu pedido."}`);
      }
    }, 400);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [itemsKey, discountCode, discountVendorId, pointId, discountTick]);

  // Bloque 52: con tallas, un mismo producto puede tener varias líneas en el
  // carrito (una por talla) — la identidad de un ítem pasa a ser
  // productId+size (size null para productos sin tallas, que siguen
  // comportándose exactamente igual que antes).
  // Suma la línea al carrito (de la tienda y, si lo tiene, del punto ya decididos).
  const place = useCallback((product, quantity, selectedOptions, option, replace = false) => {
    const line = newLine(product, quantity, selectedOptions, option);
    setVendor({ ...vendorMeta(product), point: option ? pointMeta(option) : null });
    setItems((prev) => {
      const base = replace ? [] : prev;
      const existing = base.find((i) => i.productId === line.productId && i.size === line.size);
      if (!existing) return [...base, line];
      // Los datos del producto se refrescan; la cantidad se suma sin pasar del stock.
      return base.map((i) =>
        i === existing
          ? { ...line, image: line.image ?? i.image, slug: line.slug ?? i.slug, selectedOptions: i.selectedOptions, quantity: Math.max(1, Math.min(i.quantity + quantity, resolveStockCap(line.stock))) }
          : i
      );
    });
    setBump((b) => b + 1);
  }, []);

  const addItem = useCallback(
    (product, quantity = 1, selectedOptions = {}) => {
      // Bloque 107: además de comparar vendedores, se exige que el carrito
      // realmente tenga algo — refuerzo defensivo para que un `vendor`
      // viejo que quedara pegado por cualquier otro camino futuro (no solo
      // el de removeItem, ya arreglado arriba) nunca dispare un conflicto
      // falso sobre un carrito que en los hechos está vacío.
      if (items.length > 0 && vendor.vendorId && vendor.vendorId !== product.vendorId) {
        setPendingConflict({ product, quantity, selectedOptions });
        return { conflict: true };
      }

      let option = null;
      if (product.salePoints?.length) {
        // Un pedido sale de un solo punto: si el carrito ya es de uno y se pide de otro, se pregunta antes de tocar nada.
        const current = items.length > 0 ? vendor.point ?? null : null;
        option = pickPoint(product, current);
        if (!option || (current && option.pointId !== current.pointId)) {
          setPendingPoint({ product, quantity, selectedOptions, preselected: option?.pointId ?? null });
          return { conflict: true, needsPoint: true };
        }
      }
      place(product, quantity, selectedOptions, option);
      return { conflict: false };
    },
    [vendor.vendorId, vendor.point, items.length, place]
  );

  const resolveConflict = useCallback(
    (keepNewVendor) => {
      if (!pendingConflict) return;
      if (keepNewVendor) {
        const { product, quantity, selectedOptions } = pendingConflict;
        // Bloque 52: un código de descuento pertenece a la tienda anterior —
        // cambiar de vendedor lo invalida.
        setDiscount(null);
        const option = product.salePoints?.length ? pickPoint(product, null) : null;
        if (product.salePoints?.length && !option) {
          // La tienda nueva tiene varios puntos: se vacía el carrito y se pregunta de cuál.
          setItems([]);
          setVendor({});
          setPendingPoint({ product, quantity, selectedOptions, preselected: null });
        } else {
          place(product, quantity, selectedOptions, option, true);
        }
      }
      setPendingConflict(null);
    },
    [pendingConflict, place]
  );

  // El cliente eligió punto. Si el carrito salía de otro, pasa entero a este cuando todo está disponible allí; si no, el
  // pedido empieza de nuevo (la ventana lo dice antes). Devuelve qué pasó para el aviso.
  const choosePoint = useCallback(
    (pointId) => {
      const pending = pendingPoint;
      if (!pending) return null;
      setPendingPoint(null);
      if (!pointId) return null;
      const { product, quantity, selectedOptions } = pending;
      const option = product.salePoints.find((o) => o.pointId === pointId);
      if (!option) return null;
      const switching = items.length > 0 && vendor.point && vendor.point.pointId !== pointId;
      if (!switching) {
        place(product, quantity, selectedOptions, option);
        return { moved: false, replaced: false };
      }
      // El descuento se calculó con los precios del otro punto.
      setDiscount(null);
      if (!canMoveAll(items, pointId)) {
        place(product, quantity, selectedOptions, option, true);
        return { moved: false, replaced: true };
      }
      setItems((prev) =>
        prev.map((line) => {
          const next = atPoint(line, line.salePoints.find((o) => o.pointId === pointId));
          return { ...next, quantity: Math.max(1, Math.min(line.quantity, resolveStockCap(next.stock))) };
        })
      );
      place(product, quantity, selectedOptions, option);
      return { moved: true, replaced: false };
    },
    [pendingPoint, items, vendor.point, place]
  );

  // Bloque 107 (bug real reportado en vivo: "el carrito está vacío pero me
  // dice que tiene otra tienda"): quitar productos DE A UNO (a diferencia
  // de clearCart, el botón "Vaciar") solo tocaba `items` — si el cliente
  // terminaba en 0 productos sacándolos manualmente uno por uno, `vendor`
  // se quedaba con el vendedor viejo pegado. addItem (más abajo) chequea
  // conflicto mirando SOLO `vendor.vendorId`, nunca si `items` está vacío
  // de verdad — con el carrito vacío pero `vendor` viejo todavía puesto, el
  // próximo producto de OTRA tienda disparaba el modal de conflicto sobre
  // un carrito que en los hechos no tenía nada. Mismo criterio que
  // clearCart: si sacar este ítem deja el carrito en 0, se resetea vendor
  // (y el código de descuento, que es de la tienda vigente) junto con items.
  const removeItem = (productId, size = null) => {
    const removed = items.find((i) => i.productId === productId && i.size === size);
    setItems((prev) => {
      const next = prev.filter((i) => !(i.productId === productId && i.size === size));
      if (next.length === 0) {
        setVendor({});
        setDiscount(null);
      }
      return next;
    });
    toast.success("Eliminado del carrito", removed?.name, { icon: "delete" });
  };

  // Bloque 249 (bug real reportado en vivo: el chat de la tienda sacaba TODAS
  // las unidades cuando el cliente pedía quitar solo una): quita `quantity`
  // unidades de un producto, empezando por la línea más reciente si hay varias
  // tallas, y elimina la línea cuando llega a 0. Con el carrito en 0 resetea la
  // tienda y el descuento, igual que removeItem.
  const reduceItem = (productId, quantity) => {
    setItems((prev) => {
      let left = Math.max(1, Math.floor(Number(quantity)) || 1);
      const next = [...prev];
      for (let i = next.length - 1; i >= 0 && left > 0; i--) {
        if (next[i].productId !== productId) continue;
        const take = Math.min(left, next[i].quantity);
        left -= take;
        if (next[i].quantity - take <= 0) next.splice(i, 1);
        else next[i] = { ...next[i], quantity: next[i].quantity - take };
      }
      if (next.length === 0) {
        setVendor({});
        setDiscount(null);
      }
      return next;
    });
  };

  const updateQuantity = (productId, quantity, size = null) => {
    // Pedir más de lo que hay se avisa (antes el número simplemente no subía y el cliente no sabía por qué).
    const current = itemsRef.current.find((i) => i.productId === productId && i.size === size);
    if (current && quantity > current.quantity && quantity > resolveStockCap(current.stock)) {
      toast.warning(current.stock > 0 ? `Solo hay ${current.stock} disponibles de "${current.name}".` : `"${current.name}" no tiene unidades disponibles.`);
    }
    setItems((prev) => {
      const existing = prev.find((i) => i.productId === productId && i.size === size);
      if (!existing) return prev;
      const clamped = Math.max(1, Math.min(quantity, resolveStockCap(existing.stock)));
      // Sube el número de a poco desde el stepper (+) también cuenta como
      // "agregar" a efectos visuales: reinicia la animación del ícono.
      if (clamped > existing.quantity) setBump((b) => b + 1);
      return prev.map((i) => (i.productId === productId && i.size === size ? { ...i, quantity: clamped } : i));
    });
  };

  // Stock real en vivo. Cada línea guarda el stock del momento en que se agregó; si después otra persona compra o la tienda
  // baja el inventario, ese número queda viejo y el cliente podía subir la cantidad hasta él y recién enterarse al confirmar.
  // Por eso se vuelve a pedir al servidor al cargar la página, al abrir el carrito, al volver a la pestaña y cada 30 s
  // mientras el carrito o el pago están a la vista. Las líneas que ya no alcanzan se ajustan y se avisa de cada cambio.
  const pointRef = useRef(null);
  pointRef.current = vendor.point?.pointId ?? null;
  const syncingRef = useRef(false);
  const syncStock = useCallback(async () => {
    if (!itemsRef.current.length || syncingRef.current) return;
    syncingRef.current = true;
    try {
      const ids = [...new Set(itemsRef.current.map((i) => i.productId))];
      const { data } = await api.post("/products/stock", { ids, pointId: pointRef.current ?? undefined });
      const byId = new Map(data.products.map((p) => [p.id, p]));
      const fresh = (it) => {
        const p = byId.get(it.productId);
        if (!p || !p.available) return { gone: true };
        const stock = p.unlimitedStock ? null : it.size ? Number(p.sizeStock?.[it.size] ?? 0) : Number(p.stock ?? 0);
        return { stock, soldOut: stock !== null && stock <= 0 };
      };
      // Los avisos se calculan una vez con el carrito actual; el ajuste se aplica sobre el estado más reciente (por si el
      // cliente tocó algo mientras llegaba la respuesta).
      for (const it of itemsRef.current) {
        const f = fresh(it);
        if (f.gone) toast.warning(`"${it.name}" ya no está disponible. Lo quitamos de tu carrito.`);
        else if (f.soldOut) toast.warning(`"${it.name}" se agotó. Lo quitamos de tu carrito.`);
        else if (f.stock !== null && it.quantity > f.stock) toast.warning(`Solo quedan ${f.stock} de "${it.name}". Ajustamos tu carrito.`);
      }
      setItems((prev) => {
        const next = [];
        for (const it of prev) {
          const f = fresh(it);
          if (f.gone || f.soldOut) continue;
          next.push({ ...it, stock: f.stock, quantity: Math.max(1, Math.min(it.quantity, resolveStockCap(f.stock))) });
        }
        if (next.length === 0) {
          setVendor({});
          setDiscount(null);
        }
        return next;
      });
    } catch {
      /* sin conexión: queda el último dato y el servidor vuelve a comprobar al confirmar el pedido */
    } finally {
      syncingRef.current = false;
    }
  }, []);

  const { pathname } = useLocation();
  const cartVisible = isDrawerOpen || pathname === "/carrito" || pathname === "/checkout";
  useEffect(() => {
    syncStock();
  }, [syncStock]);
  useEffect(() => {
    if (!cartVisible) return undefined;
    syncStock();
    const timer = setInterval(syncStock, 30_000);
    return () => clearInterval(timer);
  }, [cartVisible, syncStock]);
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === "visible") syncStock();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [syncStock]);

  const clearCart = () => {
    setItems([]);
    setVendor({});
    setDiscount(null);
  };

  // Bloque 55: cada línea puede tener precios por cantidad — el total real
  // se calcula resolviendo el precio unitario según la cantidad de ESA
  // línea, igual que hace el backend al confirmar el pedido (nunca un
  // simple price*quantity con el precio de 1 sola unidad).
  const total = items.reduce((sum, i) => sum + resolveUnitPrice(i.price, i.priceTiers, i.quantity) * i.quantity, 0);
  const discountAmount = discount?.amount ?? 0;
  const totalWithDiscount = Math.max(0, total - discountAmount);
  // El carrito ya es de quien tiene la sesión (o de un invitado sin sesión). Mientras no lo es, el efecto de arriba
  // todavía puede vaciarlo (sesión vencida o carrito de otra cuenta), así que quien importe productos por su cuenta
  // (SharedCart) espera a esto: los efectos de los hijos corren antes que los de CartProvider, y lo importado se perdía.
  const ownerSettled = !authLoading && ownerId === (user?.id ?? null);

  return (
    <CartContext.Provider
      value={{
        vendorId: vendor.vendorId ?? null,
        vendorName: vendor.vendorName ?? null,
        vendorSlug: vendor.vendorSlug ?? null,
        vendorColor: vendor.vendorColor ?? null,
        vendorVerified: vendor.vendorVerified ?? false,
        vendorWhatsapp: vendor.vendorWhatsapp ?? null,
        items,
        total,
        totalWithDiscount,
        bump,
        pendingConflict,
        // Puntos de venta: de cuál sale el carrito y la elección pendiente.
        point: vendor.point ?? null,
        pendingPoint,
        choosePoint,
        isDrawerOpen,
        openCart,
        closeCart,
        discount,
        setDiscount,
        clearDiscount: () => setDiscount(null),
        addItem,
        removeItem,
        reduceItem,
        updateQuantity,
        clearCart,
        resolveConflict,
        replaceCart,
        mergeItems,
        ownerSettled,
      }}
    >
      {children}
    </CartContext.Provider>
  );
}

export function useCart() {
  const ctx = useContext(CartContext);
  if (!ctx) throw new Error("useCart debe usarse dentro de <CartProvider>");
  return ctx;
}
