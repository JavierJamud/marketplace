import { useEffect, useRef, useState } from "react";
import { EmptyHelp } from "../../components/ui/EmptyHelp.jsx";
import { Link, useOutletContext } from "react-router-dom";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { QRCodeCanvas } from "qrcode.react";
import { Download, Pencil, RefreshCw, Trash2, Check, X, UtensilsCrossed } from "lucide-react";
import { IconCircle } from "../../components/dashboard/DashboardCard.jsx";
import toast from "../../lib/toast.jsx";
import { api } from "../../lib/api.js";
import { formatElapsed } from "../../lib/duration.js";
import { formatAccountTotal } from "../../lib/format.js";
import { TableWhatsappCard } from "../../components/vendor/TableWhatsappCard.jsx";
import { ConfirmModal } from "../../components/ConfirmModal.jsx";
import { TableOrderDetailModal } from "../../components/vendor/TableOrderDetailModal.jsx";
import { CreateManualOrderModal } from "../../components/vendor/CreateManualOrderModal.jsx";
import { canWriteSection } from "../../lib/vendorSections.js";
import { PanelSkeleton } from "../../components/ui/Skeleton.jsx";
import { shareOrigin } from "../../lib/seo.js";


const KITCHEN_STATUS_LABEL = { RECEIVED: "Recibido", PREPARING: "Preparando", READY: "Listo" };

// Bloque 141 (pedido explícito, reemplaza el "QR" del Bloque anterior —
// ver el comentario que ya lo marcaba como deuda en VendorSettings.jsx:
// "el único 'QR' del proyecto, en VendorTables.jsx, era decorativo, no un
// QR de verdad"): paleta fija de colores para diferenciar mesas a simple
// vista en el panel — determinística por tableNumber (mismo color siempre
// para la misma mesa, sin persistir nada nuevo en la base de datos).
const TABLE_COLORS = ["#337475", "#8A5100", "#087A38", "#7B4FA6", "#B5442C", "#0E6BA8", "#A6437B", "#4F6B2E"];
function colorForTable(tableNumber) {
  return TABLE_COLORS[(tableNumber - 1) % TABLE_COLORS.length];
}

// Compone el logo de la tienda dentro de un círculo con borde negro —
// pedido explícito ("el QR tendrá el logotipo encerrado en un círculo, con
// borde de línea negro, chico y responsivo") — se genera UNA vez por
// vendedor (mismo logo para todas las mesas) y se reusa como
// `imageSettings.src` del QR. Si el logo falla (CORS de un link externo,
// 404, etc.) se resuelve `null` — el QR se muestra igual, sin logo en el
// centro, nunca rompe la pantalla por esto.
function buildCircularLogoDataUrl(logoUrl, size = 160) {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => {
      try {
        const canvas = document.createElement("canvas");
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext("2d");
        const radius = size / 2;

        ctx.fillStyle = "#ffffff";
        ctx.beginPath();
        ctx.arc(radius, radius, radius, 0, Math.PI * 2);
        ctx.fill();

        ctx.save();
        ctx.beginPath();
        ctx.arc(radius, radius, radius - 4, 0, Math.PI * 2);
        ctx.clip();
        const scale = Math.max(size / img.width, size / img.height);
        const w = img.width * scale;
        const h = img.height * scale;
        ctx.drawImage(img, radius - w / 2, radius - h / 2, w, h);
        ctx.restore();

        ctx.strokeStyle = "#0e1a28";
        ctx.lineWidth = size * 0.035;
        ctx.beginPath();
        ctx.arc(radius, radius, radius - ctx.lineWidth / 2, 0, Math.PI * 2);
        ctx.stroke();

        resolve(canvas.toDataURL("image/png"));
      } catch {
        resolve(null);
      }
    };
    img.onerror = () => resolve(null);
    img.src = logoUrl;
  });
}

// Rectángulo redondeado manual — Canvas2D `roundRect()` es nativo en
// navegadores recientes, pero no en todos (Safari lo suma recién en 2023),
// así que se dibuja a mano para no depender de eso.
function roundRectPath(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

// Bloque 141 (pedido explícito — "al descargar el QR, debajo, una línea
// que sale desde el mismo QR con un contenedor que muestre 'Mesa N', con
// el mismo nombre configurado en el panel"): compone en un canvas nuevo,
// más alto, el QR + una línea vertical + una etiqueta redondeada con el
// nombre de la mesa, y dispara la descarga como PNG — todo en un solo
// archivo, listo para imprimir.
function downloadTableQr(qrCanvasEl, label) {
  const qrSize = qrCanvasEl.width;
  const padding = 32;
  const lineLength = 36;
  const labelHeight = 56;
  const canvas = document.createElement("canvas");
  canvas.width = qrSize + padding * 2;
  canvas.height = qrSize + padding * 2 + lineLength + labelHeight + 12;
  const ctx = canvas.getContext("2d");

  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(qrCanvasEl, padding, padding);

  const cx = canvas.width / 2;
  const lineTop = padding + qrSize;
  const lineBottom = lineTop + lineLength;
  ctx.strokeStyle = "#0e1a28";
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(cx, lineTop);
  ctx.lineTo(cx, lineBottom);
  ctx.stroke();

  ctx.font = "bold 26px Arial, sans-serif";
  const textWidth = ctx.measureText(label).width;
  const boxW = Math.max(textWidth + 56, 120);
  const boxX = cx - boxW / 2;
  const boxY = lineBottom;
  ctx.fillStyle = "#0e1a28";
  roundRectPath(ctx, boxX, boxY, boxW, labelHeight, 14);
  ctx.fill();
  ctx.fillStyle = "#ffffff";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(label, cx, boxY + labelHeight / 2 + 1);

  const url = canvas.toDataURL("image/png");
  const a = document.createElement("a");
  a.href = url;
  a.download = `${label.toLowerCase().replace(/\s+/g, "-")}-qr.png`;
  document.body.appendChild(a);
  a.click();
  a.remove();
}

function TableCard({ table, logoDataUrl, tableUrl, canManageTable, canManageOrders }) {
  const queryClient = useQueryClient();
  const canvasRef = useRef(null);
  const [renaming, setRenaming] = useState(false);
  const [labelDraft, setLabelDraft] = useState(table.label ?? "");
  const [confirmAction, setConfirmAction] = useState(null); // "regenerate" | "delete" | null
  // Bloque 168 (pedido explícito — "las mesas ocupadas deben mostrar un
  // botón de ver pedido de la mesa y se mostrará una ventana emergente"):
  // guarda CUÁL de los pedidos de esta mesa se está viendo en detalle (o
  // null si el modal está cerrado) — una mesa puede tener más de uno.
  const [viewingOrderId, setViewingOrderId] = useState(null);
  // Bloque 173 (pedido explícito — "el camarero puede crear un nuevo
  // pedido asignado para una mesa en específico ya que a lo mejor nadie
  // pide escaneando el código"): solo tiene sentido ofrecerlo cuando la
  // mesa está libre (occupied más abajo) — si ya hay una cuenta abierta,
  // el camino es "Ver pedido" → "Agregar consumo" (TableOrderDetailModal).
  const [creatingOrder, setCreatingOrder] = useState(false);
  // Bloque 164 (pedido explícito — "debe mostrar todos los detalles como
  // qué tiempo lleva el cliente en mesa"): forzar un re-render cada 30s es
  // lo único que hace falta para que el texto de tiempo transcurrido siga
  // corriendo solo, sin depender de que la query de "my-tables" se
  // refetchee (createdAt no cambia, formatElapsed sí necesita "ahora").
  const [, forceTick] = useState(0);
  useEffect(() => {
    const id = setInterval(() => forceTick((n) => n + 1), 30000);
    return () => clearInterval(id);
  }, []);

  const label = table.label || `Mesa ${table.tableNumber}`;
  const color = colorForTable(table.tableNumber);
  const openOrder = table.tableOrders[0];
  const occupied = table.tableOrders.length > 0;
  // Solo cuentas viejas pueden tener más de una abierta en la misma mesa: se suman en el monto y se avisa.
  const amount = occupied ? formatAccountTotal(table.tableOrders.flatMap((o) => o.items ?? [])) : "";
  const accountNote = !openOrder
    ? ""
    : [
        table.outOfPlan ? "Fuera del plan: solo cobrar" : openOrder.kitchenStatus === "RECEIVED" ? "Por confirmar" : KITCHEN_STATUS_LABEL[openOrder.kitchenStatus],
        formatElapsed(openOrder.createdAt),
        table.tableOrders.length > 1 ? `${table.tableOrders.length} cuentas` : openOrder.customerName,
      ]
        .filter(Boolean)
        .join(" · ");

  const invalidate = () => queryClient.invalidateQueries({ queryKey: ["my-tables"] });

  const saveLabel = useMutation({
    mutationFn: async () => (await api.patch(`/tables/me/${table.id}`, { label: labelDraft.trim() || null })).data,
    onSuccess: () => {
      toast.success("Mesa renombrada.");
      setRenaming(false);
      invalidate();
    },
    onError: (err) => toast.error(err.response?.data?.error ?? "No se pudo renombrar la mesa."),
  });

  const regenerateQr = useMutation({
    mutationFn: async () => (await api.post(`/tables/me/${table.id}/regenerate-qr`)).data,
    onSuccess: () => {
      toast.success("QR regenerado. El anterior dejó de funcionar: reimprime el nuevo.");
      setConfirmAction(null);
      invalidate();
    },
    onError: (err) => {
      toast.error(err.response?.data?.error ?? "No se pudo regenerar el QR.");
      setConfirmAction(null);
    },
  });

  const deleteTable = useMutation({
    mutationFn: async () => api.delete(`/tables/me/${table.id}`),
    onSuccess: () => {
      toast.success("Mesa eliminada.");
      setConfirmAction(null);
      invalidate();
    },
    onError: (err) => {
      toast.error(err.response?.data?.error ?? "No se pudo eliminar la mesa.");
      setConfirmAction(null);
    },
  });

  return (
    <div
      className="rounded-lg border-t-[3px] bg-surface-container-lowest p-4 text-center shadow-sm sm:p-5"
      style={{ borderTopColor: color }}
    >
      <div className="mb-3.5 flex items-center justify-between gap-2">
        {renaming ? (
          <div className="flex flex-1 items-center gap-1">
            <input
              autoFocus
              value={labelDraft}
              onChange={(e) => setLabelDraft(e.target.value)}
              placeholder={`Mesa ${table.tableNumber}`}
              maxLength={40}
              className="h-8 min-w-0 flex-1 rounded border border-outline-variant px-2 text-[13px] outline-none focus:border-tertiary-accent"
            />
            <button onClick={() => saveLabel.mutate()} disabled={saveLabel.isPending} className="flex h-7 w-7 flex-shrink-0 items-center justify-center rounded-full text-verified hover:bg-verified/10">
              <Check className="h-4 w-4" />
            </button>
            <button onClick={() => { setRenaming(false); setLabelDraft(table.label ?? ""); }} className="flex h-7 w-7 flex-shrink-0 items-center justify-center rounded-full text-outline hover:bg-surface-container">
              <X className="h-4 w-4" />
            </button>
          </div>
        ) : canManageTable ? (
          <button onClick={() => setRenaming(true)} className="flex h-8 min-w-0 items-center gap-1.5 font-display text-base font-bold text-on-surface hover:text-tertiary-accent" title={`Renombrar ${label}`}>
            <span style={{ color }}>●</span> <span className="truncate">{label}</span> <Pencil className="h-3 w-3 flex-shrink-0 opacity-50" />
          </button>
        ) : (
          <span className="flex h-8 min-w-0 items-center gap-1.5 font-display text-base font-bold text-on-surface" title={label}>
            <span style={{ color }}>●</span> <span className="truncate">{label}</span>
          </span>
        )}
        <span
          className="flex-shrink-0 rounded-full px-2.5 py-0.5 text-[10.5px] font-bold"
          style={occupied ? { background: "rgba(138,81,0,0.12)", color: "#8A5100" } : { background: "rgba(12,174,83,0.12)", color: "#087A38" }}
        >
          {occupied ? "Ocupada" : "Libre"}
        </span>
      </div>

      {/* Bloque 171 (pedido explícito — "no debería estirar las tarjetas"): una sola franja del mismo alto, haya cuenta o no,
          así abrir una cuenta no cambia el tamaño de ninguna tarjeta. Quién pidió, qué pidió y los estados están en la ventana
          de la cuenta, a un toque. */}
      <div className="mb-3 h-[64px]">
        {openOrder ? (
          <button
            type="button"
            onClick={() => setViewingOrderId(openOrder.id)}
            aria-label={`Ver la cuenta de ${label}: ${amount}`}
            className="flex h-full w-full flex-col justify-center rounded-lg bg-secondary/10 px-3 text-left transition-colors hover:bg-secondary/[0.17]"
          >
            {/* El monto va en su propia línea y nunca se corta: si es largo (varias monedas), pasa a dos líneas más chicas. */}
            <span className={`w-full font-extrabold leading-tight text-on-surface ${amount.length > 15 ? "line-clamp-2 text-[13px]" : "text-[16px]"}`}>{amount}</span>
            <span className="flex w-full items-center justify-between gap-2">
              <span className={`min-w-0 truncate text-[11px] font-semibold ${openOrder.kitchenStatus === "RECEIVED" ? "text-error" : "text-on-surface-variant"}`}>
                {accountNote}
              </span>
              <span className="flex-shrink-0 text-[11.5px] font-bold text-tertiary-accent underline">Ver</span>
            </span>
          </button>
        ) : canManageOrders ? (
          <button
            type="button"
            onClick={() => setCreatingOrder(true)}
            className="h-full w-full rounded-lg bg-tertiary-accent/10 text-[12px] font-bold text-tertiary-accent hover:bg-tertiary-accent/20"
          >
            + Crear pedido en esta mesa
          </button>
        ) : (
          <p className="flex h-full items-center justify-center rounded-lg bg-surface-container text-[12px] font-semibold text-on-surface-variant">Sin cuenta abierta</p>
        )}
      </div>

      <div className="mx-auto mb-3 flex aspect-square w-full max-w-[150px] items-center justify-center rounded-md border border-surface-container-high bg-white p-2">
        <QRCodeCanvas
          ref={canvasRef}
          value={tableUrl}
          size={512}
          level="H"
          fgColor="#0e1a28"
          style={{ width: "100%", height: "100%" }}
          imageSettings={
            logoDataUrl
              ? { src: logoDataUrl, height: 512 * 0.22, width: 512 * 0.22, excavate: true }
              : undefined
          }
        />
      </div>

      <div className="mb-2.5 flex gap-2">
        <Link to={`/mesa/${table.qrToken}`} target="_blank" className="flex-1 rounded-[7px] bg-primary-container py-2 text-[12px] font-semibold text-white">
          Ver menú
        </Link>
        <button
          onClick={() => downloadTableQr(canvasRef.current, label)}
          className="flex flex-1 items-center justify-center gap-1 rounded-[7px] bg-secondary-container py-2 text-[12px] font-semibold text-on-secondary-container"
        >
          <Download className="h-3.5 w-3.5" /> Descargar
        </button>
      </div>
      {canManageTable && (
        <div className="flex gap-2">
          <button
            onClick={() => setConfirmAction("regenerate")}
            className="flex flex-1 items-center justify-center gap-1 rounded-[7px] bg-surface-container py-2 text-[12px] font-semibold text-on-surface-variant hover:bg-surface-container-high"
          >
            <RefreshCw className="h-3.5 w-3.5" /> Nuevo QR
          </button>
          <button
            onClick={() => setConfirmAction("delete")}
            className="flex flex-1 items-center justify-center gap-1 rounded-[7px] bg-error/10 py-2 text-[12px] font-semibold text-error hover:bg-error/20"
          >
            <Trash2 className="h-3.5 w-3.5" /> Eliminar
          </button>
        </div>
      )}

      <ConfirmModal
        open={confirmAction === "regenerate"}
        title={`¿Regenerar el QR de ${label}?`}
        message="El QR impreso que tiene esta mesa ahora mismo va a dejar de funcionar de inmediato. Vas a tener que descargar e imprimir el nuevo."
        confirmLabel={regenerateQr.isPending ? "Regenerando..." : "Regenerar"}
        confirmDisabled={regenerateQr.isPending}
        onConfirm={() => regenerateQr.mutate()}
        onCancel={() => setConfirmAction(null)}
      />
      <ConfirmModal
        open={confirmAction === "delete"}
        title={`¿Eliminar ${label}?`}
        message="Esta acción no se puede deshacer. Si la mesa tiene un pedido sin liberar todavía, no se va a poder eliminar."
        confirmLabel={deleteTable.isPending ? "Eliminando..." : "Eliminar"}
        confirmDisabled={deleteTable.isPending}
        danger
        onConfirm={() => deleteTable.mutate()}
        onCancel={() => setConfirmAction(null)}
      />

      {viewingOrderId && (
        <TableOrderDetailModal orderId={viewingOrderId} tableLabel={label} onClose={() => setViewingOrderId(null)} />
      )}
      {creatingOrder && (
        <CreateManualOrderModal
          tableId={table.id}
          tableLabel={label}
          onClose={() => setCreatingOrder(false)}
          onCreated={(order) => setViewingOrderId(order.id)}
        />
      )}
    </div>
  );
}

export default function VendorTables() {
  const queryClient = useQueryClient();
  const [logoDataUrl, setLogoDataUrl] = useState(null);
  // Bloque 185: null para dueño/admin (sin restricción) — un usuario de
  // sistema en "solo lectura" en mesas/pedidos puede seguir viendo esta
  // pantalla en vivo, pero sin ningún botón de acción real.
  const { staffSectionPermissions, isStaff, vendor: layoutVendor } = useOutletContext() ?? {};
  const canManageTable = canWriteSection(staffSectionPermissions, "mesas");
  const canManageOrders = canWriteSection(staffSectionPermissions, "mesas") || canWriteSection(staffSectionPermissions, "pedidos");

  const { data, isLoading, error: tablesError, refetch: refetchTables, isFetching: tablesFetching } = useQuery({
    queryKey: ["my-tables"],
    // { tables, totalTables, hiddenTables }: la lista trae solo las del cupo del plan (más las que aún tengan cuenta abierta).
    queryFn: async () => (await api.get("/tables/me")).data,
    // Bloque 168 (pedido explícito — "los cambios de los estados de los
    // pedidos y de las mesas ocupadas o liberadas deben ser en tiempo
    // real sin tener que recargar el sistema"): antes esta lista solo se
    // refrescaba cuando ESTE mismo vendedor hacía una acción propia — un
    // pedido nuevo de un cliente, o un cambio hecho desde otra sesión/
    // camarero, se quedaba invisible hasta un F5 manual. Bloque 185: bajado
    // de 8000 a 4000 ("todo será en tiempo real") — sigue siendo polling,
    // pero a la mitad del intervalo.
    refetchInterval: 4000,
  });

  const { data: vendor } = useQuery({
    queryKey: ["my-vendor-settings"],
    queryFn: async () => (await api.get("/vendors/me")).data.vendor,
  });

  // Cupo de mesas del plan (regla 3: el límite se ve antes de chocar con él). Sale de planFeatures de GET /vendors/me, que
  // ya trae maxTables con su interruptor aplicado (0 si el plan no incluye mesas, null sin tope). Antes el tope solo
  // aparecía en el aviso de error al tocar "Agregar mesa". Se cuentan las mesas de la lista, que son las mismas que cuenta
  // createTable en el servidor (las no eliminadas).
  const vendorInfo = vendor ?? layoutVendor;
  const planFeatures = vendorInfo?.planFeatures;
  const planHasTables = !planFeatures || !!planFeatures.allowQrTables;
  const maxTables = planFeatures ? planFeatures.maxTables ?? null : null;
  const tables = data?.tables ?? [];
  // Todas las guardadas (el tope para agregar cuenta todas) y las que el plan deja fuera.
  const tableCount = data?.totalTables ?? 0;
  const hiddenCount = data?.hiddenTables ?? 0;
  const atTableLimit = !planHasTables || (maxTables !== null && tableCount >= maxTables);

  // Bloque 141: el logo se resuelve UNA vez por vendedor (no por mesa) y se
  // reusa en todos los QR — mismo criterio de absoluta/relativa que el
  // resto del sitio (imgUrl-style).
  useEffect(() => {
    if (!vendor?.logoUrl) {
      setLogoDataUrl(null);
      return;
    }
    const url = /^https?:\/\//.test(vendor.logoUrl) ? vendor.logoUrl : `${api.defaults.baseURL}${vendor.logoUrl}`;
    let cancelled = false;
    buildCircularLogoDataUrl(url).then((dataUrl) => {
      if (!cancelled) setLogoDataUrl(dataUrl);
    });
    return () => {
      cancelled = true;
    };
  }, [vendor?.logoUrl]);

  // Bloque 168 (bug real reportado en vivo — "se agregan pero no muestra
  // nada indicando que se creó un nuevo QR para una mesa"): la mesa se
  // agregaba de verdad (al final de la lista, la próxima en número) pero
  // sin ningún aviso — quedaba en el vendedor adivinar si de verdad pasó
  // algo con solo mirar si apareció una tarjeta más.
  const addTable = useMutation({
    mutationFn: async () => (await api.post("/tables/me")).data,
    onSuccess: ({ table }) => {
      toast.success(`Se agregó la mesa #${table.tableNumber} con su propio QR.`);
      queryClient.invalidateQueries({ queryKey: ["my-tables"] });
    },
    onError: (err) => toast.error(err.response?.data?.error ?? "No se pudo agregar la mesa."),
  });

  if (isLoading) return <PanelSkeleton />;

  // Tienda que no es restaurante (o sin permiso para Mesas) que llegó por un enlace directo: se explica por qué no puede usar
  // esta sección en vez de mostrar una lista vacía con un "Agregar mesa" que el servidor rechaza.
  const blocked = tablesError?.response?.status === 403;
  if (blocked) {
    // Tres motivos distintos con su propia salida: el plan no trae mesas (details.planRequired del servidor), la tienda no es
    // restaurante, o el usuario del equipo no tiene la sección. Antes los tres decían "cambia el tipo de negocio", que no
    // ayuda a quien solo necesita otro plan o un permiso. Se distinguen por la respuesta del servidor y no por el
    // vendorInfo ya leído: al personal sin "mesas" lo frena el middleware antes de mirar si la tienda es restaurante, así que
    // con solo isRestaurant leía "cambia el tipo de negocio" en vez de "pide acceso". Y GET /tables/me no mira el plan, así
    // que deducir "plan sin mesas" del plan leído solo acertaba por casualidad. Con otros `details` (tienda bloqueada,
    // suspendida por pago, plan sin usuarios del equipo) basta el mensaje del servidor.
    const errData = tablesError.response.data;
    const details = errData?.details;
    const planBlocked = details?.planRequired === "allowQrTables";
    const notRestaurant =
      !details && (errData?.error ? errData.error === "Esta función es solo para tiendas tipo restaurante." : !!vendorInfo && !vendorInfo.isRestaurant);
    const sectionDenied = isStaff && !details && !notRestaurant;
    return (
      <div>
        <div className="mb-4 flex items-center gap-3">
          <IconCircle icon={UtensilsCrossed} tone="teal" />
          <h1 className="font-display text-[22px] font-extrabold leading-tight tracking-tight text-on-surface sm:text-[26px]">Mesas y códigos QR</h1>
        </div>
        <div className="rounded-2xl border border-surface-container-high bg-surface-container-lowest p-6 text-[14px] text-on-surface-variant">
          <p className="font-bold text-on-surface">{tablesError.response.data?.error ?? "No tienes acceso a esta sección."}</p>
          {planBlocked && (
            <>
              <p className="mt-1">Las mesas con QR sirven para que los clientes pidan desde su mesa. Para usarlas, la tienda necesita un plan que las incluya.</p>
              {isStaff ? (
                <p className="mt-1">Pide al dueño de la tienda que cambie de plan.</p>
              ) : (
                <Link to="/vendedor/verificacion" className="mt-3 inline-flex min-h-11 items-center font-bold text-tertiary-accent underline">
                  Ver planes en Suscripción
                </Link>
              )}
            </>
          )}
          {notRestaurant && (
            <>
              <p className="mt-1">
                Las mesas con QR sirven para que los clientes pidan desde su mesa.{" "}
                {isStaff
                  ? "Solo el dueño puede cambiar el tipo de negocio en Configuración."
                  : "Si tu negocio es un restaurante o cafetería, cambia el tipo de negocio en Configuración."}
              </p>
              {!isStaff && (
                <Link to="/vendedor/configuracion" className="mt-3 inline-flex min-h-11 items-center font-bold text-tertiary-accent underline">
                  Ir a Configuración
                </Link>
              )}
            </>
          )}
          {sectionDenied && <p className="mt-1">Pide al dueño de la tienda que te dé acceso a Mesas.</p>}
        </div>
      </div>
    );
  }

  // Fallo de red o del servidor sin ninguna mesa cargada: antes la pantalla quedaba vacía, sin aviso ni forma de reintentar.
  // Si ya había mesas, un fallo de un sondeo suelto no tapa la lista (se reintenta solo a los 4 s).
  if (tablesError && !data) {
    return (
      <div>
        <div className="mb-4 flex items-center gap-3">
          <IconCircle icon={UtensilsCrossed} tone="teal" />
          <h1 className="font-display text-[22px] font-extrabold leading-tight tracking-tight text-on-surface sm:text-[26px]">Mesas y códigos QR</h1>
        </div>
        <div role="alert" className="rounded-2xl border border-error/30 bg-error/[0.06] p-6 text-[14px] text-on-surface-variant">
          <p className="font-bold text-on-surface">No pudimos cargar tus mesas.</p>
          <p className="mt-1">Revisa tu conexión e inténtalo de nuevo.</p>
          <button
            type="button"
            onClick={() => refetchTables()}
            disabled={tablesFetching}
            className="mt-3 inline-flex min-h-11 items-center rounded-full bg-secondary-container px-[18px] text-[13.5px] font-bold text-on-secondary-container disabled:opacity-60"
          >
            {tablesFetching ? "Reintentando..." : "Reintentar"}
          </button>
        </div>
      </div>
    );
  }

  return (
    <div>
      <div className="mb-[22px] flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <IconCircle icon={UtensilsCrossed} tone="teal" />
          <div>
            <h1 className="mb-1 font-display text-[22px] font-extrabold leading-tight tracking-tight text-on-surface sm:text-[26px]">Mesas y códigos QR</h1>
            <p className="text-[13px] text-outline sm:text-[13.5px]">
              Cada mesa tiene un QR único y real: el cliente lo escanea, ve el menú y pide sin necesitar cuenta.
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          {/* "3 de 5 mesas": solo con tope (sin tope no hay nada que contar contra el plan). */}
          {planHasTables && maxTables !== null && maxTables > 0 && (
            <span
              className={`rounded-full px-3 py-1.5 text-[12px] font-bold ${atTableLimit ? "bg-secondary/10 text-secondary" : "bg-verified/10 text-verified-dark"}`}
            >
              {Math.min(tableCount, maxTables)} de {maxTables} {maxTables === 1 ? "mesa" : "mesas"}
            </span>
          )}
          {canManageTable && (
            <button
              onClick={() => addTable.mutate()}
              disabled={addTable.isPending || atTableLimit}
              title={atTableLimit ? "Llegaste al tope de mesas de tu plan" : undefined}
              className="min-h-11 flex-shrink-0 rounded-full bg-secondary-container px-[18px] text-[13.5px] font-bold text-on-secondary-container disabled:cursor-not-allowed disabled:bg-surface-container-high disabled:text-on-surface-variant"
            >
              + Agregar mesa
            </button>
          )}
        </div>
      </div>

      {/* Tope del plan alcanzado (o superado tras bajar de plan): se dice por qué no se puede agregar y dónde se cambia. El
          personal no puede cambiar el plan (Suscripción es solo del dueño), así que a él se le pide que avise. */}
      {((canManageTable && planHasTables && atTableLimit) || hiddenCount > 0) && (
        <div role="status" className="mb-5 rounded-xl border border-secondary/30 bg-secondary/[0.06] px-4 py-3 text-[13px] text-on-surface">
          <p>
            {hiddenCount > 0
              ? `${planHasTables && maxTables ? `Tu plan muestra hasta ${maxTables} ${maxTables === 1 ? "mesa" : "mesas"}.` : "Tu plan no incluye mesas con QR."} Tienes ${hiddenCount} ${hiddenCount === 1 ? "mesa guardada que no se muestra ni recibe" : "mesas guardadas que no se muestran ni reciben"} pedidos.`
              : maxTables === 0
                ? "Tu plan no incluye mesas nuevas."
                : `Llegaste al tope de tu plan: ${maxTables} ${maxTables === 1 ? "mesa" : "mesas"}.`}{" "}
            {hiddenCount > 0
              ? isStaff
                ? "Para usarlas, pide al dueño de la tienda que mejore el plan."
                : "Se activan solas al mejorar tu plan."
              : isStaff
                ? "Para agregar más, pide al dueño de la tienda que mejore el plan."
                : "Para agregar más, mejora tu plan."}
          </p>
          {!isStaff && (
            <Link to="/vendedor/verificacion" className="inline-flex min-h-11 items-center font-bold text-tertiary-accent underline">
              Ver planes en Suscripción
            </Link>
          )}
        </div>
      )}

      {/* Bloque 171: avisos de mesa por WhatsApp. Solo el dueño decide a qué números escribe la plataforma. */}
      {!isStaff && planHasTables && <TableWhatsappCard />}

      {/* Bloque 141 (pedido explícito — "busca alguna alternativa para
          cuando le hacen una foto al QR y lo usan desde afuera"): la
          defensa real es "Nuevo QR" en cada mesa (invalida el anterior de
          una) — se explica acá arriba, una sola vez, en vez de repetirlo
          en cada tarjeta. */}
      <div className="mb-5 rounded-lg bg-tertiary-accent/10 px-4 py-3 text-[12.5px] text-tertiary-accent">
        💡 Si sospechas que alguien fotografió y está usando el QR de una mesa desde afuera del local, toca "Nuevo QR"
        en esa mesa. El código viejo deja de funcionar al instante y puedes imprimir uno nuevo.
      </div>

      {/* Bloque 175 (pedido explícito — "quiero que la sección de mesas QR
          sea más responsiva"): antes arrancaba en 2 columnas incluso en un
          celular angosto (~360-390px) — el QR de 150px fijo + el padding de
          la tarjeta no entraban bien 2 al hilo. Ahora 1 columna hasta sm,
          y el QR pasa a ser responsivo (max-w-[150px] en vez de w-[150px]
          fijo, ver TableCard) en vez de desbordar. */}
      <div className="grid grid-cols-1 gap-[14px] sm:grid-cols-2 sm:gap-[18px] md:grid-cols-3 lg:grid-cols-4">
        {tables.map((t) => (
          <TableCard
            key={t.id}
            table={t}
            logoDataUrl={logoDataUrl}
            // Bloque 161: VITE_LAN_ORIGIN (solo en .env.development, ver ese
            // archivo) fuerza una IP de la red local en vez de
            // window.location.origin — únicamente para poder escanear el QR
            // de verdad desde un celular en el mismo WiFi durante pruebas.
            tableUrl={`${import.meta.env.VITE_LAN_ORIGIN || shareOrigin()}/mesa/${t.qrToken}`}
            canManageTable={canManageTable}
            canManageOrders={canManageOrders}
          />
        ))}
      </div>
      {data && tableCount === 0 && (
        <div>
          <p className="mb-3 text-body-md text-on-surface-variant">Todavía no agregaste ninguna mesa.</p>
          <EmptyHelp title="¿Qué es una mesa con QR?">Cada mesa de tu local tiene su propio código QR. El cliente lo escanea con el teléfono, ve tu menú y pide desde su mesa; el pedido te llega con el número de mesa.</EmptyHelp>
        </div>
      )}
    </div>
  );
}
