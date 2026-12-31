import { canWriteSection } from "../../lib/vendorSections.js";
import { EmptyHelp } from "../../components/ui/EmptyHelp.jsx";
import { PointStockPanel } from "../../components/vendor/PointStockPanel.jsx";
import { currencyCodesFor, currencyLabel, universalProductPayment } from "../../lib/catalog.js";
import { useEffect, useRef, useState } from "react";
import { ProductShippingSection } from "../../components/vendor/ShippingFields.jsx";
import { useOutletContext, useSearchParams } from "react-router-dom";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import toast from "../../lib/toast.jsx";
import { CategoryPicker } from "../../components/CategoryPicker.jsx";
import { Eye, Pause, Pencil, Play, Trash2, X, ArrowUpDown, Star, Ruler, Layers, Package, ChevronDown, Receipt } from "lucide-react";
import { ProductSalesModal } from "../../components/ProductSalesModal.jsx";
import { IconCircle } from "../../components/dashboard/DashboardCard.jsx";
import { api } from "../../lib/api.js";
import { formatPrice } from "../../lib/format.js";
import { Button } from "../../components/ui/Button.jsx";
import { Chip, ChipRow } from "../../components/ui/Chip.jsx";
import { Input } from "../../components/ui/Input.jsx";
import { Select } from "../../components/ui/Select.jsx";
import { AiGenerateButton } from "../../components/AiGenerateButton.jsx";
import { ConfirmDeleteModal } from "../../components/ConfirmDeleteModal.jsx";
import { ConfirmModal } from "../../components/ConfirmModal.jsx";
import { ImageCropUploader } from "../../components/ImageCropUploader.jsx";
import { UnsavedChangesModal } from "../../components/UnsavedChangesModal.jsx";
import { useDirtyModal } from "../../lib/useDirtyModal.js";
import { SearchBox } from "../../components/ui/SearchBox.jsx";
import { productMatches } from "../../lib/textMatch.js";
import { ListSkeleton } from "../../components/ui/Skeleton.jsx";
import { ConditionPicker } from "../../components/customer/ListingFormFields.jsx";
import { conditionLabel } from "../../lib/productCondition.js";
import { SalePointsStock } from "../../components/vendor/SalePointsStock.jsx";
import { HiddenTableProductSection, ProductTypeChooser, ProductTypeSection } from "../../components/vendor/ProductType.jsx";
import { SALE_POINTS_KEY, lowPlacesText, pointDraftFrom, pointOffersPayload, productPlaces, productStockSummary } from "../../lib/salePoints.js";
import { isSupportMode } from "../../lib/supportSession.js";
import { showCenterNotice } from "../../lib/centerNotice.js";
import { parseSerials } from "../../lib/serials.js";
import { ProductSerials } from "../../components/vendor/ProductSerials.jsx";
import ToggleSwitch from "../../components/admin/ToggleSwitch.jsx";
import { ProductDocumentsEditor } from "../../components/vendor/ProductDocumentsEditor.jsx";
import { documentFormData } from "../../lib/productDocument.js";

// Bloque 52: presets rápidos de tallas de ropa — un click para agregar/quitar,
// además del input libre (numéricas de calzado, "Talla única", etc.).
const PRESET_SIZES = ["XS", "S", "M", "L", "XL", "XXL"];

// Bloque 49: `path` puede ser un link externo pegado por el vendedor (no solo
// un archivo subido a nuestro server) — si ya es absoluto, se usa tal cual.
function imgUrl(path) {
  if (!path) return null;
  return /^https?:\/\//.test(path) ? path : `${api.defaults.baseURL}${path}`;
}

const MAX_TAGS = 5;

// Bloque 23: mismo umbral que LOW_STOCK_THRESHOLD en
// vendors.controller.js (getDashboard) — si cambia uno, cambiar el otro.
const LOW_STOCK_THRESHOLD = 3;
// Un precio anterior que no es mayor que el actual no se muestra a los clientes (backend/src/lib/offerPrice.js).
const oldPriceIgnored = (price, oldPrice) => Number(price) > 0 && Number(oldPrice) > 0 && Number(oldPrice) <= Number(price);

// Bloque 230 (pedido explícito, con captura — "quiero que todo el contenido
// dentro de esta ventana y secciones tenga la misma estructura, ni pueden
// haber bordes más redondeados que otros como los de 'Disponible para
// pedir en mesa'"): un solo shell para cada grupo de configuración
// opcional del formulario (antes cada uno tenía su propio radius/fondo a
// mano — rounded-lg unos, rounded-full el de mesa QR). Mismo criterio que
// ya usa VendorSettings.jsx para sus propias secciones agrupadas
// (rounded-xl border border-surface-container-high bg-surface-container/30
// p-4), reutilizado acá en vez de inventar un tercer estilo.
const SECTION_BOX = "rounded-xl border border-surface-container-high bg-surface-container/30 p-4";

const ROW_TINT = {
  out: "bg-error/[0.03]",
  low: "bg-secondary/[0.04]",
  active: "",
  paused: "",
  unlimited: "",
  "no-photos": "bg-error/[0.03]",
  suspended: "bg-error/[0.03]",
  "over-quota": "bg-secondary/[0.04]",
};

// Bloque 56: un producto sin ninguna foto queda pausado de forma forzada por
// el backend (ver createProduct/removeProductImage) — se distingue de un
// "Pausado" común para que el vendedor sepa exactamente qué le falta.
function stockStatus(p) {
  // Suspendido por un reporte confirmado: no se puede reactivar desde aquí, solo apelando en Reportes.
  if (p.suspendedAt) return "suspended";
  if (!p.isActive) return p.images?.length > 0 ? "paused" : "no-photos";
  // Activo pero sin lugar en el cupo del plan (overQuota): ningún listado público lo muestra. Antes caía en "En venta" y la
  // tienda creía que sus clientes lo veían.
  if (p.overQuota) return "over-quota";
  // Con puntos de venta, "sin stock" es en todos; "stock bajo", en cualquiera de ellos.
  const places = productPlaces(p);
  if (places.length && places.every((x) => !x.unlimited && x.stock <= 0)) return "out";
  if (places.some((x) => !x.unlimited && x.stock <= LOW_STOCK_THRESHOLD)) return "low";
  return places.some((x) => x.unlimited) ? "unlimited" : "active";
}

// Productos publicados = activos y dentro del cupo, el mismo conteo con que el servidor aplica el tope del plan
// (createProduct en products.controller.js). Antes se contaban todos, también los pausados y los de fuera del cupo.
function countPublished(products) {
  return products.filter((p) => p.isActive && !p.overQuota).length;
}

// Bloque 263 (pedido explícito — "agrupar mejor los productos identificados como
// más vendidos, stock bajo y todo eso en etiquetas de colores, y especificar arriba
// qué es cada etiqueta"): una sola definición de cada etiqueta (color, nombre y
// qué significa) que usan la leyenda de arriba, los títulos de cada grupo y las
// etiquetas de cada producto, para que nunca digan cosas distintas. Los colores
// llevan texto oscuro sobre fondo claro (contraste AA) y el significado nunca va
// solo en el color: siempre está el nombre escrito.
const TOP_SELLERS = 3;
const TAGS = {
  top: { label: "Más vendido", meaning: `Está entre los ${TOP_SELLERS} productos con más unidades vendidas de tu tienda.`, style: { background: "rgba(8,122,56,0.14)", color: "#075F2D" } },
  low: { label: "Stock bajo", meaning: `Quedan ${LOW_STOCK_THRESHOLD} unidades o menos (en alguno de tus puntos de venta, si tienes varios): conviene reponerlo pronto.`, style: { background: "rgba(138,81,0,0.14)", color: "#7A4700" } },
  out: { label: "Sin stock", meaning: "Agotado: tus clientes no lo ven en el Home ni en el catálogo, solo en tu tienda como \"próximamente\".", style: { background: "rgba(186,26,26,0.12)", color: "#A11616" } },
  unlimited: { label: "Siempre disponible", meaning: "No lleva control de stock: siempre se puede pedir.", style: { background: "rgba(0,105,181,0.12)", color: "#005A9C" } },
  paused: { label: "Pausado", meaning: "Tus clientes no lo ven hasta que lo actives.", style: { background: "rgba(90,92,96,0.14)", color: "#4A4C50" } },
  suspended: { label: "Suspendido por un reporte", meaning: "Lo suspendimos tras revisar un reporte. Puedes apelar desde Reportes antes de que se elimine.", style: { background: "rgba(186,26,26,0.12)", color: "#A11616" } },
  "no-photos": { label: "Sin fotos (pausado)", meaning: "Un producto necesita al menos una foto para publicarse.", style: { background: "rgba(186,26,26,0.12)", color: "#A11616" } },
  "over-quota": { label: "Fuera de tu plan (no visible)", meaning: "Está activo pero fuera del cupo de tu plan y tus clientes no lo ven. Usa \"Hacer visible\" para publicarlo (si el plan está lleno, se cambia por otro) o mejora tu plan.", style: { background: "rgba(138,81,0,0.14)", color: "#7A4700" } },
  active: { label: "En venta", meaning: "Publicado y con stock suficiente.", style: { background: "rgba(12,174,83,0.12)", color: "#0A7A3A" } },
};
// Orden de los grupos y a cuál pertenece cada producto (el primero que cumpla).
const GROUPS = [
  // Primero: es lo único que pide una acción de la tienda (sus clientes no ven esos productos).
  { id: "over-quota", title: "Fuera de tu plan" },
  { id: "top", title: "Más vendidos" },
  { id: "low", title: "Stock bajo" },
  { id: "out", title: "Sin stock" },
  { id: "paused", title: "Pausados" },
  { id: "unlimited", title: "Siempre disponibles" },
  { id: "active", title: "En venta" },
];

const EMPTY_FORM = {
  name: "",
  description: "",
  categoryId: "",
  price: "",
  oldPrice: "",
  stock: "1",
  unlimitedStock: false,
  badge: "Nuevo",
  condition: "NEW",
  currency: "USD",
  // Comisión del agente (solo tiendas con equipo): "" = no paga.
  commissionMode: "",
  commissionValue: "",
  commissionCurrency: "",
  paymentMethods: ["whatsapp"],
  availableForTableMenu: false,
  hiddenFromStore: false,
  tableRestricted: false,
  restrictedTableIds: [],
  tags: [],
  sizes: [],
  sizeStock: {},
  priceTiers: [],
  barcode: "",
  // Puntos de venta (solo con dos o más): si se vende en el principal y los datos de cada uno de los demás.
  soldAtMain: true,
  pointDrafts: {},
  // Envío del producto (ver ProductShippingSection): gratis por defecto.
  shippingMode: "FREE",
  shippingLocal: "",
  shippingOther: "",
  shippingCurrency: "USD",
  shippingPerUnit: false,
};

// Formas de ordenar la lista de productos. "recent" es el orden de siempre (los últimos agregados primero).
const PRODUCT_SORTS = [
  { id: "recent", label: "Últimos agregados" },
  { id: "oldest", label: "Más antiguos primero" },
  { id: "name", label: "Nombre (A a Z)" },
];

const MIN_DESCRIPTION = 10; // el mismo mínimo que exige el servidor

// Los datos obligatorios que todavía faltan, cada uno con el bloque del formulario donde se completa. Categoría y stock solo
// se exigen al crear: un producto viejo sin ellos se puede seguir editando.
function missingProductFields({ form, hasPhoto, isNew, needsStock }) {
  const description = form.description.trim().length;
  return [
    !hasPhoto && { id: "producto-fotos", text: "Al menos una foto" },
    form.name.trim().length < 2 && { id: "producto-nombre", text: "El nombre" },
    description < MIN_DESCRIPTION && {
      id: "producto-descripcion",
      text: description ? `Una descripción más larga: lleva ${description} de ${MIN_DESCRIPTION} caracteres` : `Una descripción de ${MIN_DESCRIPTION} caracteres o más`,
    },
    isNew && !form.categoryId && { id: "producto-categoria", text: "La categoría" },
    !(Number(form.price) > 0) && { id: "producto-precio", text: "El precio" },
    isNew && needsStock && form.stock === "" && { id: "producto-stock", text: "El stock" },
  ].filter(Boolean);
}

// Oferta propia de un producto (su código de descuento de un solo producto), con el botón para pausarla o reanudarla ahí mismo.
// Pausar la quita de la tienda y apaga su código; reanudar las vuelve a encender.
function ProductOfferPill({ offer }) {
  const queryClient = useQueryClient();
  const toggle = useMutation({
    mutationFn: async () => (await api.post(`/store-offers/${offer.id}/pause`, { paused: offer.active })).data,
    onSuccess: () => {
      toast.success(offer.active ? "Oferta en pausa: ya no se muestra ni se puede usar su código." : "Oferta reanudada.");
      queryClient.invalidateQueries({ queryKey: ["my-products"] });
      queryClient.invalidateQueries({ queryKey: ["my-store-offers"] });
      queryClient.invalidateQueries({ queryKey: ["my-discount-codes"] });
    },
    onError: (err) => toast.error(err.response?.data?.error ?? "No se pudo cambiar la oferta."),
  });
  const label = offer.type === "PERCENTAGE" ? `-${Number(offer.value)}%` : `-${Number(offer.value).toLocaleString("es-CU")} ${offer.currency ?? ""}`;
  const state = offer.suspended ? "suspendida por la plataforma" : offer.active ? "activa" : "en pausa";
  return (
    <div className="mt-1 flex flex-wrap items-center gap-1.5">
      <span className={`rounded-full px-2 py-0.5 text-[10.5px] font-bold ${offer.suspended ? "bg-error/10 text-error" : offer.active ? "bg-verified/10 text-verified-dark" : "bg-surface-container-high text-on-surface-variant"}`}>
        Oferta {label} · {state}
      </span>
      {offer.canToggle && !offer.suspended && (
        <button
          type="button"
          onClick={() => toggle.mutate()}
          disabled={toggle.isPending}
          className="flex min-h-11 items-center gap-1 rounded-full px-2.5 text-[11.5px] font-bold text-tertiary-accent hover:bg-tertiary-accent/10 disabled:opacity-60 md:min-h-8"
        >
          {offer.active ? <Pause className="h-3.5 w-3.5" aria-hidden="true" /> : <Play className="h-3.5 w-3.5" aria-hidden="true" />}
          {toggle.isPending ? "..." : offer.active ? "Pausar oferta" : "Reanudar oferta"}
        </button>
      )}
    </div>
  );
}

// `readOnly`: quien no puede modificar productos (usuario del equipo con la sección en solo lectura) solo mira la ficha.
// `prefill`: datos con los que abre un producto nuevo cuando viene de escanear algo que la tienda no tenía ({ serial } o { barcode }).
export function ProductModal({ product, planType, isRestaurant, categories, onClose, vendorCurrency, readOnly = false, prefill = null }) {
  const queryClient = useQueryClient();
  // Bloque 66: a diferencia de savedProduct (que pasa a existir tanto para
  // un producto editado COMO para uno recién creado en esta misma sesión de
  // modal), isEdit distingue "ya existía al abrir el modal" — es lo que
  // decide si el guardado exitoso cierra el modal solo (ver save.onSuccess).
  const isEdit = !!product;
  // savedProduct != null en cuanto el producto existe en la DB (ya sea
  // porque se abrió en modo edición, o porque se acaba de crear) — recién
  // ahí se puede subir fotos, que necesitan un productId real.
  const [savedProduct, setSavedProduct] = useState(product);
  // Series por unidad (opcional): el interruptor, y en un producto nuevo la lista pegada, que se guarda al crearlo.
  const [serialsOn, setSerialsOn] = useState(!!product?.serialTracking || !!prefill?.serial);
  const [serialsText, setSerialsText] = useState(prefill?.serial ? `${prefill.serial}
` : "");
  // Series que ya estaban en otro producto y la persona confirmó pasar a este (ver ProductSerials).
  const [serialsMove, setSerialsMove] = useState([]);
  // Bloque 157: mesas del vendedor, para el picker de "restringir a mesas
  // específicas" — solo hace falta pedirlas si es un restaurante (única
  // categoría con mesas), enabled evita el request de más para todos los
  // demás vendedores que ni siquiera van a ver este bloque del formulario.
  const { data: myTables, isError: tablesError } = useQuery({
    // Misma clave y misma respuesta que VendorTables.jsx; aquí solo interesa la lista.
    queryKey: ["my-tables"],
    queryFn: async () => (await api.get("/tables/me")).data,
    select: (d) => d.tables,
    enabled: !!isRestaurant,
  });
  const [removeImageTarget, setRemoveImageTarget] = useState(null); // url de la foto a eliminar
  const [linkInput, setLinkInput] = useState("");
  // Bloque 51: cada foto se sube de a una, con recorte — este contador fuerza
  // un remount del ImageCropUploader (via key) después de cada subida, para
  // que el tile "Subir" vuelva a mostrarse vacío en vez de quedarse pegado
  // mostrando la última foto recortada.
  const [cropResetKey, setCropResetKey] = useState(0);
  // Producto nuevo: un producto no se crea sin al menos una foto (regla del dueño). Las fotos se eligen y recortan antes de
  // guardar y viajan junto con los datos en la misma solicitud (createProduct en el backend).
  const [pendingPhotos, setPendingPhotos] = useState([]); // [{ key, file?, url, link? }]
  const [pendingDocs, setPendingDocs] = useState([]); // PDF elegidos antes de crear el producto: [{ key, file, kind, title }]
  const pendingCount = pendingPhotos.length;
  // Las vistas previas se liberan al quitar cada foto y al cerrar la ventana (nunca al agregar otra: se borraría la anterior).
  const pendingRef = useRef(pendingPhotos);
  pendingRef.current = pendingPhotos;
  useEffect(() => () => pendingRef.current.forEach((p) => p.file && URL.revokeObjectURL(p.url)), []);
  const removePending = (key) =>
    setPendingPhotos((list) => {
      const gone = list.find((x) => x.key === key);
      if (gone?.file) URL.revokeObjectURL(gone.url);
      return list.filter((x) => x.key !== key);
    });
  // Envío de la tienda: si tiene uno propio activo, el del producto queda bloqueado (ver ProductShippingSection).
  const { data: myVendor } = useQuery({ queryKey: ["my-vendor"], queryFn: async () => (await api.get("/vendors/me")).data.vendor });
  // La comisión ya no se define por producto: cada usuario del equipo tiene su propio porcentaje (Usuarios del sistema).
  const [form, setForm] = useState(
    product
      ? {
          name: product.name,
          description: product.description ?? "",
          categoryId: product.categoryId ?? "",
          price: String(product.price),
          oldPrice: product.oldPrice ? String(product.oldPrice) : "",
          stock: String(product.stock),
          unlimitedStock: product.unlimitedStock ?? false,
          badge: product.badge ?? "",
          condition: product.condition ?? "NEW",
          currency: product.currency ?? "USD",
          commissionMode: product.commissionMode ?? "",
          commissionValue: product.commissionValue != null ? String(Number(product.commissionValue)) : "",
          commissionCurrency: product.commissionCurrency ?? "",
          paymentMethods: product.paymentMethods,
          availableForTableMenu: product.availableForTableMenu ?? false,
          hiddenFromStore: product.hiddenFromStore ?? false,
          tableRestricted: product.tableRestricted ?? false,
          restrictedTableIds: (product.restrictedTables ?? []).map((t) => t.id),
          tags: product.tags ?? [],
          sizes: product.sizes ?? [],
          sizeStock: product.sizeStock ?? {},
          priceTiers: (product.priceTiers ?? []).map((t) => ({ minQty: String(t.minQty), price: String(t.price) })),
          barcode: product.barcode ?? "",
          shippingMode: product.shippingMode ?? "FREE",
          shippingLocal: product.shippingLocal != null ? String(Number(product.shippingLocal)) : "",
          shippingOther: product.shippingOther != null ? String(Number(product.shippingOther)) : "",
          shippingCurrency: product.shippingCurrency ?? product.currency ?? "USD",
          shippingPerUnit: product.shippingPerUnit ?? false,
          soldAtMain: product.soldAtMain ?? true,
          pointDrafts: Object.fromEntries((product.pointOffers ?? []).map((o) => [o.pointId, pointDraftFrom(o, product.currency)])),
        }
      : { ...EMPTY_FORM, barcode: prefill?.barcode ?? "", currency: vendorCurrency ?? "CUP", shippingCurrency: vendorCurrency ?? "CUP", paymentMethods: [universalProductPayment()] }
  );
  const { data: salePoints } = useQuery({ queryKey: SALE_POINTS_KEY, queryFn: async () => (await api.get("/vendors/me/sale-points")).data });
  const points = salePoints?.points ?? [];
  const hasPoints = points.length >= 2;
  // Un producto que no se vende en el principal no usa las existencias de arriba.
  const atMain = !hasPoints || form.soldAtMain;
  const [tagInput, setTagInput] = useState("");
  const [sizeInput, setSizeInput] = useState("");
  // Estado propio (no derivado de form.sizes.length) — si no, tildar el
  // checkbox y todavía no haber elegido ninguna talla lo "apagaría" solo.
  const [sizesEnabled, setSizesEnabled] = useState((product?.sizes ?? []).length > 0);
  // Bloque 55: mismo criterio que sizesEnabled — estado propio para no
  // "apagar" el checkbox solo si el vendedor borra momentáneamente todos los
  // tramos mientras edita.
  const [priceTiersEnabled, setPriceTiersEnabled] = useState((product?.priceTiers ?? []).length > 0);
  // "Más opciones" (pedido del dueño: el vendedor veía demasiadas opciones que la mayoría de productos no usa): cerrado al
  // crear; al editar se abre solo si el producto ya usa alguna, para que nada configurado quede escondido.
  const [moreOpen, setMoreOpen] = useState(
    !!prefill?.barcode ||
      !!prefill?.serial ||
      !!product &&
      Boolean(
        product.oldPrice ||
          product.barcode ||
          product.unlimitedStock ||
          product.serialTracking ||
          (product.documents ?? []).length ||
          (product.priceTiers ?? []).length ||
          (product.tags ?? []).length ||
          (product.badge && product.badge !== "Nuevo")
      )
  );
  // Bloque 196: snapshot del borrador con el que se abrió el modal — se
  // compara contra `form`/sizesEnabled/priceTiersEnabled en cada render
  // para saber si hay algo sin guardar (nunca contra `savedProduct`, que sí
  // cambia solo con guardados exitosos y con subidas de fotos, que no son
  // parte de este borrador).
  const initialFormSnapshot = useRef(JSON.stringify({ form, sizesEnabled, priceTiersEnabled }));
  const isDirty = JSON.stringify({ form, sizesEnabled, priceTiersEnabled }) !== initialFormSnapshot.current || pendingPhotos.length > 0;
  // Restaurante o cafetería: antes del formulario de un producto nuevo se elige si es de la tienda o del menú.
  const [typeChosen, setTypeChosen] = useState(!!product || !isRestaurant);
  const isMenu = !!isRestaurant && form.availableForTableMenu;
  const tableOnly = isMenu && form.hiddenFromStore;
  function chooseType(menu) {
    const next = { ...form, availableForTableMenu: menu };
    setForm(next);
    // Elegir la clase no cuenta como cambio sin guardar.
    initialFormSnapshot.current = JSON.stringify({ form: next, sizesEnabled, priceTiersEnabled });
    setTypeChosen(true);
  }

  function addTag() {
    const clean = tagInput.trim().toLowerCase();
    if (!clean) return;
    if (form.tags.length >= MAX_TAGS) {
      toast.error(`Máximo ${MAX_TAGS} tags por producto.`);
      return;
    }
    if (form.tags.includes(clean)) {
      setTagInput("");
      return;
    }
    setForm((f) => ({ ...f, tags: [...f.tags, clean] }));
    setTagInput("");
  }

  function removeTag(tag) {
    setForm((f) => ({ ...f, tags: f.tags.filter((t) => t !== tag) }));
  }

  // Bloque 52: tallas — preset (click) o libre (tag + Enter, para numéricas
  // de calzado o cualquier otra convención). Al agregar una talla nueva
  // arranca con stock 1 en un producto nuevo (0 al editar uno ya creado); al
  // quitarla, se descarta también su entrada en sizeStock.
  function toggleSize(size) {
    setForm((f) => {
      if (f.sizes.includes(size)) {
        const { [size]: _omit, ...restStock } = f.sizeStock;
        return { ...f, sizes: f.sizes.filter((s) => s !== size), sizeStock: restStock };
      }
      return { ...f, sizes: [...f.sizes, size], sizeStock: { ...f.sizeStock, [size]: f.sizeStock[size] ?? (savedProduct ? 0 : 1) } };
    });
  }

  function addCustomSize() {
    const clean = sizeInput.trim();
    if (!clean) return;
    if (form.sizes.includes(clean)) {
      setSizeInput("");
      return;
    }
    toggleSize(clean);
    setSizeInput("");
  }

  function setSizeStock(size, qty) {
    setForm((f) => ({ ...f, sizeStock: { ...f.sizeStock, [size]: Math.max(0, Number(qty) || 0) } }));
  }

  // El vendedor puede prender/apagar "este producto tiene tallas" sin perder
  // el stock general ya cargado — al apagar, se limpian sizes/sizeStock y el
  // campo Stock normal vuelve a mandar.
  function toggleHasSizes(next) {
    setSizesEnabled(next);
    // Bloque 56: tallas y "disponible siempre" son mutuamente excluyentes —
    // cada talla necesita su propio stock real (el backend también lo exige,
    // ver assertStockModeConsistent).
    if (!next) setForm((f) => ({ ...f, sizes: [], sizeStock: {} }));
    else if (form.unlimitedStock) setForm((f) => ({ ...f, unlimitedStock: false }));
  }

  // Bloque 56: "disponible siempre" — el vendedor no lleva (o no quiere
  // llevar) stock real de este producto; se muestra siempre disponible y no
  // se le hace ningún seguimiento (ver pricing.js del backend). Apagable en
  // cualquier momento sin perder el número de stock ya cargado.
  function toggleUnlimitedStock(next) {
    if (next) setSizesEnabled(false);
    setForm((f) => ({ ...f, unlimitedStock: next, ...(next ? { sizes: [], sizeStock: {} } : {}) }));
  }

  // Bloque 55: precios por cantidad (mayoreo) — opcional por producto. Al
  // apagar el checkbox se vacía form.priceTiers, y como siempre se manda esa
  // clave en el payload (ver `save` abajo), el backend borra los tramos que
  // ya existieran para ese producto.
  function togglePriceTiers(next) {
    setPriceTiersEnabled(next);
    if (!next) setForm((f) => ({ ...f, priceTiers: [] }));
    else if (form.priceTiers.length === 0) setForm((f) => ({ ...f, priceTiers: [{ minQty: "3", price: "" }] }));
  }

  function addPriceTier() {
    setForm((f) => {
      const last = f.priceTiers[f.priceTiers.length - 1];
      const nextMinQty = last?.minQty ? Number(last.minQty) + 1 : 3;
      return { ...f, priceTiers: [...f.priceTiers, { minQty: String(nextMinQty), price: "" }] };
    });
  }

  function updatePriceTier(index, key, value) {
    setForm((f) => ({ ...f, priceTiers: f.priceTiers.map((t, i) => (i === index ? { ...t, [key]: value } : t)) }));
  }

  function removePriceTier(index) {
    setForm((f) => ({ ...f, priceTiers: f.priceTiers.filter((_, i) => i !== index) }));
  }

  const save = useMutation({
    mutationFn: async () => {
      // Sin mesas en la tienda, una restricción a mesas que ya no existen impediría guardar y no habría dónde quitarla.
      const tableRestricted =
        form.availableForTableMenu && form.tableRestricted && (isRestaurant || form.restrictedTableIds.length > 0);
      const payload = {
        name: form.name,
        description: form.description || null,
        categoryId: form.categoryId || undefined,
        price: Number(form.price),
        oldPrice: form.oldPrice ? Number(form.oldPrice) : null,
        // Con tallas, el stock lo recalcula el backend a partir de
        // sizeStock (reconcileStock) — igual se manda el número actual
        // como referencia, no hace daño.
        // Un producto nuevo con series empieza en 0: lo cuentan las series que se registran al crearlo.
        stock: serialsOn ? (savedProduct ? Number(form.stock) || 0 : 0) : Number(form.stock),
        unlimitedStock: form.unlimitedStock,
        badge: form.badge || null,
        // Un producto del menú no se vende "de uso" ni "caja abierta".
        condition: isMenu ? "NEW" : form.condition,
        paymentMethods: form.paymentMethods,
        availableForTableMenu: form.availableForTableMenu,
        // Bloque 157: solo tienen efecto real con availableForTableMenu — se
        // mandan igual siempre en false/[] cuando no aplica, para que
        // desactivar "disponible para mesa" también limpie una restricción
        // vieja en vez de dejarla huérfana en el backend.
        hiddenFromStore: form.availableForTableMenu ? form.hiddenFromStore : false,
        tableRestricted,
        restrictedTableIds: tableRestricted ? form.restrictedTableIds : [],
        tags: form.tags,
        barcode: form.barcode.trim() || null,
        sizes: sizesEnabled ? form.sizes : [],
        sizeStock: sizesEnabled ? form.sizeStock : {},
        // Siempre se manda (aunque sea []) para que apagar el checkbox borre
        // tramos ya guardados en el backend (ver hasTiersInPayload allá).
        priceTiers: priceTiersEnabled
          ? form.priceTiers
              .filter((t) => t.minQty !== "" && t.price !== "")
              .map((t) => ({ minQty: Number(t.minQty), price: Number(t.price) }))
          : [],
        currency: form.currency,
        ...(hasPoints
          ? { soldAtMain: form.soldAtMain, pointOffers: pointOffersPayload(form.pointDrafts, points, { sizesEnabled, sizes: form.sizes, currency: form.currency }) }
          : {}),
        // Con envío de tienda activo no se manda: el del producto queda suspendido tal como estaba. Igual si solo se pide en
        // la mesa: no tiene envío.
        ...(myVendor?.storeShippingMode || tableOnly
          ? {}
          : {
              shippingMode: form.shippingMode,
              shippingLocal: form.shippingMode === "FIXED" && form.shippingLocal !== "" ? Number(form.shippingLocal) : null,
              shippingOther: form.shippingMode === "FIXED" && form.shippingOther !== "" ? Number(form.shippingOther) : null,
              shippingCurrency: form.shippingMode === "FIXED" ? form.shippingCurrency : null,
              shippingPerUnit: form.shippingMode === "FIXED" && form.shippingPerUnit,
            }),
      };
      if (savedProduct) return (await api.patch(`/products/${savedProduct.id}`, payload)).data;
      const body = new FormData();
      body.append("data", JSON.stringify(payload));
      for (const p of pendingPhotos) if (p.file) body.append("images", p.file);
      const links = pendingPhotos.filter((p) => p.link).map((p) => p.link);
      if (links.length) body.append("imageLinks", JSON.stringify(links));
      const created = (await api.post("/products", body, { headers: { "Content-Type": "multipart/form-data" } })).data;
      // Los documentos se suben de a uno justo después de crear el producto; si alguno falla, el producto queda creado igual.
      const failedDocs = [];
      const documents = [];
      for (const d of pendingDocs) {
        try {
          const res = await api.post(`/products/${created.product.id}/documents`, documentFormData(d), { headers: { "Content-Type": "multipart/form-data" } });
          documents.push(res.data.document);
        } catch (err) {
          failedDocs.push(`${d.title || d.file.name}: ${err.response?.data?.error ?? "no se pudo subir"}`);
        }
      }
      // Las series pegadas se registran justo después de crearlo (el producto empieza a llevar series con ellas).
      let product = { ...created.product, documents };
      const pastedSerials = serialsOn ? parseSerials(serialsText).codes : [];
      if (pastedSerials.length) {
        try {
          const res = await api.post(`/products/me/${created.product.id}/units`, { codes: pastedSerials, enable: true, move: serialsMove });
          product = { ...product, serialTracking: true, stock: res.data.available };
          if (res.data.taken?.length) failedDocs.push(`${res.data.taken.length} serie(s) ya existían en otro producto y no se repitieron`);
        } catch (err) {
          failedDocs.push(`Series: ${err.response?.data?.error ?? "no se pudieron guardar"}`);
        }
      }
      return { ...created, product, failedDocs };
    },
    onSuccess: (data) => {
      // Bloque 56: un producto recién creado se guarda en pausa hasta que
      // tenga al menos 1 foto (ver createProduct en el backend) — el toast
      // deja claro por qué, así el vendedor no piensa que algo falló.
      if (savedProduct) toast.success("Producto actualizado.");
      if (oldPriceIgnored(data.product.price, data.product.oldPrice)) toast.warning("El precio anterior no es mayor que el actual, así que tus clientes no lo ven como oferta.");
      if (!savedProduct) {
        setPendingPhotos([]);
        setPendingDocs([]);
      }
      if (data.failedDocs?.length) toast.warning(`El producto se creó, pero algo no se guardó (${data.failedDocs.join("; ")}). Corrígelo editando el producto.`);
      setSavedProduct(data.product);
      queryClient.invalidateQueries({ queryKey: ["vendor-trial"] });
      queryClient.invalidateQueries({ queryKey: ["my-products"] });
      queryClient.invalidateQueries({ queryKey: ["my-vendor"] });
      // Bloque 66 (bug real reportado en vivo): el modal se quedaba abierto
      // para siempre tras editar — nunca se cerraba solo. Ahora sí, apenas
      // el guardado fue exitoso Y el producto ya tiene al menos 1 foto (si
      // edita uno que quedó sin ninguna, se queda abierto para que la suba).
      if (isEdit && data.product.images?.length > 0) onClose();
      // Producto nuevo (ya nace con su foto): se cierra la ventana y se confirma en el centro con la marca de creado.
      if (!savedProduct) {
        showCenterNotice(
          data.product.overQuota
            ? { kind: "success", title: "¡Producto creado!", text: "Tu plan está lleno: queda fuera del cupo hasta que liberes un lugar." }
            : { kind: "success", title: "¡Producto creado!", text: "Ya está publicado en tu tienda." }
        );
        onClose();
      }
    },
    onError: (err) => toast.error(err.response?.data?.error ?? "No se pudo guardar el producto."),
  });

  // Bloque 196 (pedido explícito — "si se hace clic fuera de un contenedor
  // mostrado como ventana o popup en el panel debe cerrarse automáticamente,
  // y si necesita que guarden datos debe preguntar si desea guardar o
  // descartar antes de cerrar"): la descripción mínima de 10 caracteres es
  // la misma condición que ya deshabilita el botón "Guardar" normal más
  // abajo — reusada acá para no ofrecer "Guardar y salir" cuando el
  // formulario ni siquiera pasaría esa validación.
  const hasPhoto = savedProduct ? savedProduct.images?.length > 0 : pendingCount > 0;
  // Lo que falta para guardar, en el orden del formulario. Antes el botón se apagaba sin decir por qué y quien estaba abajo
  // creía que había llegado a un límite de productos.
  const missing = missingProductFields({ form, hasPhoto, isNew: !savedProduct, needsStock: atMain && !sizesEnabled && !form.unlimitedStock && !serialsOn });
  const canSaveNow = missing.length === 0;
  const [triedToSave, setTriedToSave] = useState(false);
  function goToField(id) {
    const box = document.getElementById(id);
    if (!box) return;
    box.scrollIntoView({ behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "center" });
    // Primero el campo donde se escribe; un botón del bloque (como "Mejorar con IA") solo si no hay ninguno.
    (box.querySelector("textarea, input:not([type=file]):not([type=hidden]), select") ?? box.querySelector("button"))?.focus({ preventScroll: true });
  }
  // El botón sigue activo: al tocarlo con algo pendiente dice qué falta (aviso centrado que se cierra solo) y lleva al primero.
  function stopIfMissing(e) {
    if (canSaveNow) return;
    e.preventDefault();
    setTriedToSave(true);
    showCenterNotice({ kind: "missing", title: savedProduct ? "Para guardar falta:" : "Para crear el producto falta:", items: missing.map((m) => m.text) });
    goToField(missing[0].id);
  }
  const dirtyModal = useDirtyModal({
    isDirty,
    onClose,
    onSave: canSaveNow ? () => save.mutateAsync() : undefined,
  });

  const uploadImages = useMutation({
    mutationFn: async (files) => {
      const body = new FormData();
      for (const f of files) body.append("images", f);
      return (await api.post(`/products/${savedProduct.id}/images`, body, { headers: { "Content-Type": "multipart/form-data" } })).data;
    },
    onSuccess: (data) => {
      setSavedProduct(data.product);
      queryClient.invalidateQueries({ queryKey: ["my-products"] });
      // Con su primera foto el producto sale de la pausa y la tienda puede pasar a verse (aviso del panel).
      queryClient.invalidateQueries({ queryKey: ["my-vendor"] });
      toast.success("Fotos subidas.");
    },
    onError: (err) => toast.error(err.response?.data?.error ?? "No se pudieron subir las fotos."),
  });

  const removeImage = useMutation({
    mutationFn: async (url) => (await api.delete(`/products/${savedProduct.id}/images`, { data: { url } })).data,
    onSuccess: (data) => {
      setSavedProduct(data.product);
      setRemoveImageTarget(null);
      queryClient.invalidateQueries({ queryKey: ["my-products"] });
    },
    onError: (err) => {
      toast.error(err.response?.data?.error ?? "No se pudo eliminar la foto.");
      setRemoveImageTarget(null);
    },
  });

  // Bloque 49: pegar un link externo como alternativa a subir archivo —
  // apagable desde el admin (AdminLocations.jsx → allowProductImageLinks).
  const { data: siteSettings } = useQuery({
    queryKey: ["site-settings"],
    queryFn: async () => (await api.get("/settings")).data.settings,
  });

  const addImageLink = useMutation({
    mutationFn: async (url) => (await api.post(`/products/${savedProduct.id}/images/link`, { url })).data,
    onSuccess: (data) => {
      setSavedProduct(data.product);
      queryClient.invalidateQueries({ queryKey: ["my-products"] });
      // Bloque 235: mismo motivo que uploadImages de arriba.
      queryClient.invalidateQueries({ queryKey: ["vendor-trial"] });
      setLinkInput("");
      if (data.warning) toast.warning(data.warning);
      else toast.success("Imagen agregada.");
    },
    onError: (err) => toast.error(err.response?.data?.error ?? "No se pudo agregar el link."),
  });

  const reorderImages = useMutation({
    mutationFn: async (images) => (await api.patch(`/products/${savedProduct.id}/images/reorder`, { images })).data,
    onSuccess: (data) => setSavedProduct(data.product),
    onError: (err) => toast.error(err.response?.data?.error ?? "No se pudo reordenar las fotos."),
  });

  const dragIndexRef = useRef(null);
  function handleImageDrop(dropIndex) {
    const fromIndex = dragIndexRef.current;
    dragIndexRef.current = null;
    if (fromIndex === null || fromIndex === dropIndex) return;
    const next = [...savedProduct.images];
    const [moved] = next.splice(fromIndex, 1);
    next.splice(dropIndex, 0, moved);
    setSavedProduct((p) => ({ ...p, images: next }));
    reorderImages.mutate(next);
  }

  // Bloque 51 (pedido explícito): además del reordenar por drag & drop, un
  // botón directo para marcar cuál es la imagen principal/portada — misma
  // acción (mover a la posición 0) pero explícita, sin depender de arrastrar.
  function makeCover(index) {
    if (index === 0) return;
    const next = [...savedProduct.images];
    const [moved] = next.splice(index, 1);
    next.unshift(moved);
    setSavedProduct((p) => ({ ...p, images: next }));
    reorderImages.mutate(next);
  }

  // Bloque 51: subida con recorte — el Blob que entrega ImageCropUploader no
  // trae nombre/extensión (a diferencia de un <input type=file>), y
  // productUpload.js filtra por extensión del nombre — por eso se envuelve en
  // un File con extensión real antes de reusar la misma mutación de siempre.
  function handleCroppedUpload(blob) {
    const file = new File([blob], `product-${Date.now()}.jpg`, { type: blob.type });
    setCropResetKey((k) => k + 1);
    if (!savedProduct) {
      if (pendingCount >= 6) return toast.warning("Puedes agregar hasta 6 fotos.");
      setPendingPhotos((list) => [...list, { key: `${Date.now()}`, file, url: URL.createObjectURL(file) }]);
      return;
    }
    uploadImages.mutate([file]);
  }

  function submitImageLink() {
    const url = linkInput.trim();
    if (!url) return;
    if (!savedProduct) {
      if (!/^https?:\/\/\S+$/i.test(url)) return toast.error("Pega el enlace completo de la imagen (https://...).");
      if (pendingCount >= 6) return toast.warning("Puedes agregar hasta 6 fotos.");
      setPendingPhotos((list) => [...list, { key: url, url, link: url }]);
      setLinkInput("");
      return;
    }
    addImageLink.mutate(url);
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-inverse-surface/40 p-4"
      onClick={dirtyModal.handleBackdropClick}
    >
      <div className="modal-panel-6 w-full max-w-xl rounded-2xl bg-surface-container-lowest p-6">
        <div className="mb-5 flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <IconCircle icon={Package} tone="teal" />
            <h3 className="text-title-lg font-bold text-on-surface">{readOnly ? "Ver producto" : savedProduct ? "Editar producto" : "Nuevo producto"}</h3>
          </div>
          <button
            type="button"
            onClick={dirtyModal.requestClose}
            aria-label="Cerrar"
            className="flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-full text-outline hover:bg-surface-container"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        {!typeChosen ? (
          <ProductTypeChooser onChoose={chooseType} />
        ) : (
        <form onSubmit={(e) => { e.preventDefault(); if (readOnly) return; if (canSaveNow) save.mutate(); else stopIfMissing(e); }} className="space-y-3.5">
          <fieldset disabled={readOnly} className="m-0 min-w-0 space-y-3.5 border-0 p-0">
          {isRestaurant ? (
            <ProductTypeSection form={form} setForm={setForm} tables={myTables} tablesError={tablesError} menuPublic={myVendor?.menuPublic} />
          ) : (
            product?.hiddenFromStore && <HiddenTableProductSection form={form} setForm={setForm} />
          )}

          {/* La foto es obligatoria: va primero para que nadie llegue al final y descubra que falta. */}
          <div id="producto-fotos" className={SECTION_BOX}>
            <span className="mb-3 block text-[13px] font-bold text-on-surface">
              Fotos del producto <span className="text-error">*</span>
            </span>
            {savedProduct && !savedProduct.images?.length && (
              <p className="mb-2.5 rounded-md bg-error/10 px-3 py-2 text-label-sm font-semibold text-error">
                Este producto no tiene foto: está en pausa y no se puede guardar hasta que subas al menos una.
              </p>
            )}
            {savedProduct ? (
              <>
                <div className="mb-2.5 flex flex-wrap gap-2">
                  {savedProduct.images?.map((url, index) => (
                    <div
                      key={url}
                      draggable
                      onDragStart={() => { dragIndexRef.current = index; }}
                      onDragOver={(e) => e.preventDefault()}
                      onDrop={() => handleImageDrop(index)}
                      title="Arrastra para reordenar"
                      className="group relative h-16 w-16 flex-shrink-0 cursor-grab overflow-hidden rounded-md border border-surface-container-high active:cursor-grabbing"
                    >
                      <img src={imgUrl(url)} alt="" className="h-full w-full object-cover" />
                      {index === 0 ? (
                        <span className="absolute bottom-0.5 left-0.5 rounded bg-black/60 px-1 py-0.5 text-[8px] font-bold uppercase tracking-wide text-white">
                          Portada
                        </span>
                      ) : (
                        <button
                          type="button"
                          onClick={() => makeCover(index)}
                          title="Hacer portada"
                          className="absolute bottom-0.5 left-0.5 rounded bg-black/60 p-0.5 text-white opacity-0 hover:bg-black/80 group-hover:opacity-100"
                        >
                          <Star className="h-3 w-3" />
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => setRemoveImageTarget(url)}
                        disabled={removeImage.isPending}
                        className="absolute right-0.5 top-0.5 rounded-full bg-black/60 p-0.5 text-white hover:bg-black/80"
                      >
                        <X className="h-3 w-3" />
                      </button>
                    </div>
                  ))}
                  <ImageCropUploader
                    key={cropResetKey}
                    aspect={7 / 4}
                    accept="image/jpeg,image/webp"
                    boxClassName="h-16 w-16 flex-shrink-0"
                    compact
                    onFileReady={handleCroppedUpload}
                  />
                </div>
                <p className="text-label-sm text-outline">
                  {uploadImages.isPending
                    ? "Subiendo foto..."
                    : "Tamaño recomendado: 1400×800px (relación 7:4). Al subir una foto podrás recortarla para ajustarla. Solo JPG o WebP."}
                  {savedProduct.images?.length > 1 && " Arrastra una foto (o usa la estrella) para elegir la portada."}
                </p>

                {siteSettings?.allowProductImageLinks && (
                  <div className="mt-3 flex gap-2">
                    <input
                      value={linkInput}
                      onChange={(e) => setLinkInput(e.target.value)}
                      onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); submitImageLink(); } }}
                      placeholder="O pega el link de una imagen (https://...)"
                      className="h-9 flex-1 rounded border border-outline-variant bg-surface-container-lowest px-3 text-[13px] outline-none focus:border-primary-container"
                    />
                    <button
                      type="button"
                      onClick={submitImageLink}
                      disabled={addImageLink.isPending || !linkInput.trim()}
                      className="flex-shrink-0 rounded-full border border-outline-variant px-3.5 text-[13px] font-bold text-on-surface-variant hover:bg-surface-container disabled:opacity-50"
                    >
                      {addImageLink.isPending ? "..." : "Agregar link"}
                    </button>
                  </div>
                )}
              </>
            ) : (
              <>
                <div className="mb-2.5 flex flex-wrap gap-2">
                  {pendingPhotos.map((p, index) => (
                    <div key={p.key} className="relative h-16 w-16 flex-shrink-0 overflow-hidden rounded-md border border-surface-container-high">
                      <img src={p.url} alt="" className="h-full w-full object-cover" />
                      {index === 0 && (
                        <span className="absolute bottom-0.5 left-0.5 rounded bg-black/60 px-1 py-0.5 text-[8px] font-bold uppercase tracking-wide text-white">Portada</span>
                      )}
                      <button
                        type="button"
                        onClick={() => removePending(p.key)}
                        aria-label="Quitar esta foto"
                        className="absolute right-0.5 top-0.5 rounded-full bg-black/60 p-0.5 text-white hover:bg-black/80"
                      >
                        <X className="h-3 w-3" />
                      </button>
                    </div>
                  ))}
                  {pendingCount < 6 && (
                    <ImageCropUploader key={cropResetKey} aspect={7 / 4} accept="image/jpeg,image/webp" boxClassName="h-16 w-16 flex-shrink-0" compact onFileReady={handleCroppedUpload} />
                  )}
                </div>
                <p className={`text-label-sm ${pendingCount ? "text-outline" : "font-semibold text-error"}`}>
                  {pendingCount
                    ? "La primera foto es la portada. Tamaño recomendado: 1400×800px (7:4). Solo JPG o WebP."
                    : "Agrega al menos una foto: sin foto el producto no se puede crear."}
                </p>
                {siteSettings?.allowProductImageLinks && pendingCount < 6 && (
                  <div className="mt-3 flex gap-2">
                    <input
                      value={linkInput}
                      onChange={(e) => setLinkInput(e.target.value)}
                      onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); submitImageLink(); } }}
                      placeholder="O pega el link de una imagen (https://...)"
                      className="h-11 flex-1 rounded border border-outline-variant bg-surface-container-lowest px-3 text-[13px] outline-none focus:border-primary-container"
                    />
                    <button
                      type="button"
                      onClick={submitImageLink}
                      disabled={!linkInput.trim()}
                      className="min-h-11 flex-shrink-0 rounded-full border border-outline-variant px-3.5 text-[13px] font-bold text-on-surface-variant hover:bg-surface-container disabled:opacity-50"
                    >
                      Agregar link
                    </button>
                  </div>
                )}
              </>
            )}
          </div>

          <div id="producto-nombre">
            <Input label="Nombre" required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
          </div>

          <div id="producto-descripcion">
            <div className="mb-1 flex items-end justify-between gap-2">
              <span className="block text-label-md text-on-surface-variant">
                Descripción <span className="text-error">*</span>
              </span>
              <span className={`flex-shrink-0 text-label-sm ${form.description.trim().length < MIN_DESCRIPTION && (form.description || triedToSave) ? "font-semibold text-error" : "text-outline"}`}>
                {form.description.trim().length < MIN_DESCRIPTION ? `${form.description.trim().length} de ${MIN_DESCRIPTION} caracteres como mínimo` : `${form.description.length} caracteres`}
              </span>
            </div>
            <p className="mb-1.5 text-label-sm text-outline">
              Obligatoria, de {MIN_DESCRIPTION} caracteres o más: los clientes la ven resumida en la tarjeta del producto. Corta y concreta se lee mejor.
            </p>
            <AiGenerateButton
              kind="product"
              currentText={form.description}
              productName={form.name}
              onGenerated={(text) => setForm((f) => ({ ...f, description: text }))}
            />
            <textarea
              required
              minLength={10}
              value={form.description}
              onChange={(e) => setForm({ ...form, description: e.target.value })}
              placeholder="Escribe unas palabras clave del producto (ej: zapatillas rojas, cuero sintético, talla 38-42) y usa 'Mejorar con IA' arriba."
              className="min-h-[80px] w-full resize-y rounded border border-outline-variant bg-surface-container-lowest px-3.5 py-3 text-body-md outline-none focus:border-primary-container"
            />
          </div>

          <div id="producto-categoria">
            <CategoryPicker label="Categoría" required value={form.categoryId} onChange={(id) => setForm((f) => ({ ...f, categoryId: id }))} categories={categories} />
          </div>

          {/* Estado del producto, junto a lo esencial: el cliente lo ve en la tarjeta y lo filtra en el catálogo. Si no es nuevo,
              se quita la etiqueta "Nuevo" (diría que está sin estrenar); el servidor aplica la misma regla. */}
          {!isMenu && (
            <ConditionPicker
              label="Estado del producto"
              required
              value={form.condition}
              onChange={(condition) => setForm((f) => ({ ...f, condition, badge: condition !== "NEW" && f.badge === "Nuevo" ? "" : f.badge }))}
            />
          )}

          <div className="grid grid-cols-[1fr_120px] gap-3">
            <div id="producto-precio">
              <Input label="Precio" type="number" min={0.01} step="0.01" inputMode="decimal" required value={form.price} onChange={(e) => setForm({ ...form, price: e.target.value })} />
            </div>
            <Select label="Moneda" value={form.currency} onChange={(e) => setForm({ ...form, currency: e.target.value })}>
              {currencyCodesFor(form.currency).map((c) => (
                <option key={c} value={c}>{currencyLabel(c)}</option>
              ))}
            </Select>
          </div>


          {!tableOnly && <ProductShippingSection form={form} setForm={setForm} vendor={myVendor} currencies={currencyCodesFor(form.shippingCurrency)} />}

          {/* Bloque 230 (pedido explícito — "una mejor experiencia... más
              sencilla y se irán habilitando opciones si va configurando
              algunas"): antes Stock/Código, "Disponible siempre" y "Tiene
              tallas" eran 3 bloques sueltos sin relación visual, aunque los
              3 responden la misma pregunta ("¿cómo llevas el inventario de
              esto?"). Ahora es un solo módulo — activar un toggle revela su
              contenido y oculta el que ya no aplica (mismo criterio de
              antes, solo que ahora vive junto). */}
          <div className={SECTION_BOX}>
            <div className="mb-3 flex items-center gap-2">
              <Ruler className="h-4 w-4 flex-shrink-0 text-tertiary-accent" />
              <span className="text-[13px] font-bold text-on-surface">Inventario</span>
            </div>

            <div className="grid grid-cols-2 gap-3">
              {!atMain && (
                <p className="col-span-2 text-label-sm text-on-surface-variant">No se vende en el punto principal: pon las existencias de cada punto en «Dónde se vende».</p>
              )}
              {atMain && !sizesEnabled && !form.unlimitedStock && serialsOn && (
                <p id="producto-stock" className="col-span-2 text-label-sm text-on-surface-variant">
                  Con series, el stock se cuenta solo{savedProduct?.serialTracking ? <>: <strong className="text-on-surface">{savedProduct.stock}</strong> disponibles.</> : "."}
                </p>
              )}
              {atMain && !sizesEnabled && !form.unlimitedStock && !serialsOn && (
                <div id="producto-stock">
                  <Input label={hasPoints ? "Stock en el punto principal" : "Stock"} type="number" min={0} required value={form.stock} onChange={(e) => setForm({ ...form, stock: e.target.value })} />
                </div>
              )}
              {atMain && !sizesEnabled && form.unlimitedStock && (
                <p className="col-span-2 text-label-sm text-on-surface-variant">Disponible siempre, sin stock definido (lo cambias en «Más opciones»).</p>
              )}
            </div>

            {/* El pedido desde la mesa no elige tallas: en el menú solo sale si el producto ya las tenía. */}
            {(!isMenu || sizesEnabled) && !serialsOn && (
              <div className="mt-3 flex items-center justify-between gap-3 border-t border-surface-container-high/70 pt-2">
                <span className="text-[13.5px] font-semibold text-on-surface">Tiene tallas (ropa, calzado)</span>
                <ToggleSwitch isActive={sizesEnabled} onToggle={() => toggleHasSizes(!sizesEnabled)} label="Tiene tallas" />
              </div>
            )}
            {sizesEnabled && (
              <div className="mt-3">
                <p className="mb-1.5 text-label-sm text-outline">Elige las tallas rápidas o escribe la tuya (números de calzado, "Talla única", etc.) y Enter.</p>
                <div className="mb-2 flex flex-wrap gap-1.5">
                  {PRESET_SIZES.map((s) => (
                    <button
                      key={s}
                      type="button"
                      onClick={() => toggleSize(s)}
                      className={`rounded-full border px-3 py-1 text-[12.5px] font-bold ${
                        form.sizes.includes(s) ? "border-tertiary-accent bg-tertiary-accent/10 text-tertiary-accent" : "border-outline-variant text-on-surface-variant"
                      }`}
                    >
                      {s}
                    </button>
                  ))}
                </div>
                <div className="mb-3 flex gap-2">
                  <input
                    value={sizeInput}
                    onChange={(e) => setSizeInput(e.target.value)}
                    onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); addCustomSize(); } }}
                    placeholder="Ej: 38, 39, 40... y Enter"
                    className="h-9 flex-1 rounded border border-outline-variant bg-surface-container-lowest px-3 text-[13px] outline-none focus:border-primary-container"
                  />
                  <button
                    type="button"
                    onClick={addCustomSize}
                    className="flex-shrink-0 rounded-full border border-outline-variant px-3.5 text-[13px] font-bold text-on-surface-variant hover:bg-surface-container"
                  >
                    +
                  </button>
                </div>
                {form.sizes.length > 0 && (
                  <>
                    <p className="mb-1.5 text-label-sm text-on-surface-variant">{!atMain ? "Tallas del producto:" : hasPoints ? "Stock por talla en el punto principal:" : "Stock por talla:"}</p>
                    <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                      {form.sizes.map((size) => (
                        <div key={size} className="flex items-center gap-1.5 rounded border border-outline-variant px-2.5 py-1.5">
                          <span className="flex-1 truncate text-[12.5px] font-bold text-on-surface">{size}</span>
                          {atMain && (
                            <input
                              type="number"
                              min={0}
                              aria-label={`Stock de la talla ${size}`}
                              value={form.sizeStock[size] ?? 0}
                              onChange={(e) => setSizeStock(size, e.target.value)}
                              className="h-7 w-14 rounded border border-outline-variant bg-surface-container-lowest px-1.5 text-center text-[12.5px] outline-none focus:border-primary-container focus:ring-1 focus:ring-primary-container"
                            />
                          )}
                          <button type="button" onClick={() => toggleSize(size)} className="text-outline hover:text-error">
                            <X className="h-3 w-3" />
                          </button>
                        </div>
                      ))}
                    </div>
                    {atMain && (
                      <p className="mt-2 text-label-sm text-outline">
                        Stock total{hasPoints ? " en el principal" : ""}: <strong className="text-on-surface">{Object.values(form.sizeStock).reduce((sum, n) => sum + Number(n || 0), 0)}</strong> unidades
                      </p>
                    )}
                  </>
                )}
              </div>
            )}
          </div>

          {hasPoints && <SalePointsStock points={points} form={form} setForm={setForm} sizesEnabled={sizesEnabled} />}

          {/* Opciones que la mayoría de productos no necesita: se abren solo si el vendedor las busca. */}
          <div className="rounded-xl border border-surface-container-high">
            <button
              type="button"
              onClick={() => setMoreOpen((o) => !o)}
              aria-expanded={moreOpen}
              className="flex min-h-12 w-full items-center justify-between gap-3 px-4 py-3 text-left"
            >
              <span className="min-w-0">
                <span className="block text-[13.5px] font-bold text-on-surface">Más opciones</span>
                <span className="block text-label-sm text-outline">
                  Oferta, código de barras, series, precios por cantidad, etiqueta y documentos PDF
                </span>
              </span>
              <ChevronDown className={`h-4 w-4 flex-shrink-0 text-outline transition-transform ${moreOpen ? "rotate-180" : ""}`} aria-hidden="true" />
            </button>
            {moreOpen && (
              <div className="space-y-3.5 border-t border-surface-container-high p-3">
                <div className={SECTION_BOX}>
                  <Input label="Precio anterior (opcional)" type="number" min={0.01} step="0.01" inputMode="decimal" value={form.oldPrice} onChange={(e) => setForm({ ...form, oldPrice: e.target.value })} />
                  {oldPriceIgnored(form.price, form.oldPrice) ? (
                    <p role="status" className="mt-1.5 rounded-lg bg-secondary-container/20 px-3 py-2 text-[12.5px] font-semibold text-on-surface">
                      No saldrá como oferta: el precio anterior tiene que ser mayor que el actual ({formatPrice(form.price, form.currency)}). Pon lo que costaba antes o deja la casilla vacía.
                    </p>
                  ) : (
                    <p className="mt-1 text-label-sm text-outline">Si lo pones, el precio de antes sale tachado junto al actual, como oferta.</p>
                  )}
                </div>
                {/* Con tallas, el código de barras y el stock van por talla: estas dos opciones no aplican. */}
                {!sizesEnabled && (
                  <div className={SECTION_BOX}>
                    {/* Para venderlo escaneando en la Caja. Con un lector USB se puede escanear aquí mismo. */}
                    <Input
                      label="Código de barras"
                      value={form.barcode}
                      maxLength={40}
                      placeholder="Opcional"
                      onChange={(e) => setForm({ ...form, barcode: e.target.value.replace(/[^A-Za-z0-9.-]/g, "") })}
                      onKeyDown={(e) => e.key === "Enter" && e.preventDefault()}
                    />
                    {!serialsOn && <label className="mt-3 flex items-start gap-2 text-body-md font-semibold text-on-surface">
                      <input type="checkbox" className="mt-0.5" checked={form.unlimitedStock} onChange={(e) => toggleUnlimitedStock(e.target.checked)} />
                      <span>
                        Disponible siempre (sin stock definido)
                        <span className="mt-1 block text-label-sm font-normal text-outline">
                          Para productos que no se agotan o que siempre repones al momento: el stock deja de ser obligatorio. Ojo: no vas a tener ningún
                          seguimiento de este producto (no aparece en "stock bajo" ni "sin stock" aunque en algún momento se te termine de verdad).
                        </span>
                      </span>
                    </label>}
                  </div>
                )}
          {/* Cada unidad con su serie (paneles, equipos): opcional, apagado por defecto. No se combina con tallas ni "disponible siempre". */}
          {!isMenu && !sizesEnabled && (!form.unlimitedStock || serialsOn) && (
            <ProductSerials
              productId={savedProduct?.id}
              tracked={!!savedProduct?.serialTracking}
              enabled={serialsOn}
              onEnabledChange={setSerialsOn}
              draft={serialsText}
              onDraftChange={setSerialsText}
              moveCodes={serialsMove}
              onMoveCodesChange={setSerialsMove}
              stockNow={Number(savedProduct?.stock) || 0}
              onSaved={(patch) => {
                setSavedProduct((p) => ({ ...p, ...patch }));
                if (patch.stock != null) setForm((f) => ({ ...f, stock: String(patch.stock) }));
              }}
            />
          )}

          <div className={SECTION_BOX}>
            <label className="flex items-center gap-2 text-body-md font-semibold text-on-surface">
              <input type="checkbox" checked={priceTiersEnabled} onChange={(e) => togglePriceTiers(e.target.checked)} />
              <Layers className="h-4 w-4 text-tertiary-accent" /> Precios especiales por cantidad (mayoreo)
            </label>
            {priceTiersEnabled && (
              <div className="mt-3">
                <p className="mb-2 text-label-sm text-outline">
                  Opcional: ofrece un precio más bajo por unidad a partir de cierta cantidad (ej. 3+ unidades a $90, 10+ a $80). Cada tramo debe pedir
                  más unidades y costar menos que el anterior.
                </p>
                <div className="space-y-2">
                  {form.priceTiers.map((tier, i) => (
                    <div key={i} className="flex items-center gap-2">
                      <span className="flex-shrink-0 text-[12.5px] text-on-surface-variant">A partir de</span>
                      <input
                        type="number"
                        min={2}
                        value={tier.minQty}
                        onChange={(e) => updatePriceTier(i, "minQty", e.target.value)}
                        className="h-9 w-16 rounded border border-outline-variant bg-surface-container-lowest px-2 text-center text-[13px] outline-none focus:border-primary-container"
                      />
                      <span className="flex-shrink-0 text-[12.5px] text-on-surface-variant">u.:</span>
                      <input
                        type="number"
                        min={0}
                        step="0.01"
                        placeholder="Precio c/u"
                        value={tier.price}
                        onChange={(e) => updatePriceTier(i, "price", e.target.value)}
                        className="h-9 min-w-0 flex-1 rounded border border-outline-variant bg-surface-container-lowest px-2 text-[13px] outline-none focus:border-primary-container"
                      />
                      {/* Bloque 195 (bug real encontrado en auditoría — "currency" no
                          existía en este scope, era un ReferenceError que
                          tumbaba el modal entero apenas se activaban los
                          precios por cantidad): la moneda real del formulario
                          vive en form.currency. */}
                      <span className="flex-shrink-0 text-[12px] text-outline">{form.currency}</span>
                      <button type="button" onClick={() => removePriceTier(i)} className="flex-shrink-0 text-outline hover:text-error">
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
                <button
                  type="button"
                  onClick={addPriceTier}
                  disabled={form.priceTiers.length >= 10}
                  className="mt-2 rounded-full border border-outline-variant px-3 py-1.5 text-[12.5px] font-bold text-on-surface-variant hover:bg-surface-container disabled:opacity-40"
                >
                  + Agregar otro tramo
                </button>
              </div>
            )}
          </div>
          {/* Bloque 230: Etiqueta y Tags viven ambas de "cómo aparece el
              producto en el catálogo" — mismo módulo, mismo shell que el
              resto en vez de dos campos sueltos sin relación visual. */}
          <div className={SECTION_BOX}>
            <span className="mb-3 block text-[13px] font-bold text-on-surface">Presentación</span>

            <Select label="Etiqueta" value={form.badge} onChange={(e) => setForm({ ...form, badge: e.target.value })}>
              <option value="">Sin etiqueta</option>
              {form.condition === "NEW" && <option value="Nuevo">Nuevo</option>}
              {(siteSettings?.availableProductBadges ?? []).map((b) => (
                <option key={b} value={b}>{b}</option>
              ))}
            </Select>
            {form.condition !== "NEW" && (
              <p className="mt-1 text-label-sm text-outline">
                Como no es nuevo, en la tarjeta se ve su estado ({conditionLabel(form.condition)}) en lugar de la etiqueta "Nuevo".
              </p>
            )}
            {!savedProduct && form.condition === "NEW" && (
              <p className="mt-1 text-label-sm text-outline">
                Todo producto nuevo sale con la etiqueta "Nuevo", que se quita sola a los {siteSettings?.newBadgeDurationDays ?? 14} días, o puedes
                cambiarla ahora.
              </p>
            )}

            <div className="mt-3 border-t border-surface-container-high/70 pt-3">
              <span className="mb-1 block text-label-md text-on-surface-variant">Tags de búsqueda (opcional, hasta {MAX_TAGS})</span>
              <p className="mb-2 text-label-sm text-outline">
                Palabras sueltas para que el cliente encuentre este producto buscando algo que no está en el nombre ni la descripción.
              </p>
              {form.tags.length > 0 && (
                <div className="mb-2 flex flex-wrap gap-1.5">
                  {form.tags.map((tag) => (
                    <span key={tag} className="flex items-center gap-1 rounded-full bg-surface-container px-2.5 py-1 text-[12px] font-semibold text-on-surface-variant">
                      {tag}
                      <button type="button" onClick={() => removeTag(tag)} aria-label={`Quitar tag ${tag}`} className="text-outline hover:text-error">
                        <X className="h-3 w-3" />
                      </button>
                    </span>
                  ))}
                </div>
              )}
              {form.tags.length < MAX_TAGS ? (
                <div className="flex gap-2">
                  <input
                    value={tagInput}
                    onChange={(e) => setTagInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        addTag();
                      }
                    }}
                    placeholder="Escribe un tag y Enter..."
                    className="h-9 flex-1 rounded border border-outline-variant bg-surface-container-lowest px-3 text-[13px] outline-none focus:border-primary-container"
                  />
                  <button
                    type="button"
                    onClick={addTag}
                    className="flex-shrink-0 rounded-full border border-outline-variant px-3.5 text-[13px] font-bold text-on-surface-variant hover:bg-surface-container"
                  >
                    +
                  </button>
                </div>
              ) : (
                <p className="text-label-sm text-outline">Llegaste al máximo de {MAX_TAGS} tags.</p>
              )}
            </div>
          </div>

                <ProductDocumentsEditor savedProduct={savedProduct} setSavedProduct={setSavedProduct} pendingDocs={pendingDocs} setPendingDocs={setPendingDocs} />
              </div>
            )}
          </div>

          {!readOnly && (
          <div className="flex gap-3 pt-2">
            <Button
              type="button"
              variant="outline"
              className="flex-1"
              onClick={() => {
                // Bloque 66 (pedido explícito): nunca cerrar dejando el
                // producto sin ninguna foto — queda pausado y sin avisar
                // resulta en vendedores que creen haber terminado.
                if (savedProduct && !savedProduct.images?.length) {
                  toast.error("Sube al menos 1 foto antes de terminar: sin fotos el producto queda pausado y no se muestra en tu tienda.");
                  return;
                }
                onClose();
              }}
            >
              {savedProduct ? "Listo" : "Cancelar"}
            </Button>
            <Button type="submit" className="flex-1" disabled={save.isPending} onClick={stopIfMissing}>
              {save.isPending ? "Guardando..." : savedProduct ? "Guardar cambios" : "Crear producto"}
            </Button>
          </div>
          )}
          </fieldset>
          {readOnly && (
            <Button type="button" variant="outline" className="w-full" onClick={onClose}>Cerrar</Button>
          )}
        </form>
        )}
      </div>

      <ConfirmModal
        open={!!removeImageTarget}
        title="¿Eliminar esta foto?"
        message="Se quita del producto de inmediato. Esta acción no se puede deshacer."
        confirmLabel={removeImage.isPending ? "Eliminando..." : "Sí, eliminar"}
        danger
        onConfirm={() => removeImage.mutate(removeImageTarget)}
        onCancel={() => setRemoveImageTarget(null)}
      />

      <UnsavedChangesModal
        open={dirtyModal.confirming}
        saving={dirtyModal.saving}
        onSave={canSaveNow ? dirtyModal.handleSaveAndClose : undefined}
        onDiscard={dirtyModal.handleDiscard}
        onCancel={dirtyModal.handleKeepEditing}
      />
    </div>
  );
}

export default function VendorProducts() {
  const { vendor, staffSectionPermissions } = useOutletContext();
  const queryClient = useQueryClient();
  // Salir de "Existencias por punto" con cambios sin guardar pide confirmación.
  const [stockDirty, setStockDirty] = useState(false);
  const [leaveStock, setLeaveStock] = useState(false);
  // Sin permiso de modificar (usuario del equipo con Productos en solo lectura): solo se ve la ficha, sin crear, editar ni borrar.
  const canWrite = canWriteSection(staffSectionPermissions ?? null, "productos");
  const [modalState, setModalState] = useState(null); // null | { mode: "new" } | { mode: "edit", product }
  // Producto cuyas ventas se están viendo (ProductSalesModal).
  const [salesTarget, setSalesTarget] = useState(null);
  const [deleteTarget, setDeleteTarget] = useState(null); // producto a eliminar, para el modal de confirmación
  const [searchParams, setSearchParams] = useSearchParams();
  // El buscador del panel llega con ?q= (texto) o ?filtro= (estado: low, out, paused, top).
  // La leyenda arranca abierta en pantallas grandes y cerrada en el celular.
  const [legendOpenAtStart] = useState(() => typeof window !== "undefined" && window.matchMedia("(min-width: 768px)").matches);
  const [stockFilter, setStockFilter] = useState(() => (["top", "low", "out", "paused", "over-quota"].includes(searchParams.get("filtro")) ? searchParams.get("filtro") : "all"));
  const [search, setSearch] = useState(() => searchParams.get("q") ?? "");
  // Cómo prefiere la tienda ver su lista: se recuerda en este navegador, por tienda, y vuelve igual la próxima vez.
  const sortKey = vendor?.id ? `baznova_products_sort_${vendor.id}` : null;
  const [sortBy, setSortBy] = useState("recent");
  useEffect(() => {
    if (!sortKey) return;
    try {
      const saved = localStorage.getItem(sortKey);
      if (PRODUCT_SORTS.some((o) => o.id === saved)) setSortBy(saved);
    } catch { /* sin almacenamiento: queda el orden por defecto */ }
  }, [sortKey]);
  function chooseSort(next) {
    setSortBy(next);
    try {
      if (sortKey) localStorage.setItem(sortKey, next);
    } catch { /* idem */ }
  }
  const [requestSortDesc, setRequestSortDesc] = useState(true);

  const { data, isLoading } = useQuery({
    queryKey: ["my-products"],
    queryFn: async () => (await api.get("/products/me/list")).data,
  });

  const { data: categories } = useQuery({
    queryKey: ["categories"],
    queryFn: async () => (await api.get("/categories")).data.categories,
  });

  // Bloque 52: el backend ya tenía POST /products/:id/activate-quota (swapProductQuota), pero ninguna pantalla lo llamaba y
  // un producto fuera del cupo no tenía forma de volver a verse. Si el cupo está lleno, el servidor saca de la vista el
  // publicado que menos merece estar, y tiene un tope de cambios por día (429 con su propio mensaje).
  const [quotaTarget, setQuotaTarget] = useState(null);
  const activateQuota = useMutation({
    mutationFn: async (id) => api.post(`/products/${id}/activate-quota`),
    onSuccess: () => {
      toast.success("Listo: tus clientes ya ven este producto.");
      setQuotaTarget(null);
      queryClient.invalidateQueries({ queryKey: ["my-products"] });
      queryClient.invalidateQueries({ queryKey: ["my-vendor"] });
    },
    onError: (err) => {
      toast.error(err.response?.data?.error ?? "No se pudo hacer visible. Intenta de nuevo.");
      setQuotaTarget(null);
    },
  });

  const deleteProduct = useMutation({
    mutationFn: async (id) => api.delete(`/products/${id}`),
    onSuccess: () => {
      toast.success("Producto eliminado");
      setDeleteTarget(null);
      queryClient.invalidateQueries({ queryKey: ["my-products"] });
      queryClient.invalidateQueries({ queryKey: ["my-vendor"] });
    },
    onError: (err) => {
      toast.error(err.response?.data?.error ?? "No se pudo eliminar.");
      setDeleteTarget(null);
    },
  });

  // Bloque 263 (pedido explícito): al elegir un producto en el buscador del panel
  // se llega con ?editar=<id> y se abre directamente ese producto para editarlo.
  const editId = searchParams.get("editar");
  useEffect(() => {
    if (!editId || isLoading) return;
    const target = (data?.products ?? []).find((p) => p.id === editId);
    if (target) setModalState({ mode: "edit", product: target });
    else toast.error("Ese producto ya no existe.");
    const next = new URLSearchParams(searchParams);
    next.delete("editar");
    setSearchParams(next, { replace: true });
  }, [editId, isLoading, data]); // eslint-disable-line react-hooks/exhaustive-deps

  // ?nuevo=1 (desde el botón "Nuevo producto" del inicio del panel y los pasos para activar el Premium): abre el
  // formulario de producto nuevo. Si el plan ya llegó a su tope, avisa lo mismo que el botón de esta página.
  const wantsNew = searchParams.get("nuevo");
  // Viene del escáner del panel: un código que la tienda no tenía. `serie` = serie de una unidad, `codigo` = código de barras del producto.
  const scannedSerial = searchParams.get("serie");
  const scannedBarcode = searchParams.get("codigo");
  useEffect(() => {
    if (!wantsNew || isLoading) return;
    const max = data?.limit;
    if (!canWrite) toast.error("Tu usuario solo puede ver los productos, no crearlos.");
    else if (max != null && countPublished(data?.products ?? []) >= max) {
      toast.error(max === 0 ? "Tu plan no permite publicar productos." : `Alcanzaste el límite de ${max} ${max === 1 ? "producto publicado" : "productos publicados"} de tu plan.`);
    } else setModalState({ mode: "new", prefill: scannedSerial ? { serial: scannedSerial } : scannedBarcode ? { barcode: scannedBarcode } : null });
    const next = new URLSearchParams(searchParams);
    next.delete("nuevo");
    next.delete("serie");
    next.delete("codigo");
    setSearchParams(next, { replace: true });
  }, [wantsNew, isLoading]); // eslint-disable-line react-hooks/exhaustive-deps

  function closeModal() {
    setModalState(null);
    queryClient.invalidateQueries({ queryKey: ["my-products"] });
    queryClient.invalidateQueries({ queryKey: ["my-vendor"] });
  }

  // Nombre del punto principal, para decir dónde queda poco.
  const { data: shopPoints } = useQuery({ queryKey: SALE_POINTS_KEY, queryFn: async () => (await api.get("/vendors/me/sale-points")).data });
  const mainPointName = shopPoints?.points?.find((x) => x.isMain)?.name ?? null;
  const hasPoints = (shopPoints?.points?.length ?? 0) > 1;
  const stockView = hasPoints && searchParams.get("vista") === "existencias";
  const showView = (view) => {
    const next = new URLSearchParams(searchParams);
    if (view) next.set("vista", view);
    else next.delete("vista");
    setSearchParams(next, { replace: true });
  };

  const products = data?.products ?? [];
  // limit null = sin tope; 0 = el plan no permite publicar (antes `data?.limit &&` tomaba el 0 como "sin límite").
  const limit = data?.limit ?? null;
  const publishedCount = countPublished(products);
  const atLimit = limit != null && publishedCount >= limit;
  // Borrar o pausar un producto publicado no pasa solo al cupo uno de los de fuera (solo placeProductInQuota y
  // recalcVendorProductQuota tocan overQuota), así que puede haber lugar libre y aun así productos "Fuera de tu plan".
  // Con lugar libre, "Hacer visible" lo publica sin sacar a ningún otro (swapProductQuota en lib/planConfig.js).
  const hasRoom = !atLimit;
  const overQuotaCount = products.filter((p) => stockStatus(p) === "over-quota").length;

  // Bloque 23: mismo criterio que outOfStockProducts/lowStockProducts en
  // vendors.controller.js (getDashboard) — solo cuenta productos activos,
  // uno pausado no necesita reponerse porque el cliente no lo ve igual.
  const lowStockCount = products.filter((p) => stockStatus(p) === "low").length;
  const outOfStockCount = products.filter((p) => stockStatus(p) === "out").length;

  // Los más vendidos: los TOP_SELLERS con más unidades vendidas (y al menos una).
  const topSellerIds = new Set(
    [...products]
      .filter((p) => (p.salesCount ?? 0) > 0)
      .sort((a, b) => b.salesCount - a.salesCount)
      .slice(0, TOP_SELLERS)
      .map((p) => p.id)
  );
  // Un producto puede tener varias etiquetas (p. ej. más vendido Y con stock bajo).
  function tagsOf(p) {
    const status = stockStatus(p);
    const tags = [];
    if (topSellerIds.has(p.id)) tags.push("top");
    tags.push(status);
    return tags;
  }
  function groupOf(p) {
    const status = stockStatus(p);
    if (status === "paused" || status === "no-photos" || status === "suspended") return "paused";
    if (status === "over-quota") return "over-quota";
    if (topSellerIds.has(p.id)) return "top";
    return status;
  }
  const pausedCount = products.filter((p) => groupOf(p) === "paused").length;

  // Texto: nombre, descripción, etiquetas de búsqueda y código de barras, sin tildes y con tolerancia a errores de tipeo
  // (lib/textMatch.js). Se combina con la pestaña de estado elegida.
  const searched = search.trim() ? products.filter((p) => productMatches(p, search)) : products;
  const filteredProducts =
    stockFilter === "top" ? searched.filter((p) => topSellerIds.has(p.id))
    : stockFilter === "low" ? searched.filter((p) => stockStatus(p) === "low")
    : stockFilter === "out" ? searched.filter((p) => stockStatus(p) === "out")
    : stockFilter === "paused" ? searched.filter((p) => groupOf(p) === "paused")
    : stockFilter === "over-quota" ? searched.filter((p) => groupOf(p) === "over-quota")
    : searched;

  // El conteo de solicitudes solo importa (y solo se muestra como columna)
  // mirando la pestaña "Sin stock" — ahí es donde el vendedor decide qué
  // reponer primero.
  const byChosenOrder = [...filteredProducts].sort((a, b) =>
    sortBy === "oldest" ? new Date(a.createdAt) - new Date(b.createdAt)
    : sortBy === "name" ? a.name.localeCompare(b.name, "es", { sensitivity: "base" })
    : new Date(b.createdAt) - new Date(a.createdAt)
  );
  const visibleProducts =
    stockFilter === "out"
      ? [...filteredProducts].sort((a, b) => {
          const diff = (a._count?.requests ?? 0) - (b._count?.requests ?? 0);
          return requestSortDesc ? -diff : diff;
        })
      : byChosenOrder;

  // Columnas de la tabla desde md; en el celular cada producto es una tarjeta de dos líneas (ver renderRow).
  const gridCols = stockFilter === "out" ? "md:grid-cols-[2.1fr_0.9fr_0.9fr_1fr_1fr_0.8fr]" : "md:grid-cols-[2.4fr_1fr_1fr_1fr_0.8fr]";

  const TABS = [
    { id: "all", label: "Todos", count: products.length },
    { id: "top", label: "Más vendidos", count: topSellerIds.size },
    { id: "low", label: "Stock bajo", count: lowStockCount },
    { id: "out", label: "Sin stock", count: outOfStockCount },
    { id: "paused", label: "Pausados", count: pausedCount },
    // Solo aparece cuando hay alguno (o si se llegó con ?filtro=over-quota), para no sumar una pestaña vacía a todas las tiendas.
    ...(overQuotaCount > 0 || stockFilter === "over-quota" ? [{ id: "over-quota", label: "Fuera de tu plan", count: overQuotaCount }] : []),
  ];
  const limitText = limit === 0 ? "Tu plan no permite publicar productos." : `Alcanzaste el límite de ${limit} ${limit === 1 ? "producto publicado" : "productos publicados"} de tu plan.`;

  return (
    <div>
      {/* Bloque 260: en celular los dos botones no caben junto al título y
          empujaban la página 60px hacia la derecha; ahora pasan a otra línea. */}
      <div className="mb-[22px] flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <IconCircle icon={Package} tone="teal" />
          <div>
            <h1 className="mb-1 font-display text-[22px] font-extrabold leading-tight tracking-tight text-on-surface sm:text-[26px]">Productos</h1>
            <p className="text-[13.5px] text-outline">
              {limit != null ? `${publishedCount} de ${limit}` : publishedCount} {publishedCount === 1 && limit == null ? "producto publicado" : "productos publicados"}
            </p>
          </div>
        </div>
        <div className="flex flex-wrap gap-2.5">
          {canWrite && (
            <Button onClick={() => (atLimit ? toast.error(limitText) : setModalState({ mode: "new" }))} className="rounded-full">
              + Nuevo producto
            </Button>
          )}
        </div>
      </div>

      {hasPoints && (
        <ChipRow className="mb-4">
          <Chip active={!stockView} onClick={() => (stockView && stockDirty ? setLeaveStock(true) : showView(null))}>Lista</Chip>
          <Chip active={stockView} onClick={() => showView("existencias")}>Existencias por punto</Chip>
        </ChipRow>
      )}
      <ConfirmModal
        open={leaveStock}
        title="¿Salir sin guardar?"
        message="Las existencias que cambiaste no se han guardado y se perderán."
        confirmLabel="Salir sin guardar"
        danger
        onConfirm={() => {
          setLeaveStock(false);
          setStockDirty(false);
          showView(null);
        }}
        onCancel={() => setLeaveStock(false)}
      />
      {stockView ? (
        <PointStockPanel canWrite={canWriteSection(staffSectionPermissions ?? null, "productos")} onDirtyChange={setStockDirty} />
      ) : (
      <>

      {/* Leyenda: qué significa cada etiqueta de color (mismos nombres y colores que
          los títulos de grupo y las etiquetas de cada producto). */}
      {/* En el celular se abre al tocarla: abierta ocupaba media pantalla antes de llegar a los productos. */}
      <details className="group mb-4 rounded-xl border border-surface-container-high/70 bg-surface-container-lowest p-3.5" open={legendOpenAtStart}>
        <summary className="flex min-h-6 cursor-pointer list-none items-center justify-between text-[12px] font-bold uppercase tracking-wide text-outline">
          Qué significa cada etiqueta
          <ChevronDown className="h-4 w-4 transition-transform group-open:rotate-180" aria-hidden="true" />
        </summary>
        <dl className="mt-2 grid grid-cols-1 gap-x-6 gap-y-2 sm:grid-cols-2">
          {[...(overQuotaCount > 0 ? ["over-quota"] : []), "top", "low", "out", "paused", "unlimited", "active"].map((id) => (
            <div key={id} className="flex items-start gap-2">
              <dt className="flex-shrink-0">
                <span className="inline-block whitespace-nowrap rounded-full px-2.5 py-1 text-[11.5px] font-bold" style={TAGS[id].style}>
                  {TAGS[id].label}
                </span>
              </dt>
              <dd className="pt-0.5 text-[12px] leading-4 text-on-surface-variant">{TAGS[id].meaning}</dd>
            </div>
          ))}
        </dl>
      </details>

      <SearchBox
        className="mb-3"
        value={search}
        onChange={(v) => {
          setSearch(v);
          const next = new URLSearchParams(searchParams);
          if (v.trim()) next.set("q", v);
          else next.delete("q");
          setSearchParams(next, { replace: true });
        }}
        placeholder="Buscar por nombre, descripción, etiqueta o código de barras"
        resultText={search.trim() ? `${filteredProducts.length} de ${products.length} productos` : undefined}
      />

      <div className="mb-3 flex items-center gap-2">
        <label htmlFor="productos-orden" className="flex-shrink-0 text-[13px] font-semibold text-on-surface-variant">Ordenar por</label>
        <select
          id="productos-orden"
          value={sortBy}
          onChange={(e) => chooseSort(e.target.value)}
          className="min-h-11 min-w-0 flex-1 rounded-xl border border-outline-variant bg-surface-container-lowest px-3 text-[13.5px] text-on-surface outline-none focus:border-primary-container sm:max-w-[260px] sm:flex-none"
        >
          {PRODUCT_SORTS.map((o) => (
            <option key={o.id} value={o.id}>{o.label}</option>
          ))}
        </select>
      </div>

      <ChipRow className="mb-4" label="Estado de los productos">
        {TABS.map((t) => (
          <Chip key={t.id} active={stockFilter === t.id} count={t.count} onClick={() => setStockFilter(t.id)}>
            {t.label}
          </Chip>
        ))}
      </ChipRow>

      {/* Bloque 195 (bug real encontrado en auditoría — responsividad: el
          contenedor tenía overflow-hidden con columnas de ancho fijo
          (gridCols), así que en pantallas angostas el contenido se recortaba
          en silencio en vez de poder verse; ahora el propio contenedor
          scrollea horizontal, mismo patrón que ya usa VendorDiscountCodes.jsx
          para su tabla) */}
      <div className="overflow-hidden rounded-2xl border border-surface-container-high/70 bg-surface-container-lowest shadow-[0_1px_2px_rgba(15,23,42,0.04),0_12px_28px_-10px_rgba(15,23,42,0.12)]">
        <div>
          <div className={`hidden ${gridCols} gap-3 bg-surface-container-low px-[22px] py-3.5 text-[11.5px] font-bold uppercase tracking-wide text-outline md:grid`}>
            <span>Producto</span><span>Precio</span><span>Stock</span><span>Etiquetas</span>
            {stockFilter === "out" && (
              <button
                onClick={() => setRequestSortDesc((d) => !d)}
                className="flex items-center gap-1 text-left normal-case text-tertiary-accent"
                title="Ordenar por más solicitado"
              >
                Solicitudes <ArrowUpDown className="h-3 w-3" />
              </button>
            )}
            <span></span>
          </div>
          {isLoading && <ListSkeleton />}
          {!isLoading && products.length === 0 && (
            <div className="p-5">
              <p className="mb-3 text-body-md text-on-surface-variant">Todavía no publicaste productos.</p>
              <EmptyHelp title="¿Cómo publico mi primer producto?">Toca "Nuevo producto", ponle nombre, precio y al menos una foto. Cuando lo guardes sale en tu tienda. Sin un producto a la vista, tu tienda no se muestra al público.</EmptyHelp>
            </div>
          )}
          {!isLoading && products.length > 0 && visibleProducts.length === 0 && (
            <p className="p-5 text-body-md text-on-surface-variant">Ningún producto coincide con este filtro.</p>
          )}
          {(() => {
            const renderRow = (p) => {
              const status = stockStatus(p);
              return (
              <div
                  key={p.id}
                  className={`grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-2 border-t border-surface-container px-4 py-3 md:gap-3 md:px-[22px] md:py-3.5 ${gridCols} ${ROW_TINT[status]}`}
                >
                  <div className="flex min-w-0 items-center gap-3">
                    {p.images?.[0] ? (
                      <img src={imgUrl(p.images[0])} alt="" className="h-11 w-11 flex-shrink-0 rounded-[9px] object-cover" />
                    ) : (
                      <div className="h-11 w-11 flex-shrink-0 rounded-[9px] bg-surface-container" />
                    )}
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5 break-words text-[13.5px] font-semibold text-on-surface">
                        {p.name}
                        {(vendor?.isRestaurant ? p.availableForTableMenu : p.hiddenFromStore) && (
                          <span className="whitespace-nowrap rounded-full bg-surface-container-high px-1.5 py-0.5 text-[10.5px] font-bold text-on-surface">
                            {!vendor?.isRestaurant ? "Oculto en tu tienda" : p.hiddenFromStore ? "Solo mesa" : "Menú QR"}
                          </span>
                        )}
                        {p.sizes?.length > 0 && (
                          <span title={`Tallas: ${p.sizes.join(", ")}`} className="rounded-full bg-tertiary-accent/10 px-1.5 py-0.5 text-[9.5px] font-bold text-tertiary-accent">
                            {p.sizes.length} tallas
                          </span>
                        )}
                      </div>
                      <div className="text-[11.5px] text-outline">{p.category?.name ?? "Sin categoría"}</div>
                      {p.offer && <ProductOfferPill offer={p.offer} />}
                    </div>
                  </div>
                  <span className="text-right text-[13.5px] font-bold text-on-surface md:text-left">{formatPrice(p.price, p.currency)}</span>
                  {/* Stock, etiquetas y solicitudes: una línea debajo del nombre en el celular, columnas propias desde md. */}
                  <div className="flex min-w-0 flex-wrap items-center gap-1.5 md:contents">
                  <span className="text-[13.5px] text-on-surface-variant"><span className="md:hidden">Stock: </span>{productStockSummary(p).unlimited ? "∞" : `${productStockSummary(p).units} u.`}{p.pointOffers?.length ? <span className="block text-[11.5px] text-outline">en {productStockSummary(p).places} {productStockSummary(p).places === 1 ? "punto" : "puntos"}</span> : null}{lowPlacesText(p, mainPointName, LOW_STOCK_THRESHOLD) && <span className="block break-words text-[11.5px] font-semibold text-secondary">{lowPlacesText(p, mainPointName, LOW_STOCK_THRESHOLD)}</span>}</span>
                  <span className="flex flex-wrap gap-1.5">
                    {tagsOf(p).map((tag) => (
                      <span key={tag} className="w-fit whitespace-nowrap rounded-full px-2.5 py-1 text-[11.5px] font-bold" style={TAGS[tag].style}>
                        {TAGS[tag].label}
                      </span>
                    ))}
                  </span>
                  {stockFilter === "out" && (
                    <span className="text-[13.5px] font-bold text-on-surface">
                      <span className="font-normal text-on-surface-variant md:hidden">Lo pidieron: </span>
                      {p._count?.requests ?? 0} {p._count?.requests === 1 ? "pedido" : "pedidos"}
                    </span>
                  )}
                  </div>
                  {status === "over-quota" && (
                    <div className="col-span-full flex flex-wrap items-center justify-between gap-2 rounded-lg bg-secondary/[0.06] px-3 py-2 order-last">
                      <span className="min-w-0 flex-1 text-[12px] text-on-surface-variant">
                        {hasRoom
                          ? "Tus clientes no lo ven. Tienes lugar libre en tu plan: toca Hacer visible para publicarlo."
                          : "Tus clientes no lo ven: tu plan ya tiene todos sus productos publicados."}
                      </span>
                      <button
                        onClick={() => setQuotaTarget(p)}
                        disabled={activateQuota.isPending}
                        className="min-h-11 rounded-full bg-primary px-4 text-[12.5px] font-bold text-white hover:bg-primary/90 disabled:opacity-60"
                      >
                        Hacer visible
                      </button>
                    </div>
                  )}
                  <div className="flex justify-end gap-1">
                    <button
                      onClick={() => setSalesTarget(p)}
                      aria-label={`Ver ventas de ${p.name}`}
                      title="Ver ventas"
                      className="flex h-11 w-11 items-center justify-center rounded-full text-on-surface-variant hover:bg-surface-container md:h-8 md:w-8"
                    >
                      <Receipt className="h-4 w-4" />
                    </button>
                    <button
                      onClick={() => setModalState({ mode: "edit", product: p })}
                      aria-label={canWrite ? `Editar ${p.name}` : `Ver ${p.name}`}
                      title={canWrite ? "Editar producto" : "Ver producto"}
                      className="flex h-11 w-11 items-center justify-center rounded-full text-tertiary-accent hover:bg-tertiary-accent/10 md:h-8 md:w-8"
                    >
                      {canWrite ? <Pencil className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                    </button>
                    {/* Soporte corrige productos, no los elimina. Sin permiso de modificar, tampoco se ofrece borrar. */}
                    {canWrite && !isSupportMode && (
                      <button
                        onClick={() => setDeleteTarget(p)}
                        aria-label={`Eliminar ${p.name}`}
                        title="Eliminar producto"
                        className="flex h-11 w-11 items-center justify-center rounded-full text-error hover:bg-error/10 md:h-8 md:w-8"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    )}
                  </div>
                </div>
              );
            };
            // "Todos" se muestra agrupado; cada filtro, como una sola lista.
            if (stockFilter !== "all") return visibleProducts.map(renderRow);
            return GROUPS.map((g) => {
              const inGroup = visibleProducts.filter((p) => groupOf(p) === g.id);
              if (inGroup.length === 0) return null;
              return (
                <div key={g.id}>
                  <div className="flex flex-wrap items-center gap-2 border-t border-surface-container bg-surface-container-low/60 px-4 py-2.5 md:px-[22px]">
                    <span className="whitespace-nowrap rounded-full px-2.5 py-1 text-[11.5px] font-bold" style={TAGS[g.id].style}>
                      {g.title} ({inGroup.length})
                    </span>
                    <span className="text-[12px] text-on-surface-variant">{TAGS[g.id].meaning}</span>
                  </div>
                  {inGroup.map(renderRow)}
                </div>
              );
            });
          })()}
        </div>
      </div>

      <div className="mt-4 flex items-center gap-2 rounded-md border border-secondary-container/25 bg-secondary-container/[0.08] px-[18px] py-3.5 text-[12.5px] text-secondary">
        {/* Sale del límite real de su plan (lo configura el admin): ni el número ni el nombre del plan van fijos aquí. */}
        💡 {limit == null
          ? "Tu plan te permite publicar productos sin límite."
          : limit === 0
            ? "Tu plan no permite publicar productos. Para publicarlos, mejora tu plan en Suscripción."
            : `Tu plan permite hasta ${limit} ${limit === 1 ? "producto publicado" : "productos publicados"}. Para publicar más, mejora tu plan en Suscripción.`}
      </div>
      </>
      )}

      {modalState && (
        <ProductModal
          product={modalState.mode === "edit" ? modalState.product : null}
          prefill={modalState.mode === "new" ? modalState.prefill : null}
          planType={data?.planType}
          isRestaurant={vendor?.isRestaurant}
          categories={categories}
          vendorCurrency={vendor?.currency}
          readOnly={!canWrite}
          onClose={closeModal}
        />
      )}

      {salesTarget && (
        <ProductSalesModal productName={salesTarget.name} endpoint={`/products/me/${salesTarget.id}/sales`} onClose={() => setSalesTarget(null)} />
      )}
      <ConfirmModal
        open={!!quotaTarget}
        title={quotaTarget ? `¿Hacer visible "${quotaTarget.name}"?` : ""}
        message={hasRoom
          ? "Tienes lugar libre en tu plan, así que ningún otro producto deja de verse. Hay un tope de cambios por día."
          : "Tu plan ya está lleno: deja de verse el producto publicado con menos ventas y valoraciones, y pasa a Fuera de tu plan. Hay un tope de cambios por día."}
        confirmLabel={activateQuota.isPending ? "Cambiando..." : "Hacer visible"}
        confirmDisabled={activateQuota.isPending}
        onConfirm={() => activateQuota.mutate(quotaTarget.id)}
        onCancel={() => setQuotaTarget(null)}
      />
      {deleteTarget && (
        <ConfirmDeleteModal
          title={`¿Eliminar "${deleteTarget.name}"?`}
          description="El producto se va a quitar de tu tienda y de cualquier menú donde aparezca."
          pending={deleteProduct.isPending}
          onConfirm={() => deleteProduct.mutate(deleteTarget.id)}
          onCancel={() => setDeleteTarget(null)}
        />
      )}
    </div>
  );
}
