import { SALE_POINTS_KEY } from "../../lib/salePoints.js";
import { EmptyHelp } from "../../components/ui/EmptyHelp.jsx";
import { useRef, useState } from "react";
import { useOutletContext } from "react-router-dom";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer } from "recharts";
import toast from "../../lib/toast.jsx";
import {
  UserPlus,
  Pencil,
  KeyRound,
  History,
  X,
  CheckCircle2,
  Ban,
  AlertTriangle,
  ArrowRightLeft,
  Trash2,
  Download,
  Eye,
  Users,
  Mail,
  ClipboardList,
  Wallet,
  Banknote,
  ShoppingBag,
} from "lucide-react";
import { IconCircle } from "../../components/dashboard/DashboardCard.jsx";
import { api } from "../../lib/api.js";
import { Button } from "../../components/ui/Button.jsx";
import { Input } from "../../components/ui/Input.jsx";
import { Select } from "../../components/ui/Select.jsx";
import { ConfirmModal } from "../../components/ConfirmModal.jsx";
import { ConfirmDeleteModal } from "../../components/ConfirmDeleteModal.jsx";
import { UnsavedChangesModal } from "../../components/UnsavedChangesModal.jsx";
import { useDirtyModal } from "../../lib/useDirtyModal.js";
import { SimplePhotoCapture } from "../../components/vendor/SimplePhotoCapture.jsx";
import { PhoneInput } from "../../components/ui/PhoneInput.jsx";
import ToggleSwitch from "../../components/admin/ToggleSwitch.jsx";
import { WhatsappVerifyCard } from "../../components/WhatsappVerifyCard.jsx";
import { StaffPhoneCheck } from "../../components/vendor/StaffPhoneCheck.jsx";
import { StaffPayoutsPanel, StaffWalletSection } from "../../components/vendor/StaffPayoutsPanel.jsx";
import { TeamFunds } from "../../components/vendor/TeamFunds.jsx";
import { CommissionHoldCard } from "../../components/vendor/CommissionHoldCard.jsx";
import { StaffWhatsappPending } from "../../components/vendor/StaffWhatsappPending.jsx";
import { AssignSaleModal } from "../../components/vendor/AssignSaleModal.jsx";
import { AddFundsModal } from "../../components/vendor/AddFundsModal.jsx";
import { formatPrice } from "../../lib/format.js";
import { TeamActivityPanel } from "../../components/vendor/TeamActivityPanel.jsx";
import { SectionAccessPicker } from "../../components/vendor/SectionAccessPicker.jsx";
import { Chip } from "../../components/ui/Chip.jsx";
import { CommissionPercentField, percentValid } from "../../components/vendor/CommissionPercentField.jsx";
import { vendorSectionLabel } from "../../lib/vendorSections.js";
import { STAFF_TYPES, STAFF_TYPE_DEFAULT_SECTIONS, staffTypeLabel } from "../../lib/staffTypes.js";
import { FormSkeleton, ListSkeleton, PanelSkeleton } from "../../components/ui/Skeleton.jsx";

function imgUrl(path) {
  if (!path) return null;
  return /^https?:\/\//.test(path) ? path : `${api.defaults.baseURL}${path}`;
}
function fmtDate(iso) {
  return iso ? new Date(iso).toLocaleString("es-CU") : "Sin dato";
}
function fmtDateShort(iso) {
  return iso ? new Date(iso).toLocaleDateString("es-CU") : "Sin dato";
}
function fmtMoney(amount, currency) {
  return `${Number(amount ?? 0).toLocaleString("es-CU")} ${currency || "CUP"}`;
}

const PERIOD_TABS = [
  { key: "today", label: "Hoy" },
  { key: "week", label: "Semana" },
  { key: "month", label: "Mes" },
];

function downloadSalesCsv(sales) {
  const header = ["Fecha", "Empleado", "Producto", "Cantidad", "Precio unitario", "Total", "Nota"];
  const rows = sales.map((s) => [fmtDate(s.createdAt), s.staffName, s.productName, s.quantity, s.unitPrice, s.total, s.note ?? ""]);
  const csv = [header, ...rows].map((r) => r.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(",")).join("\n");
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `ventas-manuales-${new Date().toISOString().slice(0, 10)}.csv`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

function SalesTooltip({ active, payload, label }) {
  if (!active || !payload?.length) return null;
  return (
    <div className="rounded-2xl border border-surface-container-high/70 bg-surface-container-lowest shadow-[0_1px_2px_rgba(15,23,42,0.04),0_12px_28px_-10px_rgba(15,23,42,0.12)] px-3 py-2">
      <p className="text-[11px] font-semibold text-outline">{label}</p>
      <p className="text-[13px] font-bold text-on-surface">{fmtMoney(payload[0].value)}</p>
    </div>
  );
}

// Bloque 187: SectionAccessPicker se movió a
// components/vendor/SectionAccessPicker.jsx — lo comparte con
// AdminVendorStaffModal.jsx (antes solo vivía acá, y el admin no tenía
// forma de configurar el nivel view/manage, ver Bloque 185/187 en
// admin.controller.js).

// Fila con interruptor para las opciones de sí o no del formulario de usuario: título corto, una línea de explicación y el
// interruptor del sitio a la derecha (44 px de alto para el dedo).
function SwitchRow({ title, children, checked, onChange, disabled = false }) {
  return (
    <div className="flex items-start justify-between gap-2 rounded-2xl border border-outline-variant py-1.5 pl-3 pr-1">
      <div className="min-w-0 py-1.5">
        <p className="text-[13px] font-semibold text-on-surface">{title}</p>
        {children && <p className="mt-0.5 text-[11.5px] leading-snug text-outline">{children}</p>}
      </div>
      <ToggleSwitch isActive={checked} disabled={disabled} label={title} onToggle={() => onChange(!checked)} />
    </div>
  );
}

// "Recibe notificaciones de pedidos nuevos". Antes solo aparecía en restaurantes porque los avisos eran de pedidos de mesa;
// desde el Bloque 231 VendorLayout también monta NewRegularOrderPopup para TODAS las tiendas con la misma condición
// (sección "pedidos" + receivesOrderNotifications), así que en una tienda que no es restaurante el personal no podía
// recibir nunca el aviso de un pedido nuevo. El aviso solo llega si además tiene la sección Pedidos: se dice al lado.
function OrderNotificationsToggle({ checked, onChange, isRestaurant, hasOrdersSection, legacyHint = false, ownOnly = false }) {
  return (
    <SwitchRow title="Avisos de pedidos nuevos" checked={checked} onChange={onChange}>
      {ownOnly
        ? "Solo los pedidos con su código: sonido y aviso en pantalla, y WhatsApp al número que verifique (o correo si no llega)."
        : `Suena y aparece un aviso en pantalla cuando entra un pedido, y le llega por WhatsApp.${isRestaurant ? " Normal para meseros." : ""}`}
      {!ownOnly && !hasOrdersSection && " En pantalla solo si tiene acceso a Pedidos."}
      {legacyHint && <span className="mt-1 block font-semibold text-on-surface-variant">Actívalo para que reciba los avisos de pedidos nuevos.</span>}
    </SwitchRow>
  );
}

// Bloque 171: teléfono del usuario y avisos de mesas a su WhatsApp. En un restaurante el número va con el código de su país
// (a un número sin él no se le puede escribir).
function StaffPhoneFields({ isRestaurant, phone, onPhone, whatsappOn, onWhatsapp }) {
  if (!isRestaurant) return <Input label="Teléfono" value={phone} onChange={(e) => onPhone(e.target.value)} placeholder="+53 5555 5555" />;
  return (
    <div className="flex flex-col gap-2">
      <PhoneInput label="Teléfono (WhatsApp)" value={phone} onChange={onPhone} anyCountry />
      <div className="flex items-center justify-between gap-3">
        <span className="text-[13px] font-semibold text-on-surface">Avisos de mesas a su WhatsApp</span>
        <ToggleSwitch isActive={whatsappOn} label="Avisos de mesas a su WhatsApp" onToggle={() => onWhatsapp(!whatsappOn)} />
      </div>
      {whatsappOn && (
        <p className="text-[11.5px] text-outline">
          {hasWhatsappNumber(phone)
            ? "Al guardar aparece un código QR: la persona lo escanea con su teléfono y envía el mensaje. Sin verificarlo no le llega ningún aviso."
            : "Escribe su número de WhatsApp para poder activarlos."}
        </p>
      )}
    </div>
  );
}

// Permiso de proponer pedidos (fase 2 de agentes): el usuario registra una venta por llamada o en persona y la tienda la aprueba.
function CanCreateOrdersToggle({ checked, onChange }) {
  return (
    <SwitchRow title="Propone pedidos" checked={checked} onChange={onChange}>
      Registra ventas por llamada, WhatsApp o en persona; tú apruebas cada pedido antes de que se cree.
    </SwitchRow>
  );
}

// Permiso de crear pedidos directo: la tienda lo permite y el usuario los crea y los gestiona como la tienda, sin aprobación. No
// aplica a quien cobra comisión (esos proponen y la tienda aprueba).
function DirectOrdersToggle({ checked, onChange, blocked }) {
  return (
    <SwitchRow title="Crea pedidos directo" checked={checked && !blocked} disabled={blocked} onChange={() => onChange(!checked)}>
      {blocked
        ? "Quien cobra comisión propone el pedido y tú lo apruebas. Quita la comisión para dárselo."
        : "Registra y gestiona pedidos como la tienda, sin tu aprobación. Se le dan Pedidos (leer y escribir), Facturas y Productos."}
    </SwitchRow>
  );
}

const hasWhatsappNumber = (phone) => String(phone ?? "").replace(/\D/g, "").length >= 8;

// Confirmación del WhatsApp justo después de crear o editar al usuario.
function StaffWhatsappModal({ staff, onClose }) {
  const firstName = staff.fullName.trim().split(/\s+/)[0];
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-inverse-surface/40 p-4">
      <div className="modal-panel-6 w-full max-w-lg rounded-lg bg-surface-container-lowest p-6">
        <div className="mb-3 flex items-start justify-between gap-3">
          <h3 className="text-title-lg font-bold text-on-surface">Verifica el WhatsApp de {firstName}</h3>
          <button onClick={onClose} aria-label="Cerrar" className="flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-full text-outline hover:bg-surface-container">
            <X className="h-4 w-4" />
          </button>
        </div>
        <StaffWhatsappPending staffId={staff.id} firstName={firstName} onVerified={onClose} onSkip={onClose} />
        <p className="mt-3 text-[12px] text-outline">También se puede hacer después desde su ficha, o {firstName} desde "Mi perfil".</p>
      </div>
    </div>
  );
}

// WhatsApp sin verificar de alguien de la tienda: botón para generar el mensaje de 24 horas que se le pasa a la persona.
function StaffWhatsappBlock({ staff }) {
  const [open, setOpen] = useState(false);
  const first = staff.fullName.trim().split(/\s+/)[0];
  return (
    <div className="rounded-xl border border-surface-container-high p-3.5">
      <p className="text-[13.5px] font-bold text-on-surface">WhatsApp sin verificar</p>
      <p className="mb-2 text-[12.5px] text-on-surface-variant">
        Mientras no lo verifique, {first} no recibe avisos por WhatsApp (pedidos, fondos). Verificarlo no necesita que esté conectada ahora: le pasas un mensaje con un código y tiene 24 horas para enviarlo.
      </p>
      {open ? (
        <StaffWhatsappPending staffId={staff.id} firstName={first} onVerified={() => setOpen(false)} onSkip={() => setOpen(false)} />
      ) : (
        <Button size="sm" onClick={() => setOpen(true)}>Generar el mensaje para {first}</Button>
      )}
    </div>
  );
}

// Bloque 183 (pedido explícito — "vamos a crear una nueva sección para
// crear usuarios de sistema o administrar... también se podrán administrar
// los usuarios y poder ver el historial de qué ha hecho cada usuario"):
// formulario de alta — nombre + correo + secciones + foto. Se arma como
// FormData porque la foto viaja junto (multipart), igual que
// vendorBrandingUpload en Configuración.
// Tiendas con puntos de venta: dónde trabaja la persona. Sin dos puntos o más no aparece.
function useSalePoints() {
  const { data } = useQuery({ queryKey: SALE_POINTS_KEY, queryFn: async () => (await api.get("/vendors/me/sale-points")).data });
  return data?.points?.length > 1 ? data.points : [];
}

function StaffPointSelect({ value, onChange }) {
  const points = useSalePoints();
  if (!points.length) return null;
  return (
    <div>
      <Select label="Punto de venta donde trabaja" value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="">Toda la tienda</option>
        {points.map((p) => (
          <option key={p.id} value={p.id}>{p.name}{p.isMain ? " (principal)" : ""}</option>
        ))}
      </Select>
      <p className="mt-1 text-[12px] text-outline">
        Con un punto elegido, su caja, sus pedidos, sus avisos de pedidos y las existencias que puede cambiar son los de ese punto. El resumen y los clientes muestran toda la tienda si le das esas secciones, y con permiso en Productos puede editar la ficha completa.
      </p>
    </div>
  );
}

function CreateStaffModal({ onClose, onCreated, isRestaurant }) {
  const [pointId, setPointId] = useState("");
  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [staffType, setStaffType] = useState("");
  const [sections, setSections] = useState([]);
  const [permissions, setPermissions] = useState({});
  // Número comprobado por WhatsApp ({ id, phone }) y si la plataforma puede enviar códigos ahora (null = todavía no se sabe).
  const [phoneCheck, setPhoneCheck] = useState(null);
  const [waAvailable, setWaAvailable] = useState(null);
  // Bloque 205 (pedido explícito — "los meseros la llevarán marcada
  // predeterminadamente, pero los que son agentes de ventas no, salvo que
  // el dueño lo decida"): arranca en false — se recalcula solo apenas se
  // elige un tipo (ver handleStaffTypeChange), y el dueño la puede tocar a
  // mano en cualquier momento después.
  const [receivesOrderNotifications, setReceivesOrderNotifications] = useState(false);
  // Si el dueño ya tocó la casilla a mano, nada la vuelve a cambiar sola.
  const [notifTouched, setNotifTouched] = useState(false);
  const [whatsappTables, setWhatsappTables] = useState(false);
  const [whatsappTouched, setWhatsappTouched] = useState(false);
  const [canCreateOrders, setCanCreateOrders] = useState(false);
  const [directOrders, setDirectOrders] = useState(false);
  const [ordersOnlyOwn, setOrdersOnlyOwn] = useState(true);
  const [scopeTouched, setScopeTouched] = useState(false);
  // Porcentaje que gana de sus ventas (solo agentes de ventas).
  const [commissionPercent, setCommissionPercent] = useState("");
  const earnsCommission = staffType === "SALES_AGENT" && Number(commissionPercent.replace(",", ".")) > 0;

  const create = useMutation({
    mutationFn: async () => {
      const formData = new FormData();
      formData.append("fullName", fullName.trim());
      formData.append("email", email.trim());
      formData.append("phone", phone.trim());
      formData.append("staffType", staffType);
      formData.append("pointId", pointId);
      formData.append("receivesOrderNotifications", String(receivesOrderNotifications));
      formData.append("canCreateOrders", String(canCreateOrders));
      formData.append("directOrders", String(directOrders && !earnsCommission));
      if (staffType === "SALES_AGENT") formData.append("commissionPercent", commissionPercent.replace(",", "."));
      formData.append("ordersOnlyOwn", String(staffType === "SALES_AGENT" || ordersOnlyOwn));
      formData.append("whatsappTables", String(isRestaurant && whatsappTables && hasWhatsappNumber(phone)));
      formData.append("allowedSections", JSON.stringify(sections));
      formData.append("sectionPermissions", JSON.stringify(permissions));
      if (phoneCheck) formData.append("whatsappCheckId", phoneCheck.id);
      return (await api.post("/vendor-staff", formData, { headers: { "Content-Type": "multipart/form-data" } })).data;
    },
    onSuccess: (data) => {
      toast.success(`Se creó el usuario "${fullName.trim()}". Le mandamos las instrucciones para entrar${phoneCheck ? " por correo y por WhatsApp" : " por correo"}.`);
      onCreated(data?.staff);
    },
    onError: (err) => toast.error(err.response?.data?.error ?? "No se pudo crear el usuario."),
  });

  function toggleSection(key) {
    // Fuera de restaurantes no hay meseros: quien recibe la sección Pedidos es quien atiende los pedidos, así que la casilla
    // de avisos se marca sola al darle esa sección (en restaurantes sigue el criterio del Bloque 205, por tipo de usuario).
    if (key === "pedidos" && !isRestaurant && !notifTouched && !sections.includes(key)) setReceivesOrderNotifications(true);
    // Una sección nueva arranca en "Solo lectura": el dueño sube a "Leer y escribir" solo si lo decide.
    if (!sections.includes(key)) setPermissions((prev) => ({ ...prev, [key]: prev[key] ?? "view" }));
    setSections((prev) => (prev.includes(key) ? prev.filter((s) => s !== key) : [...prev, key]));
  }
  function setLevel(key, level) {
    setPermissions((prev) => ({ ...prev, [key]: level }));
  }
  // Poder proponer pedidos pide ver los pedidos propios, sus facturas y los productos: se le dan en "Solo lectura" (el dueño
  // le sube Facturas o Pedidos a "Leer y escribir" si quiere que facture él mismo).
  function changeDirectOrders(on) {
    setDirectOrders(on);
    if (!on) return;
    setSections((prev) => [...new Set([...prev, "pedidos", "facturas", "productos"])]);
    setPermissions((prev) => ({ facturas: "view", productos: "view", ...prev, pedidos: "manage" }));
  }
  function changeCanCreateOrders(on) {
    setCanCreateOrders(on);
    if (!on) return;
    const needed = ["pedidos", "facturas", "productos"];
    setSections((prev) => [...new Set([...prev, ...needed])]);
    setPermissions((prev) => ({ ...Object.fromEntries(needed.map((k) => [k, "view"])), ...prev }));
  }
  // Bloque 200 (pedido explícito — "cuando se crea un usuario con agente de
  // ventas, automáticamente se debe habilitar una sección en el perfil del
  // usuario"): elegir un tipo PRECARGA su(s) sección(es) por default —
  // union con lo que ya estaba tildado, nunca las saca si el vendedor las
  // destilda después (esto solo agrega, una vez).
  // Bloque 205: también recalcula el default de "recibe notificaciones de
  // pedidos" — mesero -> prendida, agente de ventas -> apagada.
  function handleStaffTypeChange(next) {
    setStaffType(next);
    const defaults = STAFF_TYPE_DEFAULT_SECTIONS[next] ?? [];
    // Las secciones propias del tipo (mesas del mesero, productos asignados del agente) quedan con el permiso completo que su trabajo necesita.
    if (defaults.length > 0) setSections((prev) => [...new Set([...prev, ...defaults])]);
    // Un mesero atiende pedidos de la tienda; los demás, por defecto, ven solo lo suyo (el dueño lo cambia abajo).
    if (!scopeTouched) setOrdersOnlyOwn(next !== "WAITER");
    // A un mesero se le ofrecen ya encendidos los avisos de mesas por WhatsApp (el dueño puede apagarlos).
    if (isRestaurant && !whatsappTouched) setWhatsappTables(next === "WAITER");
    // Un agente que solo ve los pedidos con su código arranca recibiendo el aviso de cada uno (si no lo toca el dueño).
    if (!notifTouched && next === "SALES_AGENT" && ordersOnlyOwn) setReceivesOrderNotifications(true);
    // Fuera de restaurantes el valor por defecto lo decide la sección Pedidos (ver toggleSection), no el tipo de usuario.
    if (notifTouched || !isRestaurant) return;
    setReceivesOrderNotifications(next === "WAITER");
  }

  // Bloque 200 (pedido explícito — "no es obligatorio asignarle acceso a
  // ninguna de las sesiones, ya que normalmente sin acceso, cuando acceden
  // podrán ver la sección de mi perfil"): ya no exige sections.length > 0.
  // Con teléfono, el número tiene que estar verificado por WhatsApp (salvo que la plataforma no pueda enviar códigos ahora).
  const phoneFilled = phone.trim().length > 0;
  // Verificar el WhatsApp antes ya no es obligatorio: se crea y, al terminar, se le pasa un mensaje con un código de 24 horas.
  const phoneOk = !phoneFilled || hasWhatsappNumber(phone);
  const canSubmit = fullName.trim().length > 1 && /\S+@\S+\.\S+/.test(email) && phoneOk && (staffType !== "SALES_AGENT" || percentValid(commissionPercent));

  // Bloque 196: snapshot del borrador (blanco, siempre "crear nuevo") con el
  // que se abrió el modal — photoBlob es un Blob (no serializa bien contra
  // sí mismo con JSON.stringify), así que se compara su sola presencia, no
  // su contenido.
  const initialFormSnapshot = useRef(
    JSON.stringify({ fullName, email, phone, staffType, pointId, sections, permissions, receivesOrderNotifications, whatsappTables, canCreateOrders, directOrders, ordersOnlyOwn, commissionPercent })
  );
  const isDirty =
    JSON.stringify({ fullName, email, phone, staffType, pointId, sections, permissions, receivesOrderNotifications, whatsappTables, canCreateOrders, directOrders, ordersOnlyOwn, commissionPercent }) !==
    initialFormSnapshot.current;
  const dirtyModal = useDirtyModal({ isDirty, onClose, onSave: canSubmit ? () => create.mutateAsync() : undefined });

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-inverse-surface/40 p-4"
      onClick={dirtyModal.handleBackdropClick}
    >
      <div className="modal-panel-6 w-full max-w-lg rounded-lg bg-surface-container-lowest p-6">
        <div className="mb-4 flex items-start justify-between">
          <h3 className="text-title-lg font-bold text-on-surface">Crear usuario de sistema</h3>
          <button onClick={onClose} className="flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-full text-outline hover:bg-surface-container">
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex flex-col gap-3.5">
          <Input data-guard="name" label="Nombre completo" value={fullName} onChange={(e) => setFullName(e.target.value)} placeholder="Ej.: Ana Pérez" />
          <Input
            label="Correo electrónico"
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="ana@ejemplo.com"
          />
          <p className="text-[12px] text-outline">
            Le vamos a mandar la invitación a este correo. Al entrar por primera vez crea su propia contraseña con un código (nunca la
            defines tú), se toma una foto y confirma sus datos. Hasta entonces no puede usar el panel.
          </p>
          <StaffPhoneFields
            isRestaurant={isRestaurant}
            phone={phone}
            onPhone={setPhone}
            whatsappOn={whatsappTables}
            onWhatsapp={(v) => {
              setWhatsappTouched(true);
              setWhatsappTables(v);
            }}
          />
          <StaffPhoneCheck phone={phone} value={phoneCheck} onChange={setPhoneCheck} onAvailability={setWaAvailable} />

          <Select label="Tipo de usuario" value={staffType} onChange={(e) => handleStaffTypeChange(e.target.value)}>
            {STAFF_TYPES.filter((t) => t.key !== "WAITER" || isRestaurant).map((t) => (
              <option key={t.key} value={t.key}>
                {t.label}
              </option>
            ))}
          </Select>
          {staffType && (
            <p className="text-[12px] text-outline">
              Le habilitamos ya mismo la sección que necesita. Puedes sumarle o sacarle otras abajo.
            </p>
          )}

          {/* Bloque 205 (pedido explícito: "especificar si el usuario recibe las notificaciones de nuevos pedidos... los
              meseros la llevarán marcada predeterminadamente, pero los agentes de ventas no"). Se muestra en todas las
              tiendas: ver OrderNotificationsToggle. */}
          <StaffPointSelect value={pointId} onChange={setPointId} />

          <OrderNotificationsToggle
            checked={receivesOrderNotifications}
            onChange={(v) => {
              setNotifTouched(true);
              setReceivesOrderNotifications(v);
            }}
            isRestaurant={isRestaurant}
            hasOrdersSection={sections.includes("pedidos")}
            ownOnly={staffType === "SALES_AGENT" && ordersOnlyOwn}
          />
          <DirectOrdersToggle checked={directOrders} onChange={changeDirectOrders} blocked={earnsCommission} />
          <CanCreateOrdersToggle checked={canCreateOrders} onChange={changeCanCreateOrders} />
          {staffType === "SALES_AGENT" && <CommissionPercentField value={commissionPercent} onChange={setCommissionPercent} />}

          <SectionAccessPicker
            sections={sections}
            permissions={permissions}
            onToggleSection={toggleSection}
            onSetLevel={setLevel}
            scopeOwn={ordersOnlyOwn}
            scopeLocked={staffType === "SALES_AGENT"}
            onScopeChange={(own) => {
              setScopeTouched(true);
              setOrdersOnlyOwn(own);
            }}
          />

          {/* Bloque 202: "Agentes de Ventas"/"Productos Asignados" ya no
              vive acá — un agente de ventas recién creado no tiene nada
              asignado todavía; en cuanto se le reasigne stock desde su
              tarjeta más abajo, la sección se le habilita sola. */}

        </div>

        {phoneFilled && !phoneOk && (
          <p className="mt-4 text-[12.5px] font-semibold text-on-surface-variant">
            {hasWhatsappNumber(phone) ? "Verifica el WhatsApp de este número para poder crear el usuario." : "Escribe el número completo, con el código del país."}
          </p>
        )}
        <Button className="mt-5 w-full" disabled={!canSubmit || create.isPending} onClick={() => create.mutate()}>
          {create.isPending ? "Creando..." : "Crear usuario"}
        </Button>
      </div>

      <UnsavedChangesModal
        open={dirtyModal.confirming}
        saving={dirtyModal.saving}
        onSave={canSubmit ? dirtyModal.handleSaveAndClose : undefined}
        onDiscard={dirtyModal.handleDiscard}
        onCancel={dirtyModal.handleKeepEditing}
      />
    </div>
  );
}

// Bloque 183: editar nombre/correo/secciones/estado de un usuario ya
// existente — nunca su contraseña (eso es "Restablecer contraseña" aparte,
// ver el botón dedicado en la fila).
// Bloque 200 (pedido explícito — "al editar un usuario se debe poder editar
// todos los datos desde el panel de vendedor y también la foto de perfil
// si el dueño del negocio desea"): antes solo CreateStaffModal tenía
// SimplePhotoCapture — /vendor-staff/:id/photo (uploadMyStaffPhoto,
// backend) ya existía desde Bloque 183, pero ningún botón de acá lo
// llamaba nunca. La foto se sube aparte (multipart, endpoint propio) DESPUÉS
// del PATCH normal (JSON) — 2 llamadas en cadena, solo si el vendedor de
// verdad tocó "Cambiar foto" (photoBlob no queda null si no la tocó).
function EditStaffModal({ staff, onClose, onSaved, isRestaurant }) {
  const [fullName, setFullName] = useState(staff.fullName);
  const [email, setEmail] = useState(staff.email);
  const [phone, setPhone] = useState(staff.phone ?? "");
  const [staffType, setStaffType] = useState(staff.staffType ?? "");
  const [pointId, setPointId] = useState(staff.pointId ?? "");
  const [sections, setSections] = useState(staff.allowedSections);
  const [permissions, setPermissions] = useState(staff.sectionPermissions ?? {});
  const [receivesOrderNotifications, setReceivesOrderNotifications] = useState(!!staff.receivesOrderNotifications);
  const [notifTouched, setNotifTouched] = useState(false);
  const [whatsappTables, setWhatsappTables] = useState(!!staff.whatsappTables);
  const [canCreateOrders, setCanCreateOrders] = useState(!!staff.canCreateOrders);
  const [ordersOnlyOwn, setOrdersOnlyOwn] = useState(!!staff.ordersOnlyOwn);
  const [commissionPercent, setCommissionPercent] = useState(staff.commissionPercent != null ? String(Number(staff.commissionPercent)) : "");
  const earnsCommission = staffType === "SALES_AGENT" && Number(commissionPercent.replace(",", ".")) > 0;
  const [directOrders, setDirectOrders] = useState(!!staff.directOrders);
  // El personal que ya tenía Pedidos en una tienda que no es restaurante quedó con el aviso apagado: la casilla no se mostraba
  // y el servidor solo lo encendía para meseros. Como la sección ya viene marcada, toggleSection no lo enciende solo; se le
  // explica al dueño hasta que toque la casilla (sin migración de datos, para no encender avisos que nadie pidió).
  const showLegacyNotifHint =
    !isRestaurant && !staff.receivesOrderNotifications && !notifTouched && !receivesOrderNotifications && sections.includes("pedidos");
  const [changingPhoto, setChangingPhoto] = useState(false);
  const [photoBlob, setPhotoBlob] = useState(null);

  const save = useMutation({
    mutationFn: async () => {
      const result = (
        await api.patch(`/vendor-staff/${staff.id}`, {
          fullName: fullName.trim(),
          email: email.trim(),
          phone: phone.trim(),
          staffType: staffType || null,
          pointId: pointId || null,
          receivesOrderNotifications,
          canCreateOrders,
          directOrders: directOrders && !earnsCommission,
          ...(staffType === "SALES_AGENT" && percentValid(commissionPercent) ? { commissionPercent: Number(commissionPercent.replace(",", ".")) } : {}),
          ordersOnlyOwn: staffType === "SALES_AGENT" || ordersOnlyOwn,
          ...(isRestaurant ? { whatsappTables: whatsappTables && hasWhatsappNumber(phone) } : {}),
          allowedSections: sections,
          sectionPermissions: permissions,
        })
      ).data;
      if (photoBlob) {
        const formData = new FormData();
        formData.append("photo", photoBlob, "foto.jpg");
        await api.post(`/vendor-staff/${staff.id}/photo`, formData, { headers: { "Content-Type": "multipart/form-data" } });
      }
      return result;
    },
    onSuccess: (data) => {
      toast.success("Usuario actualizado.");
      onSaved(data?.staff);
    },
    onError: (err) => toast.error(err.response?.data?.error ?? "No se pudo actualizar."),
  });

  function toggleSection(key) {
    // Mismo criterio que al crear: fuera de restaurantes, darle Pedidos marca la casilla de avisos si nadie la tocó.
    if (key === "pedidos" && !isRestaurant && !notifTouched && !sections.includes(key)) setReceivesOrderNotifications(true);
    // Una sección que se agrega arranca en "Solo lectura".
    if (!sections.includes(key)) setPermissions((prev) => ({ ...prev, [key]: prev[key] ?? "view" }));
    setSections((prev) => (prev.includes(key) ? prev.filter((s) => s !== key) : [...prev, key]));
  }
  function setLevel(key, level) {
    setPermissions((prev) => ({ ...prev, [key]: level }));
  }
  function changeDirectOrders(on) {
    setDirectOrders(on);
    if (!on) return;
    setSections((prev) => [...new Set([...prev, "pedidos", "facturas", "productos"])]);
    setPermissions((prev) => ({ facturas: "view", productos: "view", ...prev, pedidos: "manage" }));
  }
  function changeCanCreateOrders(on) {
    setCanCreateOrders(on);
    if (!on) return;
    const needed = ["pedidos", "facturas", "productos"].filter((k) => !sections.includes(k));
    if (needed.length === 0) return;
    setSections((prev) => [...new Set([...prev, ...needed])]);
    setPermissions((prev) => ({ ...Object.fromEntries(needed.map((k) => [k, "view"])), ...prev }));
  }
  function handleStaffTypeChange(next) {
    setStaffType(next);
    const defaults = (STAFF_TYPE_DEFAULT_SECTIONS[next] ?? []).filter((k) => !sections.includes(k));
    if (defaults.length > 0) setSections((prev) => [...new Set([...prev, ...defaults])]);
  }

  // Bloque 196: mismo mecanismo de snapshot-en-ref que ProductModal — el
  // borrador arranca con los datos reales del staff (no en blanco, a
  // diferencia de "crear").
  const initialFormSnapshot = useRef(
    JSON.stringify({ fullName, email, phone, staffType, pointId, sections, permissions, receivesOrderNotifications, whatsappTables, canCreateOrders: !!staff.canCreateOrders, directOrders: !!staff.directOrders, ordersOnlyOwn: !!staff.ordersOnlyOwn, commissionPercent: staff.commissionPercent != null ? String(Number(staff.commissionPercent)) : "", hasPhoto: false })
  );
  const isDirty =
    JSON.stringify({ fullName, email, phone, staffType, pointId, sections, permissions, receivesOrderNotifications, whatsappTables, canCreateOrders, directOrders, ordersOnlyOwn, commissionPercent, hasPhoto: !!photoBlob }) !==
    initialFormSnapshot.current;
  // Bloque 200: ya no exige sections.length > 0 — ver el mismo criterio en
  // CreateStaffModal.
  const canSaveNow = staffType !== "SALES_AGENT" || commissionPercent.trim() === "" || percentValid(commissionPercent);
  const dirtyModal = useDirtyModal({ isDirty, onClose, onSave: canSaveNow ? () => save.mutateAsync() : undefined });

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-inverse-surface/40 p-4"
      onClick={dirtyModal.handleBackdropClick}
    >
      <div className="modal-panel-6 w-full max-w-lg rounded-lg bg-surface-container-lowest p-6">
        <div className="mb-4 flex items-start justify-between">
          <h3 className="text-title-lg font-bold text-on-surface">Editar usuario</h3>
          <button onClick={onClose} className="flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-full text-outline hover:bg-surface-container">
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="flex flex-col gap-3.5">
          <Input data-guard="name" label="Nombre completo" value={fullName} onChange={(e) => setFullName(e.target.value)} />
          <Input label="Correo electrónico" type="email" value={email} onChange={(e) => setEmail(e.target.value)} />
          <StaffPhoneFields isRestaurant={isRestaurant} phone={phone} onPhone={setPhone} whatsappOn={whatsappTables} onWhatsapp={setWhatsappTables} />
          <Select label="Tipo de usuario" value={staffType} onChange={(e) => handleStaffTypeChange(e.target.value)}>
            {STAFF_TYPES.filter((t) => t.key !== "WAITER" || isRestaurant).map((t) => (
              <option key={t.key} value={t.key}>
                {t.label}
              </option>
            ))}
          </Select>

          <StaffPointSelect value={pointId} onChange={setPointId} />

          <OrderNotificationsToggle
            checked={receivesOrderNotifications}
            onChange={(v) => {
              setNotifTouched(true);
              setReceivesOrderNotifications(v);
            }}
            isRestaurant={isRestaurant}
            hasOrdersSection={sections.includes("pedidos")}
            ownOnly={staffType === "SALES_AGENT" && ordersOnlyOwn}
            legacyHint={showLegacyNotifHint}
          />
          <DirectOrdersToggle checked={directOrders} onChange={changeDirectOrders} blocked={earnsCommission} />
          <CanCreateOrdersToggle checked={canCreateOrders} onChange={changeCanCreateOrders} />
          {staffType === "SALES_AGENT" && <CommissionPercentField value={commissionPercent} onChange={setCommissionPercent} legacy={staff.commissionPercent == null && commissionPercent.trim() === ""} />}

          <SectionAccessPicker
            sections={sections}
            permissions={permissions}
            onToggleSection={toggleSection}
            onSetLevel={setLevel}
            scopeOwn={ordersOnlyOwn}
            scopeLocked={staffType === "SALES_AGENT"}
            onScopeChange={setOrdersOnlyOwn}
          />

          <div>
            <span className="mb-1.5 block text-label-md text-on-surface-variant">Foto de perfil</span>
            {!changingPhoto ? (
              <div className="flex items-center gap-3">
                {staff.photoUrl ? (
                  <img src={imgUrl(staff.photoUrl)} alt={staff.fullName} className="h-12 w-12 flex-shrink-0 rounded-full object-cover" />
                ) : (
                  <div className="flex h-12 w-12 flex-shrink-0 items-center justify-center rounded-full bg-secondary-container font-display text-lg font-bold text-on-secondary-container">
                    {staff.fullName.charAt(0).toUpperCase()}
                  </div>
                )}
                <button type="button" onClick={() => setChangingPhoto(true)} className="text-[12.5px] font-bold text-tertiary-accent">
                  Cambiar foto
                </button>
              </div>
            ) : (
              <SimplePhotoCapture onCaptured={setPhotoBlob} />
            )}
          </div>
        </div>
        <Button className="mt-5 w-full" disabled={save.isPending} onClick={() => save.mutate()}>
          {save.isPending ? "Guardando..." : "Guardar cambios"}
        </Button>
      </div>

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

// Bloque 183 (pedido explícito — "poder ver qué ha hecho cada usuario... a
// qué hora accedió, a qué hora se cerró la sesión"): 2 pestañas chicas en
// vez de 2 modales separados — mismo id, mismo header.
function StaffHistoryModal({ staff, onClose }) {
  const [tab, setTab] = useState("activity");
  const { data: activity } = useQuery({
    queryKey: ["staff-activity", staff.id],
    queryFn: async () => (await api.get(`/vendor-staff/${staff.id}/activity`)).data.activity,
    enabled: tab === "activity",
  });
  const { data: sessions } = useQuery({
    queryKey: ["staff-sessions", staff.id],
    queryFn: async () => (await api.get(`/vendor-staff/${staff.id}/sessions`)).data.sessions,
    enabled: tab === "sessions",
  });

  return (
    // Bloque 196: solo lectura (actividad/sesiones), sin ningún borrador —
    // cierra directo al hacer clic afuera.
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-inverse-surface/40 p-4"
      onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}
    >
      <div className="modal-panel-6 w-full max-w-lg rounded-lg bg-surface-container-lowest p-6">
        <div className="mb-3 flex items-start justify-between">
          <h3 className="text-title-lg font-bold text-on-surface">{staff.fullName}</h3>
          <button onClick={onClose} className="flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-full text-outline hover:bg-surface-container">
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="mb-4 flex gap-2">
          <button
            onClick={() => setTab("activity")}
            className={`rounded-full px-3.5 py-1.5 text-[12.5px] font-bold ${tab === "activity" ? "bg-tertiary-accent/10 text-tertiary-accent" : "text-outline"}`}
          >
            Actividad
          </button>
          <button
            onClick={() => setTab("sessions")}
            className={`rounded-full px-3.5 py-1.5 text-[12.5px] font-bold ${tab === "sessions" ? "bg-tertiary-accent/10 text-tertiary-accent" : "text-outline"}`}
          >
            Sesiones
          </button>
        </div>

        {tab === "activity" && (
          <div className="flex flex-col gap-2">
            {activity?.length === 0 && <p className="text-body-md text-on-surface-variant">Todavía no hizo nada.</p>}
            {activity?.map((entry) => (
              <div key={entry.id} className="flex items-center justify-between gap-2 rounded-md border border-surface-container-high p-2.5 text-[12.5px]">
                <span className="text-on-surface">{entry.description}</span>
                <span className="flex-shrink-0 text-outline">{fmtDate(entry.createdAt)}</span>
              </div>
            ))}
          </div>
        )}

        {tab === "sessions" && (
          <div className="flex flex-col gap-2">
            {sessions?.length === 0 && <p className="text-body-md text-on-surface-variant">Todavía no inició sesión.</p>}
            {sessions?.map((s) => (
              <div key={s.id} className="rounded-md border border-surface-container-high p-2.5 text-[12.5px]">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-on-surface">Entró: {fmtDate(s.createdAt)}</span>
                  {s.revokedAt ? (
                    <span className="text-error">Cerró: {fmtDate(s.revokedAt)}</span>
                  ) : (
                    <span className="text-verified">Activa</span>
                  )}
                </div>
                <p className="mt-0.5 text-outline">Última actividad: {fmtDate(s.lastUsedAt)}</p>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

// Bloque 204 (pedido explícito — "no es bueno que se muestre una tarjeta de
// presentación para el usuario cargada de tanta configuración, mejor
// mostrar la tarjeta y un botón de ver para entrar a más configuraciones de
// ese usuario"): tarjeta mínima — foto, nombre, estado, un resumen de una
// línea de su stock si tiene — y un solo botón "Ver" que abre
// StaffDetailModal con todo lo demás (editar, resetear contraseña,
// activar/desactivar, reasignar stock, y el detalle producto por producto).
// Dónde va cada usuario: invitado (todavía no entró), por confirmar (falta su foto y sus datos), con una solicitud de revisión
// pendiente, activo o desactivado.
const STATUS_CHIP = {
  ACTIVE: { label: "Activo", style: { background: "rgba(12,174,83,0.12)", color: "#087A38" } },
  INVITED: { label: "Invitado", style: { background: "rgba(51,116,117,0.12)", color: "#25595a" } },
  PROFILE_PENDING: { label: "Falta confirmar", style: { background: "rgba(255,159,0,0.16)", color: "#7a4a00" } },
  REVIEW: { label: "Pide revisión", style: { background: "rgba(255,159,0,0.2)", color: "#7a4a00" } },
  INACTIVE: { label: "Inactivo", style: { background: "rgba(186,26,26,0.1)", color: "#ba1a1a" } },
};
function StaffStatusChip({ status, isActive }) {
  const chip = STATUS_CHIP[status ?? (isActive ? "ACTIVE" : "INACTIVE")] ?? STATUS_CHIP.ACTIVE;
  return (
    <span className="flex-shrink-0 rounded-full px-2.5 py-0.5 text-[10.5px] font-bold" style={chip.style}>
      {chip.label}
    </span>
  );
}

function StaffCard({ staff, wallet, onView, onAssign, onFunds }) {
  const photo = imgUrl(staff.photoUrl);
  const hasSalesStats = staff.allocatedTotal !== undefined;
  const balances = wallet?.balances ?? [];
  const quick = "flex min-h-11 flex-auto items-center justify-center gap-1.5 whitespace-nowrap rounded-[9px] bg-surface-container px-2.5 text-[12px] font-bold text-on-surface-variant hover:bg-secondary-container hover:text-on-secondary-container";

  return (
    <div className="flex w-full flex-col gap-3 rounded-2xl border border-surface-container-high/70 bg-surface-container-lowest p-4 text-left shadow-[0_1px_2px_rgba(15,23,42,0.04),0_12px_28px_-10px_rgba(15,23,42,0.12)] transition hover:border-tertiary-accent/40">
      <button type="button" onClick={() => onView(staff)} className="flex flex-col gap-3 text-left" aria-label={`Ver a ${staff.fullName}`}>
      <div className="flex items-center gap-3">
        {photo ? (
          <img src={photo} alt={staff.fullName} className="h-12 w-12 flex-shrink-0 rounded-full object-cover" />
        ) : (
          <div className="flex h-12 w-12 flex-shrink-0 items-center justify-center rounded-full bg-secondary-container font-display text-lg font-bold text-on-secondary-container">
            {staff.fullName.charAt(0).toUpperCase()}
          </div>
        )}
        <div className="min-w-0 flex-1">
          <p className="truncate text-body-md font-bold text-on-surface">{staff.fullName}</p>
          <p className="truncate text-[12px] text-outline">{staff.email}</p>
        </div>
        <StaffStatusChip status={staff.status} isActive={staff.isActive} />
      </div>

      {staff.phone && !staff.whatsappConfirmed && (
        <p className="w-fit rounded-full bg-secondary/10 px-2.5 py-0.5 text-[11px] font-bold text-on-surface">WhatsApp sin confirmar</p>
      )}

      {hasSalesStats && staff.productsClaimed > 0 && (
        <p className="text-[12px] text-outline">
          <span className="font-bold text-on-surface">{staff.productsClaimed}</span> producto(s) asignado(s) ·{" "}
          <span className="font-bold text-on-surface">{staff.remainingTotal}</span> unidad(es) le queda(n)
        </p>
      )}

      </button>

      {/* Lo que lleva ganado, a la vista: acumulado, disponible y retenido (en proceso). */}
      {staff.staffType === "SALES_AGENT" || balances.length > 0 ? (
        <div className="rounded-xl bg-surface-container/60 px-3 py-2">
          <p className="text-[11.5px] font-bold uppercase tracking-wide text-outline">
            {staff.commissionPercent != null ? `Gana ${Number(staff.commissionPercent)} % de sus ventas` : "Sin porcentaje definido"}
          </p>
          {balances.length === 0 ? (
            <p className="text-[12.5px] text-on-surface-variant">Todavía no ha ganado nada.</p>
          ) : (
            balances.map((b) => (
              <p key={b.currency} className="text-[12.5px] text-on-surface-variant">
                <span className="text-[15px] font-extrabold text-on-surface">{formatPrice(b.total, b.currency)}</span> acumulado · {formatPrice(b.available, b.currency)} disponible
                {b.processing > 0 && <> · <span className="font-semibold text-on-secondary-container">{formatPrice(b.processing, b.currency)} retenido</span></>}
              </p>
            ))
          )}
        </div>
      ) : null}

      <div className="flex flex-wrap gap-2">
        <button type="button" onClick={() => onView(staff)} className={quick}>
          <Eye className="h-3.5 w-3.5" aria-hidden="true" /> Ver
        </button>
        {staff.isActive && staff.agentCode && (
          <button type="button" onClick={() => onAssign(staff)} className={quick}>
            <ClipboardList className="h-3.5 w-3.5" aria-hidden="true" /> Asignar venta
          </button>
        )}
        {staff.isActive && (
          <button type="button" onClick={() => onFunds(staff)} className={quick}>
            <Wallet className="h-3.5 w-3.5" aria-hidden="true" /> Agregar fondos
          </button>
        )}
      </div>
    </div>
  );
}

const FIELD_LABEL = { fullName: "Nombre", email: "Correo", phone: "Teléfono" };

// Solicitudes de un usuario que, al entrar por primera vez, vio algo mal en sus datos. La tienda las corrige (con lo que pidió
// la persona o lo que ajuste) o las rechaza con un mensaje; la persona recibe un correo y sigue desde ahí.
function StaffReviewsPanel({ onChanged }) {
  const queryClient = useQueryClient();
  const { data } = useQuery({
    queryKey: ["my-staff-reviews"],
    queryFn: async () => (await api.get("/vendor-staff/reviews")).data,
    refetchInterval: 15000,
  });
  const [open, setOpen] = useState(null); // { review, action }
  const [note, setNote] = useState("");
  const [values, setValues] = useState({});

  const resolve = useMutation({
    mutationFn: async () => (await api.post(`/vendor-staff/reviews/${open.review.id}/resolve`, { action: open.action, note: note.trim() || undefined, ...(open.action === "apply" ? { values } : {}) })).data,
    onSuccess: () => {
      toast.success(open.action === "apply" ? "Datos corregidos. Le avisamos a la persona." : "Solicitud rechazada. Le avisamos a la persona.");
      const phoneChanged = open.action === "apply" && (values.phone ?? "").trim() !== "";
      setOpen(null);
      queryClient.invalidateQueries({ queryKey: ["my-staff-reviews"] });
      onChanged(phoneChanged);
    },
    onError: (err) => toast.error(err.response?.data?.error ?? "No se pudo responder la solicitud."),
  });

  const pending = (data?.reviews ?? []).filter((r) => r.status === "PENDING");
  const history = (data?.reviews ?? []).filter((r) => r.status !== "PENDING").slice(0, 5);
  if (!pending.length && !history.length) return null;

  function begin(review, action) {
    setNote("");
    setValues(Object.fromEntries((review.changes ?? []).map((c) => [c.field, c.proposed])));
    setOpen({ review, action });
  }

  return (
    <section className="mb-6" aria-label="Solicitudes de revisión de datos">
      {pending.length > 0 && (
        <div className="rounded-2xl border border-[#f1c46b] bg-[#fff8e8] p-4">
          <h2 className="mb-1 text-[16px] font-bold text-[#4a3000]">
            {pending.length === 1 ? "Un usuario pide revisar sus datos" : `${pending.length} usuarios piden revisar sus datos`}
          </h2>
          <p className="mb-3 text-[12.5px] text-[#4a3000]">No pueden usar el panel hasta que respondas.</p>
          <div className="flex flex-col gap-3">
            {pending.map((r) => (
              <article key={r.id} className="rounded-xl bg-surface-container-lowest p-3.5">
                <p className="text-[14px] font-bold text-on-surface">{r.staffName} <span className="font-normal text-outline">· {r.staffEmail}</span></p>
                <p className="mt-1 text-[13px] text-on-surface">“{r.reason}”</p>
                {r.changes?.length > 0 && (
                  <ul className="mt-2 space-y-0.5 text-[12.5px] text-on-surface-variant">
                    {r.changes.map((c) => (
                      <li key={c.field}>
                        {FIELD_LABEL[c.field]}: <span className="line-through">{c.current || "sin dato"}</span> → <span className="font-semibold text-on-surface">{c.proposed}</span>
                      </li>
                    ))}
                  </ul>
                )}
                <div className="mt-3 flex flex-wrap gap-2">
                  <Button size="sm" onClick={() => begin(r, "apply")}>Corregir datos</Button>
                  <Button size="sm" variant="outline" onClick={() => begin(r, "reject")}>Dejar como están</Button>
                </div>
              </article>
            ))}
          </div>
        </div>
      )}

      {history.length > 0 && (
        <details className="mt-3 rounded-2xl border border-surface-container-high bg-surface-container-lowest px-4 py-3">
          <summary className="min-h-11 cursor-pointer py-2 text-[13.5px] font-bold text-on-surface">Revisiones anteriores ({history.length})</summary>
          <ul className="mt-1 divide-y divide-surface-container-high">
            {history.map((r) => (
              <li key={r.id} className="py-2 text-[12.5px] text-on-surface-variant">
                <span className="font-semibold text-on-surface">{r.staffName}</span> · {r.status === "APPLIED" ? "Corregido" : "Rechazado"} · {fmtDate(r.resolvedAt ?? r.createdAt)}
                <br />“{r.reason}”{r.resolutionNote ? ` — ${r.resolutionNote}` : ""}
              </li>
            ))}
          </ul>
        </details>
      )}

      {open && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-inverse-surface/40 p-4" onClick={() => setOpen(null)}>
          <div className="modal-panel-6 w-full max-w-md rounded-lg bg-surface-container-lowest p-6" onClick={(e) => e.stopPropagation()}>
            <h3 className="mb-1 text-title-lg font-bold text-on-surface">{open.action === "apply" ? "Corregir los datos" : "Dejar los datos como están"}</h3>
            <p className="mb-4 text-[13px] text-on-surface-variant">{open.review.staffName}: “{open.review.reason}”</p>
            {open.action === "apply" && (
              <div className="mb-3 flex flex-col gap-2.5">
                {["fullName", "email", "phone"].map((f) => (
                  <Input key={f} label={FIELD_LABEL[f]} value={values[f] ?? ""} onChange={(e) => setValues((v) => ({ ...v, [f]: e.target.value }))} placeholder={f === "fullName" ? open.review.staffName : f === "email" ? open.review.staffEmail : open.review.staffPhone || ""} />
                ))}
                <p className="text-[12px] text-outline">Deja en blanco lo que no cambia. Si cambias el correo, la persona crea su contraseña otra vez; si cambias el teléfono, hay que verificarlo de nuevo.</p>
              </div>
            )}
            <label className="mb-4 block">
              <span className="mb-1 block text-label-md text-on-surface-variant">Mensaje para la persona (opcional)</span>
              <textarea value={note} maxLength={300} rows={2} onChange={(e) => setNote(e.target.value)} className="w-full rounded border border-outline-variant bg-surface-container-lowest px-3 py-2 text-[14px] outline-none focus:border-primary-container" />
            </label>
            <div className="flex gap-2">
              <Button className="flex-1" disabled={resolve.isPending} onClick={() => resolve.mutate()}>
                {resolve.isPending ? "Guardando..." : open.action === "apply" ? "Guardar correcciones" : "Rechazar solicitud"}
              </Button>
              <Button variant="ghost" onClick={() => setOpen(null)}>Cancelar</Button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}

// Bloque 204: fila de un producto asignado dentro de StaffDetailModal —
// mismo criterio de siempre (SaleEditModal, etc.): edición inline con su
// propio estado local, sin abrir otro modal encima. "Editar" cambia
// remainingQty directo (setStaffAllocationQuantity, controller — la
// diferencia sale o vuelve sola al pool sin reclamar); "Eliminar" borra la
// fila entera (deleteStaffAllocation).
function StaffAllocationRow({ staffId, allocation, onChanged }) {
  const [editing, setEditing] = useState(false);
  const [qty, setQty] = useState(allocation.remainingQty);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const save = useMutation({
    mutationFn: async () => (await api.patch(`/vendor-staff-sales/staff/${staffId}/allocations/${allocation.id}`, { remainingQty: Number(qty) })).data,
    onSuccess: () => {
      toast.success("Stock actualizado.");
      setEditing(false);
      onChanged();
    },
    onError: (err) => toast.error(err.response?.data?.error ?? "No se pudo actualizar el stock."),
  });

  const del = useMutation({
    mutationFn: async () => (await api.delete(`/vendor-staff-sales/staff/${staffId}/allocations/${allocation.id}`)).data,
    onSuccess: () => {
      toast.success("Producto quitado del usuario.");
      setConfirmDelete(false);
      onChanged();
    },
    onError: (err) => {
      toast.error(err.response?.data?.error ?? "No se pudo quitar el producto.");
      setConfirmDelete(false);
    },
  });

  return (
    <div className="flex flex-wrap items-center gap-2.5 rounded-md border border-surface-container-high p-2.5">
      <div className="min-w-0 flex-1">
        <p className="truncate text-[13px] font-semibold text-on-surface">{allocation.product.name}</p>
        <p className="text-[11px] text-outline">Asignado en total: {allocation.allocatedQty}</p>
      </div>

      {editing ? (
        <>
          <input
            type="number"
            min={0}
            value={qty}
            onChange={(e) => setQty(e.target.value)}
            className="w-20 rounded border border-outline-variant bg-surface-container-lowest px-2 py-1.5 text-[13px] text-on-surface"
          />
          <button
            onClick={() => save.mutate()}
            disabled={save.isPending}
            className="rounded-[7px] bg-tertiary-accent px-2.5 py-1.5 text-[11.5px] font-bold text-on-tertiary-accent disabled:opacity-60"
          >
            {save.isPending ? "Guardando..." : "Guardar"}
          </button>
          <button
            onClick={() => {
              setEditing(false);
              setQty(allocation.remainingQty);
            }}
            className="rounded-[7px] bg-surface-container px-2.5 py-1.5 text-[11.5px] font-bold text-on-surface-variant"
          >
            Cancelar
          </button>
        </>
      ) : (
        <>
          <span className="text-[14px] font-bold text-on-surface">{allocation.remainingQty}</span>
          <button onClick={() => setEditing(true)} className="rounded p-1.5 text-on-surface-variant hover:bg-surface-container">
            <Pencil className="h-3.5 w-3.5" />
          </button>
          <button onClick={() => setConfirmDelete(true)} className="rounded p-1.5 text-error hover:bg-error/10">
            <Trash2 className="h-3.5 w-3.5" />
          </button>
        </>
      )}

      {confirmDelete && (
        <ConfirmDeleteModal
          title={`¿Quitar "${allocation.product.name}" de este usuario?`}
          description="Cualquier unidad que le quedara vuelve sola al pool sin reclamar para el resto del equipo."
          pending={del.isPending}
          onConfirm={() => del.mutate()}
          onCancel={() => setConfirmDelete(false)}
        />
      )}
    </div>
  );
}

// Bloque 204 (pedido explícito — "poder ver también el stock asignado,
// también poder modificar ese stock, poder eliminar productos asignados a
// un usuario, y cambiar y controlar cada parámetro dentro de cada
// usuario"): todo lo que antes vivía suelto en la tarjeta (stats, editar,
// resetear contraseña, activar/desactivar, reasignar stock) más el detalle
// nuevo por producto, en un solo lugar que se abre con "Ver".
function StaffDetailModal({ staff, isRestaurant, onClose, onEdit, onHistory, onReassign }) {
  const pointName = useSalePoints().find((p) => p.id === staff.pointId)?.name ?? null;
  const queryClient = useQueryClient();
  const [confirmReset, setConfirmReset] = useState(false);
  const [confirmToggle, setConfirmToggle] = useState(false);

  const invalidateRoster = () => {
    queryClient.invalidateQueries({ queryKey: ["my-staff"] });
    queryClient.invalidateQueries({ queryKey: ["staff-sales-staff"] });
  };
  const invalidateAllocations = () => {
    queryClient.invalidateQueries({ queryKey: ["staff-allocations", staff.id] });
    invalidateRoster();
  };

  const { data: allocationsData, isLoading: loadingAllocations } = useQuery({
    queryKey: ["staff-allocations", staff.id],
    queryFn: async () => (await api.get(`/vendor-staff-sales/staff/${staff.id}/allocations`)).data,
    refetchInterval: 15000,
  });
  const allocations = allocationsData?.allocations ?? [];

  const resetPassword = useMutation({
    mutationFn: async () => (await api.post(`/vendor-staff/${staff.id}/reset-password`)).data,
    onSuccess: () => {
      toast.success("Se restableció la contraseña. La próxima vez que entre, va a tener que crear una nueva.");
      setConfirmReset(false);
    },
    onError: (err) => {
      toast.error(err.response?.data?.error ?? "No se pudo restablecer la contraseña.");
      setConfirmReset(false);
    },
  });

  const resendInvite = useMutation({
    mutationFn: async () => (await api.post(`/vendor-staff/${staff.id}/resend-invite`)).data,
    onSuccess: () => toast.success("Reenviamos la invitación."),
    onError: (err) => toast.error(err.response?.data?.error ?? "No se pudo reenviar la invitación."),
  });

  const toggleActive = useMutation({
    mutationFn: async () => (await api.patch(`/vendor-staff/${staff.id}`, { isActive: !staff.isActive })).data,
    onSuccess: () => {
      toast.success(staff.isActive ? "Usuario desactivado: ya no puede entrar." : "Usuario reactivado.");
      setConfirmToggle(false);
      invalidateRoster();
    },
    onError: (err) => {
      toast.error(err.response?.data?.error ?? "No se pudo actualizar.");
      setConfirmToggle(false);
    },
  });

  const photo = imgUrl(staff.photoUrl);
  const hasSalesStats = staff.allocatedTotal !== undefined;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-inverse-surface/40 p-4" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="modal-panel-6 w-full max-w-lg rounded-lg bg-surface-container-lowest p-6">
        <div className="mb-4 flex items-start justify-between">
          <div className="flex min-w-0 items-center gap-3">
            {photo ? (
              <img src={photo} alt={staff.fullName} className="h-12 w-12 flex-shrink-0 rounded-full object-cover" />
            ) : (
              <div className="flex h-12 w-12 flex-shrink-0 items-center justify-center rounded-full bg-secondary-container font-display text-lg font-bold text-on-secondary-container">
                {staff.fullName.charAt(0).toUpperCase()}
              </div>
            )}
            <div className="min-w-0">
              <h3 className="truncate text-title-lg font-bold text-on-surface">{staff.fullName}</h3>
              <p className="truncate text-[12px] text-outline">{staff.email}</p>
            </div>
          </div>
          <button onClick={onClose} className="flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-full text-outline hover:bg-surface-container">
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="mb-4 flex flex-wrap items-center gap-1.5">
          <span
            className="rounded-full px-2.5 py-0.5 text-[10.5px] font-bold"
            style={staff.isActive ? { background: "rgba(12,174,83,0.12)", color: "#087A38" } : { background: "rgba(186,26,26,0.1)", color: "#ba1a1a" }}
          >
            {staff.isActive ? "Activo" : "Inactivo"}
          </span>
          {staff.staffType && (
            <span className="rounded-full bg-tertiary-accent/10 px-2.5 py-1 text-[11px] font-bold text-tertiary-accent">
              {staffTypeLabel(staff.staffType)}
            </span>
          )}
          {pointName && <span className="rounded-full bg-surface-container px-2.5 py-1 text-[11px] font-bold text-on-surface">Punto: {pointName}</span>}
          {staff.allowedSections.map((key) => {
            const isViewOnly = (staff.sectionPermissions?.[key] ?? "manage") === "view";
            return (
              <span
                key={key}
                className={`rounded-full px-2.5 py-1 text-[11px] font-semibold ${
                  isViewOnly ? "bg-tertiary-accent/10 text-tertiary-accent" : "bg-surface-container text-on-surface-variant"
                }`}
                title={isViewOnly ? "Solo lectura" : "Leer y escribir"}
              >
                {vendorSectionLabel(key)}
                {isViewOnly && " · solo ver"}
              </span>
            );
          })}
        </div>

        {hasSalesStats && (
          <div className="mb-4 grid grid-cols-2 gap-2 text-center sm:grid-cols-4">
            <div className="rounded-md bg-surface-container p-2">
              <p className="text-[10.5px] text-outline">Reclamado</p>
              <p className="text-[14px] font-bold text-on-surface">{staff.allocatedTotal}</p>
            </div>
            <div className="rounded-md bg-surface-container p-2">
              <p className="text-[10.5px] text-outline">Le queda</p>
              <p className="text-[14px] font-bold text-on-surface">{staff.remainingTotal}</p>
            </div>
            <div className="rounded-md bg-surface-container p-2">
              <p className="text-[10.5px] text-outline">Productos</p>
              <p className="text-[14px] font-bold text-on-surface">{staff.productsClaimed}</p>
            </div>
            <div className="rounded-md bg-surface-container p-2">
              <p className="text-[10.5px] text-outline">Vendido (mes)</p>
              <p className="text-[14px] font-bold text-verified-dark">{staff.unitsSoldThisMonth} u.</p>
            </div>
          </div>
        )}

        <p className="mb-4 text-[11.5px] text-outline">
          Último acceso: {staff.lastLoginAt ? fmtDate(staff.lastLoginAt) : "Nunca inició sesión todavía"}
        </p>

        <div className="mb-5 flex flex-wrap gap-1.5">
          <button onClick={() => onHistory(staff)} className="flex items-center gap-1 rounded-[7px] bg-surface-container px-2.5 py-1.5 text-[11.5px] font-bold text-on-surface-variant">
            <History className="h-3.5 w-3.5" /> Actividad
          </button>
          <button onClick={() => onEdit(staff)} className="flex items-center gap-1 rounded-[7px] bg-surface-container px-2.5 py-1.5 text-[11.5px] font-bold text-on-surface-variant">
            <Pencil className="h-3.5 w-3.5" /> Editar
          </button>
          <button onClick={() => setConfirmReset(true)} className="flex items-center gap-1 rounded-[7px] bg-tertiary-accent/10 px-2.5 py-1.5 text-[11.5px] font-bold text-tertiary-accent">
            <KeyRound className="h-3.5 w-3.5" /> Restablecer contraseña
          </button>
          {staff.isActive && ["INVITED", "PROFILE_PENDING", "REVIEW"].includes(staff.status) && (
            <button
              onClick={() => resendInvite.mutate()}
              disabled={resendInvite.isPending}
              className="flex items-center gap-1 rounded-[7px] bg-surface-container px-2.5 py-1.5 text-[11.5px] font-bold text-on-surface-variant disabled:opacity-50"
            >
              <Mail className="h-3.5 w-3.5" /> {resendInvite.isPending ? "Enviando..." : "Reenviar invitación"}
            </button>
          )}
          <button
            onClick={() => setConfirmToggle(true)}
            className={`flex items-center gap-1 rounded-[7px] px-2.5 py-1.5 text-[11.5px] font-bold ${staff.isActive ? "bg-error/10 text-error" : "bg-verified/10 text-verified-dark"}`}
          >
            {staff.isActive ? <Ban className="h-3.5 w-3.5" /> : <CheckCircle2 className="h-3.5 w-3.5" />}
            {staff.isActive ? "Desactivar" : "Reactivar"}
          </button>
          <button onClick={() => onReassign(staff)} className="flex items-center gap-1 rounded-[7px] bg-surface-container px-2.5 py-1.5 text-[11.5px] font-bold text-on-surface-variant">
            <ArrowRightLeft className="h-3.5 w-3.5" /> Reasignar stock
          </button>
        </div>

        {staff.agentCode && (
          <p className="mb-4 rounded-xl bg-surface-container px-3.5 py-2.5 text-[13px] text-on-surface">
            Código de agente: <span className="select-all font-bold tracking-wider">{staff.agentCode}</span>
            <span className="block text-[12px] text-on-surface-variant">
              El cliente lo escribe al comprar y el pedido queda a su nombre.{staff.directOrders ? " Crea pedidos directo." : staff.canCreateOrders ? " Puede proponer pedidos." : ""}
            </span>
          </p>
        )}

        {staff.isActive && <StaffWalletSection staffId={staff.id} />}

        {/* Tiendas que no son restaurante: los pedidos nuevos le llegan a su WhatsApp si lo verificó. */}
        {!isRestaurant && staff.isActive && staff.phone && (
          <div className="mb-5">
            {staff.whatsappConfirmed ? (
              <p className="flex items-start gap-2 rounded-xl bg-verified/10 px-3 py-2.5 text-[13px] text-on-surface">
                <CheckCircle2 className="mt-0.5 h-4 w-4 flex-shrink-0 text-verified-dark" aria-hidden="true" />
                <span>WhatsApp verificado en el <span className="whitespace-nowrap font-semibold">{staff.phone}</span>: recibe sus avisos por ahí.</span>
              </p>
            ) : (
              <StaffWhatsappBlock staff={staff} />
            )}
          </div>
        )}

        {/* Bloque 171: avisos de mesas a su WhatsApp. El código le llega a esa persona y se escribe aquí. */}
        {isRestaurant && staff.isActive && (
          <div className="mb-5">
            <WhatsappVerifyCard
              target="staff"
              staffId={staff.id}
              otherPerson={staff.fullName.trim().split(/\s+/)[0]}
              noPhoneText='Agrega su número de WhatsApp con "Editar" para activar los avisos.'
            />
          </div>
        )}

        <div>
          <h4 className="mb-2 text-[14px] font-bold text-on-surface">Productos asignados</h4>
          {loadingAllocations ? (
            <ListSkeleton rows={3} />
          ) : allocations.length === 0 ? (
            <p className="rounded-md border border-dashed border-outline-variant p-4 text-center text-[13px] text-on-surface-variant">
              Todavía no tiene productos asignados. Usa "Reasignar stock" arriba para darle stock.
            </p>
          ) : (
            <div className="flex flex-col gap-2">
              {allocations.map((a) => (
                <StaffAllocationRow key={a.id} staffId={staff.id} allocation={a} onChanged={invalidateAllocations} />
              ))}
            </div>
          )}
        </div>
      </div>

      <ConfirmModal
        open={confirmReset}
        title="¿Restablecer la contraseña?"
        message={`"${staff.fullName}" va a tener que crear una contraseña nueva la próxima vez que intente entrar. Le cerramos cualquier sesión activa ahora mismo.`}
        confirmLabel={resetPassword.isPending ? "Restableciendo..." : "Restablecer"}
        confirmDisabled={resetPassword.isPending}
        onConfirm={() => resetPassword.mutate()}
        onCancel={() => setConfirmReset(false)}
      />
      <ConfirmModal
        open={confirmToggle}
        title={staff.isActive ? `¿Desactivar a "${staff.fullName}"?` : `¿Reactivar a "${staff.fullName}"?`}
        message={
          staff.isActive
            ? "Pierde el acceso al panel de inmediato. Su historial se conserva igual, por si lo necesitas después."
            : "Vuelve a poder entrar al panel con las secciones que tenía asignadas."
        }
        confirmLabel={toggleActive.isPending ? "Guardando..." : staff.isActive ? "Desactivar" : "Reactivar"}
        confirmDisabled={toggleActive.isPending}
        danger={staff.isActive}
        onConfirm={() => toggleActive.mutate()}
        onCancel={() => setConfirmToggle(false)}
      />
    </div>
  );
}

// GET /vendor-staff-sales/products funciona para CUALQUIER rol con acceso a
// la sección (dueño/admin incluidos) — ya trae unclaimedQty resuelto
// server-side, así el dueño ve cuánto hay disponible en el pool antes de
// reasignar, sin tener que recalcularlo a mano.
function ReassignModal({ staffList, onClose, initialToId }) {
  const [productId, setProductId] = useState("");
  const [fromId, setFromId] = useState("");
  const [toId, setToId] = useState(initialToId ?? "");
  const [qty, setQty] = useState(1);
  const queryClient = useQueryClient();

  const { data: productsData } = useQuery({
    queryKey: ["staff-sales-claimable-products"],
    queryFn: async () => (await api.get("/vendor-staff-sales/products")).data,
  });
  const products = productsData?.products ?? [];
  const selectedProduct = products.find((p) => p.id === productId);

  const reassign = useMutation({
    mutationFn: async () =>
      (
        await api.post("/vendor-staff-sales/allocations/reassign", {
          productId,
          fromVendorStaffId: fromId || null,
          toVendorStaffId: toId,
          quantity: Number(qty),
        })
      ).data,
    onSuccess: () => {
      toast.success("Stock reasignado: ya está en su inventario, listo para vender.");
      queryClient.invalidateQueries({ queryKey: ["staff-sales-staff"] });
      queryClient.invalidateQueries({ queryKey: ["my-staff"] });
      onClose();
    },
    onError: (err) => toast.error(err.response?.data?.error ?? "No se pudo reasignar el stock."),
  });

  const canSubmit = productId && toId && toId !== fromId && Number(qty) > 0;
  const selectClass = "w-full rounded border border-outline-variant bg-surface-container-lowest px-4 py-2.5 text-body-md text-on-surface";

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-inverse-surface/40 p-4" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="modal-panel-6 w-full max-w-md rounded-lg bg-surface-container-lowest p-6">
        <div className="mb-4 flex items-start justify-between">
          <h3 className="text-title-lg font-bold text-on-surface">Reasignar stock</h3>
          <button onClick={onClose} className="flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-full text-outline hover:bg-surface-container">
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="flex flex-col gap-3.5">
          <label className="block">
            <span className="mb-1 block text-label-md text-on-surface-variant">Producto</span>
            <select value={productId} onChange={(e) => setProductId(e.target.value)} className={selectClass}>
              <option value="">Elige un producto</option>
              {products.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </label>
          <label className="block">
            <span className="mb-1 block text-label-md text-on-surface-variant">De</span>
            <select value={fromId} onChange={(e) => setFromId(e.target.value)} className={selectClass}>
              <option value="">Del pool sin reclamar</option>
              {staffList.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.fullName}
                </option>
              ))}
            </select>
            {!fromId && selectedProduct && (
              <span className="mt-1 block text-[11.5px] text-outline">
                {selectedProduct.unclaimedQty === null ? "Siempre disponible" : `${selectedProduct.unclaimedQty} sin reclamar disponibles`}
              </span>
            )}
          </label>
          <label className="block">
            <span className="mb-1 block text-label-md text-on-surface-variant">Para</span>
            <select value={toId} onChange={(e) => setToId(e.target.value)} className={selectClass}>
              <option value="">Elige un destino</option>
              {staffList
                .filter((s) => s.id !== fromId)
                .map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.fullName}
                  </option>
                ))}
            </select>
          </label>
          <Input label="Cantidad" type="number" min={1} value={qty} onChange={(e) => setQty(e.target.value)} />
        </div>
        <Button className="mt-5 w-full" disabled={!canSubmit || reassign.isPending} onClick={() => reassign.mutate()}>
          {reassign.isPending ? "Reasignando..." : "Reasignar"}
        </Button>
      </div>
    </div>
  );
}

function CashCloseCompliance({ status }) {
  if (!status?.frequency) {
    return <p className="text-body-md text-on-surface-variant">Configura un día de cuadre abajo para ver el cumplimiento aquí.</p>;
  }
  return (
    <div className="overflow-x-auto rounded-2xl border border-surface-container-high/70 bg-surface-container-lowest shadow-[0_1px_2px_rgba(15,23,42,0.04),0_12px_28px_-10px_rgba(15,23,42,0.12)]">
      <table className="w-full min-w-[420px] text-left text-[13px]">
        <thead>
          <tr className="border-b border-surface-container text-[11px] font-bold uppercase tracking-wide text-outline">
            <th className="px-3.5 py-2.5">Empleado</th>
            <th className="px-3.5 py-2.5">Vendido</th>
            <th className="px-3.5 py-2.5">Reportó</th>
          </tr>
        </thead>
        <tbody>
          {status.staff.length === 0 && (
            <tr>
              <td colSpan={3} className="px-3.5 py-4 text-center text-on-surface-variant">
                Sin usuarios de sistema con ventas manuales todavía.
              </td>
            </tr>
          )}
          {status.staff.map((s) => (
            <tr key={s.id} className={`border-b border-surface-container last:border-b-0 ${!s.reported ? "bg-error/[0.04]" : ""}`}>
              <td className="px-3.5 py-2.5 font-semibold text-on-surface">{s.fullName}</td>
              <td className="px-3.5 py-2.5">{fmtMoney(s.totalSales)}</td>
              <td className="px-3.5 py-2.5">
                {s.reported ? (
                  <span className="flex items-center gap-1 text-[12px] font-bold text-verified-dark">
                    <CheckCircle2 className="h-3.5 w-3.5" /> Sí
                  </span>
                ) : (
                  <span className="flex items-center gap-1 text-[12px] font-bold text-error">
                    <AlertTriangle className="h-3.5 w-3.5" /> Falta
                  </span>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const WEEKDAYS = [
  { v: 1, l: "Lunes" },
  { v: 2, l: "Martes" },
  { v: 3, l: "Miércoles" },
  { v: 4, l: "Jueves" },
  { v: 5, l: "Viernes" },
  { v: 6, l: "Sábado" },
  { v: 7, l: "Domingo" },
];

export function CashCloseSettingsPanel() {
  const { data: settings } = useQuery({
    queryKey: ["staff-sales-settings"],
    queryFn: async () => (await api.get("/vendor-staff-sales/settings")).data,
  });
  return settings ? <CashCloseSettingsForm settings={settings} /> : <FormSkeleton />;
}

function CashCloseSettingsForm({ settings }) {
  const [frequency, setFrequency] = useState(settings.cashCloseFrequency ?? "");
  const [dayOfWeek, setDayOfWeek] = useState(settings.cashCloseDayOfWeek ?? 1);
  const [dayOfMonth, setDayOfMonth] = useState(settings.cashCloseDayOfMonth ?? 1);
  const queryClient = useQueryClient();
  const selectClass = "rounded border border-outline-variant bg-surface-container-lowest px-4 py-2.5 text-body-md text-on-surface";

  const save = useMutation({
    mutationFn: async () =>
      (
        await api.patch("/vendor-staff-sales/settings", {
          cashCloseFrequency: frequency || null,
          cashCloseDayOfWeek: frequency === "WEEKLY" ? Number(dayOfWeek) : undefined,
          cashCloseDayOfMonth: frequency === "MONTHLY" ? Number(dayOfMonth) : undefined,
        })
      ).data,
    onSuccess: () => {
      toast.success("Configuración guardada.");
      queryClient.invalidateQueries({ queryKey: ["staff-sales-settings"] });
      queryClient.invalidateQueries({ queryKey: ["staff-sales-cash-close-status"] });
    },
    onError: (err) => toast.error(err.response?.data?.error ?? "No se pudo guardar."),
  });

  return (
    <div className="rounded-2xl border border-surface-container-high/70 bg-surface-container-lowest shadow-[0_1px_2px_rgba(15,23,42,0.04),0_12px_28px_-10px_rgba(15,23,42,0.12)] p-[18px]">
      <p className="mb-3 text-[15px] font-bold text-on-surface">Día de cuadre de caja</p>
      <div className="flex flex-wrap items-end gap-3">
        <label className="block">
          <span className="mb-1 block text-label-md text-on-surface-variant">Frecuencia</span>
          <select value={frequency} onChange={(e) => setFrequency(e.target.value)} className={selectClass}>
            <option value="">Sin configurar</option>
            <option value="DAILY">Diario</option>
            <option value="WEEKLY">Semanal</option>
            <option value="MONTHLY">Mensual</option>
          </select>
        </label>
        {frequency === "WEEKLY" && (
          <label className="block">
            <span className="mb-1 block text-label-md text-on-surface-variant">Día de la semana</span>
            <select value={dayOfWeek} onChange={(e) => setDayOfWeek(e.target.value)} className={selectClass}>
              {WEEKDAYS.map((d) => (
                <option key={d.v} value={d.v}>
                  {d.l}
                </option>
              ))}
            </select>
          </label>
        )}
        {frequency === "MONTHLY" && (
          <div className="w-24">
            <Input label="Día del mes" type="number" min={1} max={31} value={dayOfMonth} onChange={(e) => setDayOfMonth(e.target.value)} />
          </div>
        )}
        <Button size="sm" disabled={save.isPending} onClick={() => save.mutate()}>
          {save.isPending ? "Guardando..." : "Guardar"}
        </Button>
      </div>
    </div>
  );
}

function SaleEditModal({ sale, onClose }) {
  const [quantity, setQuantity] = useState(sale.quantity);
  const [unitPrice, setUnitPrice] = useState(sale.unitPrice);
  const [note, setNote] = useState(sale.note ?? "");
  const queryClient = useQueryClient();

  const save = useMutation({
    mutationFn: async () =>
      (
        await api.patch(`/vendor-staff-sales/sales/${sale.id}`, {
          quantity: Number(quantity),
          unitPrice: Number(unitPrice),
          note: note.trim(),
        })
      ).data,
    onSuccess: () => {
      toast.success("Venta actualizada.");
      queryClient.invalidateQueries({ queryKey: ["staff-sales-log"] });
      queryClient.invalidateQueries({ queryKey: ["staff-sales-staff"] });
      queryClient.invalidateQueries({ queryKey: ["staff-sales-cash-close-status"] });
      queryClient.invalidateQueries({ queryKey: ["staff-sales-products-tracking"] });
      queryClient.invalidateQueries({ queryKey: ["staff-sales-analytics"] });
      onClose();
    },
    onError: (err) => toast.error(err.response?.data?.error ?? "No se pudo actualizar la venta."),
  });

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-inverse-surface/40 p-4" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="modal-panel-6 w-full max-w-sm rounded-lg bg-surface-container-lowest p-6">
        <div className="mb-4 flex items-start justify-between">
          <h3 className="text-title-lg font-bold text-on-surface">Editar venta</h3>
          <button onClick={onClose} className="flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-full text-outline hover:bg-surface-container">
            <X className="h-4 w-4" />
          </button>
        </div>
        <p className="mb-3.5 text-[12.5px] text-outline">
          {sale.productName} · {sale.staffName}
        </p>
        <div className="flex flex-col gap-3.5">
          <Input label="Cantidad" type="number" min={1} value={quantity} onChange={(e) => setQuantity(e.target.value)} />
          <Input label="Precio unitario" type="number" min={0} value={unitPrice} onChange={(e) => setUnitPrice(e.target.value)} />
          <Input label="Nota" value={note} onChange={(e) => setNote(e.target.value)} />
        </div>
        <Button className="mt-5 w-full" disabled={save.isPending} onClick={() => save.mutate()}>
          {save.isPending ? "Guardando..." : "Guardar cambios"}
        </Button>
      </div>
    </div>
  );
}

function SalesLogSection({ staffList }) {
  const [staffFilter, setStaffFilter] = useState("");
  const [period, setPeriod] = useState("");
  const [editingSale, setEditingSale] = useState(null);
  const [deletingSale, setDeletingSale] = useState(null);
  const queryClient = useQueryClient();

  const { data: sales, isLoading } = useQuery({
    queryKey: ["staff-sales-log", staffFilter, period],
    queryFn: async () =>
      (await api.get("/vendor-staff-sales/sales", { params: { vendorStaffId: staffFilter || undefined, period: period || undefined } })).data.sales,
    refetchInterval: 15000,
  });

  const del = useMutation({
    mutationFn: async (id) => (await api.delete(`/vendor-staff-sales/sales/${id}`)).data,
    onSuccess: () => {
      toast.success("Venta eliminada.");
      setDeletingSale(null);
      queryClient.invalidateQueries({ queryKey: ["staff-sales-log"] });
      queryClient.invalidateQueries({ queryKey: ["staff-sales-staff"] });
      queryClient.invalidateQueries({ queryKey: ["staff-sales-cash-close-status"] });
      queryClient.invalidateQueries({ queryKey: ["staff-sales-products-tracking"] });
      queryClient.invalidateQueries({ queryKey: ["staff-sales-analytics"] });
    },
    onError: (err) => {
      toast.error(err.response?.data?.error ?? "No se pudo eliminar la venta.");
      setDeletingSale(null);
    },
  });

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-[15px] font-bold text-on-surface">Registro completo de ventas</h2>
        <div className="flex flex-wrap items-center gap-2">
          <select
            value={staffFilter}
            onChange={(e) => setStaffFilter(e.target.value)}
            className="rounded border border-outline-variant bg-surface-container-lowest px-3 py-2 text-[12.5px] text-on-surface"
          >
            <option value="">Todo el equipo</option>
            {staffList.map((s) => (
              <option key={s.id} value={s.id}>
                {s.fullName}
              </option>
            ))}
          </select>
          <div className="flex flex-wrap gap-1.5">
            <Chip active={period === ""} onClick={() => setPeriod("")}>Todas</Chip>
            {PERIOD_TABS.map((t) => (
              <Chip key={t.key} active={period === t.key} onClick={() => setPeriod(t.key)}>{t.label}</Chip>
            ))}
          </div>
          <Button size="sm" variant="outline" disabled={!sales?.length} onClick={() => downloadSalesCsv(sales ?? [])}>
            <Download className="h-3.5 w-3.5" /> Descargar CSV
          </Button>
        </div>
      </div>

      {isLoading ? (
        <ListSkeleton rows={3} />
      ) : (
        <div className="overflow-x-auto rounded-2xl border border-surface-container-high/70 bg-surface-container-lowest shadow-[0_1px_2px_rgba(15,23,42,0.04),0_12px_28px_-10px_rgba(15,23,42,0.12)]">
          <table className="w-full min-w-[720px] text-left text-[12.5px]">
            <thead>
              <tr className="border-b border-surface-container text-[11px] font-bold uppercase tracking-wide text-outline">
                <th className="px-3 py-2.5">Fecha</th>
                <th className="px-3 py-2.5">Empleado</th>
                <th className="px-3 py-2.5">Producto</th>
                <th className="px-3 py-2.5">Cant.</th>
                <th className="px-3 py-2.5">Total</th>
                <th className="px-3 py-2.5">Nota</th>
                <th className="px-3 py-2.5"></th>
              </tr>
            </thead>
            <tbody>
              {(sales ?? []).length === 0 && (
                <tr>
                  <td colSpan={7} className="px-3 py-5 text-center text-on-surface-variant">
                    Sin ventas para este filtro.
                  </td>
                </tr>
              )}
              {(sales ?? []).map((s) => (
                <tr key={s.id} className="border-b border-surface-container last:border-b-0">
                  <td className="px-3 py-2.5 text-outline">{fmtDate(s.createdAt)}</td>
                  <td className="px-3 py-2.5 font-semibold text-on-surface">{s.staffName}</td>
                  <td className="px-3 py-2.5">{s.productName}</td>
                  <td className="px-3 py-2.5">{s.quantity}</td>
                  <td className="px-3 py-2.5 font-bold text-on-surface">{fmtMoney(s.total)}</td>
                  <td className="px-3 py-2.5 text-outline">{s.note || "Sin nota"}</td>
                  <td className="px-3 py-2.5">
                    <div className="flex justify-end gap-1">
                      <button onClick={() => setEditingSale(s)} className="rounded p-1.5 text-on-surface-variant hover:bg-surface-container">
                        <Pencil className="h-3.5 w-3.5" />
                      </button>
                      <button onClick={() => setDeletingSale(s)} className="rounded p-1.5 text-error hover:bg-error/10">
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {editingSale && <SaleEditModal sale={editingSale} onClose={() => setEditingSale(null)} />}
      {deletingSale && (
        <ConfirmDeleteModal
          title="¿Eliminar esta venta?"
          description={`Se revierte el stock y el inventario de "${deletingSale.staffName}" automáticamente.`}
          pending={del.isPending}
          onConfirm={() => del.mutate(deletingSale.id)}
          onCancel={() => setDeletingSale(null)}
        />
      )}
    </div>
  );
}

// Feedback del dueño: "los productos que más se venden y menos se venden en
// una tabla de seguimiento" — círculo numerado + badge, mismo estilo que el
// resto de estas listas chicas.
function ProductTrackingSection() {
  const [period, setPeriod] = useState("month");

  const { data } = useQuery({
    queryKey: ["staff-sales-products-tracking", period],
    queryFn: async () => (await api.get("/vendor-staff-sales/products-tracking", { params: { period } })).data,
    refetchInterval: 8000,
  });

  const products = data?.products ?? [];
  const best = products.slice(0, 5);
  const worst = products.slice(-5).reverse();

  return (
    <div className="rounded-2xl border border-surface-container-high/70 bg-surface-container-lowest shadow-[0_1px_2px_rgba(15,23,42,0.04),0_12px_28px_-10px_rgba(15,23,42,0.12)] p-[22px]">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-[15px] font-bold text-on-surface">Productos más y menos vendidos</h2>
        <div className="flex flex-wrap gap-1.5">
          {PERIOD_TABS.map((t) => (
            <Chip key={t.key} active={period === t.key} onClick={() => setPeriod(t.key)}>
              {t.label}
            </Chip>
          ))}
        </div>
      </div>
      <div className="grid grid-cols-1 gap-5 xl:grid-cols-2">
        <div>
          <p className="mb-3 text-[12.5px] font-semibold text-on-surface-variant">Más vendidos</p>
          {best.length === 0 ? (
            <p className="py-2 text-body-md text-on-surface-variant">Sin ventas suficientes en este período.</p>
          ) : (
            <div className="flex flex-col">
              {best.map((p, i) => (
                <div key={p.productId} className="flex items-center gap-3 border-b border-surface-container py-2.5 last:border-b-0">
                  <div className="flex h-7 w-7 flex-shrink-0 items-center justify-center rounded-full bg-surface-container-highest text-[11px] font-extrabold text-on-surface-variant">
                    {i + 1}
                  </div>
                  <div className="flex-1 truncate text-[13px] font-semibold text-on-surface">{p.name}</div>
                  <span className="flex-shrink-0 rounded-full bg-verified/15 px-2.5 py-1 text-[11px] font-bold text-verified-dark">
                    {p.soldCount} vendidos
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
        <div>
          <p className="mb-3 text-[12.5px] font-semibold text-on-surface-variant">Menos vendidos</p>
          {worst.length === 0 ? (
            <p className="py-2 text-body-md text-on-surface-variant">Sin ventas suficientes en este período.</p>
          ) : (
            <div className="flex flex-col">
              {worst.map((p) => (
                <div key={p.productId} className="flex items-center gap-3 border-b border-surface-container py-2.5 last:border-b-0">
                  <div className="min-w-0 flex-1 truncate text-[13px] font-semibold text-on-surface">{p.name}</div>
                  <span className="flex-shrink-0 rounded-full bg-error/10 px-2.5 py-1 text-[11px] font-bold text-error">{p.soldCount} vendidos</span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

// Bloque 202 (pedido explícito — "no será una sección visible en el panel
// del... dueño... será una sección que se habilita sola cuando un usuario
// de venta tiene productos asignados... no hay buena conexión entre las
// secciones de Agentes de Ventas y sus configuraciones y la sección de los
// usuarios"): TODO lo de supervisión (equipo con stock/ventas, reasignar,
// análisis por empleado, más/menos vendidos, cuadre de caja, log completo)
// se mudó acá desde VendorManualSales.jsx — ya no son 2 secciones sueltas,
// es una sola, la que el dueño ya conocía. Solo se muestra si hay al menos
// un usuario de sistema creado (nada que supervisar todavía si no).
function ManualSalesOversight({ staffList }) {
  const [analyticsStaffId, setAnalyticsStaffId] = useState("");

  const selectedStaffId = analyticsStaffId || staffList[0]?.id || "";

  const { data: analytics } = useQuery({
    queryKey: ["staff-sales-analytics", selectedStaffId],
    queryFn: async () => (await api.get(`/vendor-staff-sales/staff/${selectedStaffId}/analytics`)).data,
    enabled: !!selectedStaffId,
    refetchInterval: 15000,
  });

  const { data: cashCloseStatus } = useQuery({
    queryKey: ["staff-sales-cash-close-status"],
    queryFn: async () => (await api.get("/vendor-staff-sales/cash-close-status")).data,
    refetchInterval: 15000,
  });

  return (
    <div className="mt-8 flex flex-col gap-6 border-t border-surface-container-high pt-8">
      <div>
        <h2 className="mb-1 text-[18px] font-bold text-on-surface">Ventas manuales del equipo</h2>
        <p className="text-[13px] text-outline">
          Stock reclamado, ventas de campo y cuadre de caja. Reasigna stock desde cada tarjeta de arriba.
        </p>
      </div>

      <div className="rounded-2xl border border-surface-container-high/70 bg-surface-container-lowest shadow-[0_1px_2px_rgba(15,23,42,0.04),0_12px_28px_-10px_rgba(15,23,42,0.12)] p-[22px]">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div className="text-[15px] font-bold text-on-surface">Análisis por empleado</div>
          <select
            value={selectedStaffId}
            onChange={(e) => setAnalyticsStaffId(e.target.value)}
            className="rounded border border-outline-variant bg-surface-container-lowest px-3 py-2 text-[12.5px] text-on-surface"
          >
            {staffList.map((s) => (
              <option key={s.id} value={s.id}>
                {s.fullName}
              </option>
            ))}
          </select>
        </div>
        <div className="grid grid-cols-1 gap-5 xl:grid-cols-2">
          <div>
            <p className="mb-3 text-[12.5px] font-semibold text-on-surface-variant">Ventas por día (últimas 8 semanas)</p>
            <ResponsiveContainer width="100%" height={200}>
              <LineChart data={analytics?.salesByDay ?? []}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#e5e2e1" />
                <XAxis dataKey="day" tick={{ fontSize: 10 }} axisLine={false} tickLine={false} />
                <YAxis tick={{ fontSize: 10 }} axisLine={false} tickLine={false} width={40} />
                <Tooltip content={<SalesTooltip />} cursor={{ stroke: "#337475", strokeWidth: 1 }} />
                <Line type="monotone" dataKey="total" stroke="#337475" strokeWidth={2.5} dot={{ r: 2.5, fill: "#337475" }} />
              </LineChart>
            </ResponsiveContainer>
          </div>
          <div>
            <p className="mb-3 text-[12.5px] font-semibold text-on-surface-variant">Top 5 productos (este mes)</p>
            <div className="flex flex-col">
              {(analytics?.bestProducts ?? []).length === 0 ? (
                <p className="py-2 text-body-md text-on-surface-variant">Sin ventas suficientes este mes.</p>
              ) : (
                analytics.bestProducts.map((p, i) => (
                  <div key={p.productId} className="flex items-center gap-3 border-b border-surface-container py-2.5 last:border-b-0">
                    <div className="flex h-7 w-7 flex-shrink-0 items-center justify-center rounded-full bg-surface-container-highest text-[11px] font-extrabold text-on-surface-variant">
                      {i + 1}
                    </div>
                    <div className="flex-1 truncate text-[13px] font-semibold text-on-surface">{p.name}</div>
                    <span className="flex-shrink-0 rounded-full bg-verified/15 px-2.5 py-1 text-[11px] font-bold text-verified-dark">{p.soldCount} vendidos</span>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      </div>

      <ProductTrackingSection />

      <div>
        <h2 className="mb-3 text-[15px] font-bold text-on-surface">Cumplimiento de cuadre de caja</h2>
        <CashCloseCompliance status={cashCloseStatus} />
      </div>

      <SalesLogSection staffList={staffList} />
    </div>
  );
}

export default function VendorUsers() {
  const { vendor } = useOutletContext();
  const queryClient = useQueryClient();
  const [creating, setCreating] = useState(false);
  const [editing, setEditing] = useState(null);
  const [viewingHistory, setViewingHistory] = useState(null);
  // Bloque 204: se guarda solo el id (no el objeto) — así, apenas una
  // mutación invalida ["my-staff"]/["staff-sales-staff"], StaffDetailModal
  // recibe la versión fresca del staff en cada render, en vez de quedarse
  // con la foto vieja tomada en el momento del clic en "Ver".
  const [viewingStaffId, setViewingStaffId] = useState(null);
  const [reassigningStaffId, setReassigningStaffId] = useState(null);
  const [confirmingWhatsapp, setConfirmingWhatsapp] = useState(null);
  // Recién guardado con los avisos de mesas encendidos y el número sin confirmar: se pide el código en ese momento.
  const askWhatsapp = (saved) => {
    if (saved?.phone && !saved.whatsappConfirmed) setConfirmingWhatsapp(saved);
  };

  const { data, isLoading } = useQuery({
    queryKey: ["my-staff"],
    queryFn: async () => (await api.get("/vendor-staff")).data.staff,
    // Bloque 201 (pedido explícito — "todos los cambios realizados se
    // mostrarán en tiempo real siempre"): mismo criterio que el resto de
    // Ventas manuales — esta lista y esa sección se editan cruzado todo
    // el tiempo (reasignar stock desde acá agrega una sección al perfil).
    refetchInterval: 15000,
  });

  // Bloque 202: stock/ventas de cada usuario — se mergea con `data` por id
  // para que cada StaffCard muestre las 2 cosas juntas, sin duplicar la
  // lista ni pedir 2 vueltas de click.
  const { data: salesStaff } = useQuery({
    queryKey: ["staff-sales-staff"],
    queryFn: async () => (await api.get("/vendor-staff-sales/staff")).data.staff,
    refetchInterval: 15000,
  });

  const invalidate = () => queryClient.invalidateQueries({ queryKey: ["my-staff"] });

  // Lo que lleva ganado cada uno (mismo dato que la tarjeta "Fondos del equipo") y los pagos pedidos esperando.
  const { data: wallets } = useQuery({ queryKey: ["team-funds"], queryFn: async () => (await api.get("/vendor-staff/wallets")).data.team, refetchInterval: 30000 });
  const { data: payouts } = useQuery({ queryKey: ["staff-payouts"], queryFn: async () => (await api.get("/vendor-staff/payouts")).data, refetchInterval: 15000 });
  const [assigning, setAssigning] = useState(null); // { staffId }
  const [addingFunds, setAddingFunds] = useState(null); // { staffId }

  if (isLoading) return <PanelSkeleton />;

  const salesStatsById = new Map((salesStaff ?? []).map((s) => [s.id, s]));
  const mergedStaff = (data ?? []).map((s) => ({ ...s, ...salesStatsById.get(s.id) }));
  const viewingStaff = mergedStaff.find((s) => s.id === viewingStaffId) ?? null;
  // Tope de usuarios del plan: el servidor cuenta solo los activos (desactivar a alguien libera su lugar). null = sin tope.
  const maxStaff = vendor?.planFeatures?.maxStaffUsers ?? null;
  const activeStaff = mergedStaff.filter((s) => s.isActive).length;
  const staffFull = maxStaff != null && activeStaff >= maxStaff;
  const walletById = new Map((wallets ?? []).map((w) => [w.staffId, w]));
  const pendingPayouts = (payouts?.requests ?? []).filter((r) => r.status === "PENDING").length;
  // Totales del equipo por moneda: acumulado y retenido.
  const teamTotals = new Map();
  for (const w of wallets ?? []) {
    for (const b of w.balances) {
      const t = teamTotals.get(b.currency) ?? { total: 0, processing: 0 };
      t.total += b.total;
      t.processing += b.processing;
      teamTotals.set(b.currency, t);
    }
  }
  const goTo = (id) => document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "start" });
  const defaultCurrency = vendor?.currency ?? "CUP";
  const activeList = mergedStaff.filter((s) => s.isActive);

  return (
    <div>
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <IconCircle icon={Users} tone="teal" />
          <div>
            <h1 className="mb-1 font-display text-[22px] font-extrabold leading-tight tracking-tight text-on-surface sm:text-[26px]">Usuarios</h1>
            <p className="text-[13.5px] text-outline">
              Crea cuentas para tu equipo con acceso solo a las secciones del panel que elijas. Cada acción que hagan queda
              registrada a su nombre.
            </p>
          </div>
        </div>
        <div className="flex flex-col items-start gap-1 sm:items-end">
          <Button onClick={() => setCreating(true)} disabled={staffFull}>
            <UserPlus className="h-4 w-4" /> Crear usuario
          </Button>
          {maxStaff != null && (
            <p className="text-[12.5px] text-on-surface-variant">
              {activeStaff} de {maxStaff} {maxStaff === 1 ? "usuario activo" : "usuarios activos"} de tu plan
              {staffFull ? ". Desactiva a alguien o cambia de plan para agregar otro." : ""}
            </p>
          )}
        </div>
      </div>

      {/* Resumen del equipo y accesos rápidos. */}
      {mergedStaff.length > 0 && (
        <>
          <div className="mb-3 grid grid-cols-2 gap-3 lg:grid-cols-4">
            <div className="rounded-2xl border border-surface-container-high bg-surface-container-lowest p-3.5">
              <p className="text-[11.5px] font-bold uppercase tracking-wide text-outline">Usuarios activos</p>
              <p className="text-[22px] font-extrabold leading-tight text-on-surface">{activeStaff}</p>
            </div>
            <div className="rounded-2xl border border-surface-container-high bg-surface-container-lowest p-3.5">
              <p className="text-[11.5px] font-bold uppercase tracking-wide text-outline">Acumulado del equipo</p>
              {teamTotals.size === 0 ? <p className="text-[15px] font-bold text-on-surface-variant">Sin comisiones</p> : [...teamTotals].map(([c, t]) => <p key={c} className="text-[17px] font-extrabold leading-tight text-on-surface">{formatPrice(t.total, c)}</p>)}
            </div>
            <div className="rounded-2xl border border-surface-container-high bg-surface-container-lowest p-3.5">
              <p className="text-[11.5px] font-bold uppercase tracking-wide text-outline">Retenido (en proceso)</p>
              {[...teamTotals].filter(([, t]) => t.processing > 0).length === 0 ? <p className="text-[15px] font-bold text-on-surface-variant">Nada</p> : [...teamTotals].filter(([, t]) => t.processing > 0).map(([c, t]) => <p key={c} className="text-[17px] font-extrabold leading-tight text-on-surface">{formatPrice(t.processing, c)}</p>)}
            </div>
            <button type="button" onClick={() => goTo("pagos")} className={`rounded-2xl border p-3.5 text-left ${pendingPayouts ? "border-[#f1c46b] bg-[#fff8e8]" : "border-surface-container-high bg-surface-container-lowest"}`}>
              <p className="text-[11.5px] font-bold uppercase tracking-wide text-outline">Pagos pedidos</p>
              <p className="text-[22px] font-extrabold leading-tight text-on-surface">{pendingPayouts}</p>
            </button>
          </div>

          <nav aria-label="Accesos rápidos" className="-mx-1 mb-6 flex gap-2 overflow-x-auto px-1 pb-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
            {[
              [UserPlus, "Crear usuario", () => setCreating(true), staffFull],
              [ClipboardList, "Asignar una venta", () => setAssigning({ staffId: "" }), activeList.length === 0],
              [Wallet, "Agregar fondos", () => setAddingFunds({ staffId: "" }), activeList.length === 0],
              [Banknote, pendingPayouts ? `Pagos pedidos (${pendingPayouts})` : "Pagos pedidos", () => goTo("pagos"), false],
              [Wallet, "Fondos del equipo", () => goTo("fondos"), false],
              [ShoppingBag, "Ventas manuales", () => goTo("ventas"), false],
              [History, "Actividad", () => goTo("actividad"), false],
            ].map(([Icon, label, onClick, disabled]) => (
              <button key={label} type="button" onClick={onClick} disabled={disabled} className="flex min-h-11 flex-shrink-0 items-center gap-1.5 rounded-full border border-outline-variant bg-surface-container-lowest px-3.5 text-[13px] font-bold text-on-surface hover:bg-surface-container disabled:opacity-50">
                <Icon className="h-4 w-4 text-tertiary-accent" aria-hidden="true" /> {label}
              </button>
            ))}
          </nav>
        </>
      )}

      {mergedStaff.length === 0 && (
        <div className="rounded-lg border border-dashed border-outline-variant p-8 text-center text-body-md text-on-surface-variant">
          Todavía no creaste ningún usuario de sistema.
          <EmptyHelp title="¿Qué es un usuario de sistema?" className="mt-4">Es una cuenta para alguien de tu equipo (un vendedor, un cajero). Tú eliges qué secciones ve y si solo puede mirar o también modificar, sin darle acceso a todo tu negocio.</EmptyHelp>
        </div>
      )}

      {/* Los usuarios creados van siempre primero, con lo que llevan ganado y sus accesos rápidos. */}
      {mergedStaff.length > 0 && (
        <section aria-label="Usuarios registrados">
          <h2 className="mb-3 text-[18px] font-bold text-on-surface">Usuarios registrados</h2>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {[...mergedStaff].sort((a, b) => Number(b.isActive) - Number(a.isActive)).map((staff) => (
              <StaffCard
                key={staff.id}
                staff={staff}
                wallet={walletById.get(staff.id)}
                onView={(s) => setViewingStaffId(s.id)}
                onAssign={(s) => setAssigning({ staffId: s.id })}
                onFunds={(s) => setAddingFunds({ staffId: s.id })}
              />
            ))}
          </div>
        </section>
      )}

      <div id="pagos" className="mt-8 scroll-mt-4">
        <StaffPayoutsPanel />
      </div>
      <div id="fondos" className="scroll-mt-4">
        <TeamFunds url="/vendor-staff/wallets" queryKey={["team-funds"]} />
        <CommissionHoldCard />
      </div>
      <StaffReviewsPanel onChanged={() => invalidate()} />

      {mergedStaff.length > 0 && (
        <div id="ventas" className="scroll-mt-4">
          <ManualSalesOversight staffList={mergedStaff} />
        </div>
      )}

      {mergedStaff.length > 0 && (
        <div id="actividad" className="scroll-mt-4">
          <TeamActivityPanel staffList={mergedStaff} />
        </div>
      )}

      {assigning && <AssignSaleModal staffList={mergedStaff} staffId={assigning.staffId} onClose={() => setAssigning(null)} />}
      {addingFunds && <AddFundsModal staffList={mergedStaff} staffId={addingFunds.staffId} defaultCurrency={defaultCurrency} onClose={() => setAddingFunds(null)} />}

      {creating && (
        <CreateStaffModal
          isRestaurant={vendor?.isRestaurant}
          onClose={() => setCreating(false)}
          onCreated={(saved) => {
            setCreating(false);
            invalidate();
            askWhatsapp(saved);
          }}
        />
      )}
      {/* La ficha va antes que Editar e Historial: los tres son fixed z-50 y gana el último en el DOM, así que con la ficha
          al final "Editar" e "Historial" se abrían debajo de ella y no se podían usar. */}
      {viewingStaff && (
        <StaffDetailModal
          staff={viewingStaff}
          isRestaurant={vendor?.isRestaurant}
          onClose={() => setViewingStaffId(null)}
          onEdit={setEditing}
          onHistory={setViewingHistory}
          onReassign={(s) => setReassigningStaffId(s.id)}
        />
      )}
      {editing && (
        <EditStaffModal
          staff={editing}
          isRestaurant={vendor?.isRestaurant}
          onClose={() => setEditing(null)}
          onSaved={(saved) => {
            setEditing(null);
            invalidate();
            askWhatsapp(saved);
          }}
        />
      )}
      {viewingHistory && <StaffHistoryModal staff={viewingHistory} onClose={() => setViewingHistory(null)} />}
      {confirmingWhatsapp && <StaffWhatsappModal staff={confirmingWhatsapp} onClose={() => setConfirmingWhatsapp(null)} />}
      {reassigningStaffId && (
        <ReassignModal staffList={mergedStaff} initialToId={reassigningStaffId} onClose={() => setReassigningStaffId(null)} />
      )}
    </div>
  );
}
