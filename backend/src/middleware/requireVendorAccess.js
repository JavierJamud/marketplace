import { prisma } from "../lib/prisma.js";
import { AppError } from "../utils/AppError.js";
import { planAllows, getPlanConfig } from "../lib/planConfig.js";
import { STAFF_TERMS_VERSION } from "../constants/staffTerms.js";

// Un intento no autorizado de un usuario del equipo se bloquea y se reporta (lib/staffSecurity.js). Import tardío: esa librería
// usa correo y avisos, que a su vez importan controladores.
async function reportDenied(req, staff, kind, sections) {
  if (!staff?.isActive) return;
  const { reportStaffViolation } = await import("../lib/staffSecurity.js");
  void reportStaffViolation({ userId: req.user.id, kind, detail: sections.length ? `sección ${sections.join(" / ")}` : "", path: `${req.method} ${String(req.originalUrl ?? "").split("?")[0]}`, ip: req.ip });
}

// Usuarios del equipo: son del plan de pago. Si la tienda bajó de plan, las cuentas se conservan pero no entran hasta que vuelva.
// Lo mismo con el tope de usuarios (maxStaffUsers): si la tienda pasa a un plan con menos usuarios que los activos, entran
// solo los más antiguos hasta llegar al tope y el resto queda en pausa (sus cuentas no se tocan). Antes solo se miraba el
// interruptor, así que bajar de plan dejaba entrar a todos aunque el plan nuevo permitiera menos.
async function assertStaffPlan(staff) {
  if (!staff) return;
  const vendor = await prisma.vendor.findUnique({ where: { id: staff.vendorId }, select: { planType: true } });
  if (!vendor) return;
  if (!(await planAllows(vendor.planType, "allowStaffUsers"))) {
    throw new AppError("El plan actual de la tienda no incluye usuarios del equipo. Pide al dueño que cambie de plan.", 403, { planRequired: "allowStaffUsers" });
  }
  const max = (await getPlanConfig(vendor.planType))?.maxStaffUsers ?? null;
  if (max === null) return;
  // Mismo orden en cada petición (fecha de alta y, si empatan, el id) para que el mismo grupo quede dentro siempre.
  const allowed = await prisma.vendorStaff.findMany({
    where: { vendorId: staff.vendorId, isActive: true },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    take: max,
    select: { id: true },
  });
  if (!allowed.some((s) => s.id === staff.id)) {
    throw new AppError("El plan actual de la tienda tiene menos usuarios del equipo que los activos. Pide al dueño que desactive a alguien o cambie de plan.", 403, { planRequired: "maxStaffUsers" });
  }
}

// Lo que se guarda en la ventana de configuración: datos de la tienda, logo y zonas de venta. Los documentos van por /verification.
// Con o sin /api delante: nginx se lo quita en producción y en local no existe.
const SETUP_WRITES = [
  ["PATCH", /^(\/api)?\/vendors\/me\/?$/],
  ["POST", /^(\/api)?\/vendors\/me\/logo\/?$/],
  ["POST", /^(\/api)?\/vendors\/me\/locations(\/sync-province)?\/?$/],
  ["DELETE", /^(\/api)?\/vendors\/me\/locations\/[^/]+$/],
];
const isSetupWrite = (method, url) => {
  const path = url.split("?")[0];
  return SETUP_WRITES.some(([m, re]) => m === method && re.test(path));
};

// Estado de la tienda en el servidor (auditoría run-2): antes el bloqueo solo lo aplicaba VendorLayout.jsx en pantalla.
// Tienda eliminada: nadie del panel entra. Bloqueada o suspendida: solo las rutas sin sección (las que carga la pantalla
// de bloqueo, como /vendors/me o los avisos); las secciones con datos y toda escritura quedan cerradas.
async function assertVendorUsable(req, staff, { strict }) {
  const where = staff ? { id: staff.vendorId } : { userId: req.user.id };
  const vendor = await prisma.vendor.findUnique({ where, select: { deletedAt: true, isBlocked: true, status: true, billingSuspendedAt: true, planExpiredAt: true, activatedAt: true, activationStatus: true } });
  if (!vendor) return; // el controlador responde "no tienes tienda"
  if (vendor.deletedAt) throw new AppError("Esta tienda fue eliminada.", 403, { vendorState: "deleted" });
  // Plan vencido sin pagar (sin días de gracia): el panel queda solo para leer y pagar. Ninguna modificación (perfil, productos,
  // pedidos, ajustes) hasta que el pago se apruebe; los avisos sí se pueden marcar como leídos. Una tienda nueva que aún se prepara
  // (planExpiredAt vacío) sí puede editar.
  // Tienda nueva sin aprobar (o con el plan vencido): el panel es solo para conocerlo. Los avisos y los mensajes al equipo de la
  // plataforma sí funcionan, y mientras configura su cuenta (antes de pagar) o corrige lo que el equipo le devolvió puede
  // guardar esos datos y nada más: ni productos, ni pedidos, ni ajustes.
  if (["AWAITING_PAYMENT", "IN_REVIEW", "NEEDS_FIXES"].includes(vendor.activationStatus) && !["GET", "HEAD", "OPTIONS"].includes(req.method)) {
    const url = String(req.originalUrl ?? "");
    const settingUp = vendor.activationStatus === "NEEDS_FIXES" || (vendor.activationStatus === "AWAITING_PAYMENT" && !vendor.planExpiredAt && !vendor.activatedAt);
    if (!url.includes("/notifications") && !url.includes("/me/messages") && !(settingUp && isSetupWrite(req.method, url))) {
      throw new AppError(
        vendor.planExpiredAt
          ? "Tu plan venció y tu tienda está suspendida. Paga un plan desde Suscripción: mientras tanto no se puede modificar nada."
          : vendor.activationStatus === "IN_REVIEW"
            ? "Estamos revisando tu tienda. Hasta que el equipo la apruebe no se puede modificar nada."
            : "Primero termina de configurar tu cuenta y paga tu plan. Cuando el equipo la apruebe podrás publicar y vender.",
        403,
        { vendorState: vendor.planExpiredAt ? "expired" : "unpaid" }
      );
    }
  }
  // Suspendida por falta de pago del plan: no se ve en público, pero el dueño sigue usando su panel completo para pagar y
  // dejarlo todo listo para volver (decisión de planBilling.service.js: la suspensión corta la tienda pública, no el
  // panel). El personal no puede pagar, así que con la tienda suspendida no entra ni a las rutas sin sección: antes seguía
  // vendiendo y editando como si nada, saltándose el "impago, limitado, suspendida" del plan.
  if (staff && vendor.billingSuspendedAt) {
    throw new AppError("La tienda está suspendida por falta de pago. Avisa al dueño.", 403, { vendorState: "billing" });
  }
  if (strict && (vendor.isBlocked || (vendor.status === "SUSPENDED" && !vendor.billingSuspendedAt))) {
    throw new AppError("Tu tienda está bloqueada. Revisa el aviso en tu panel.", 403, { vendorState: "blocked" });
  }
}

// Un usuario del equipo que todavía no se tomó la foto ni confirmó sus datos no puede usar el panel. Los usuarios que ya
// existían antes de este paso quedaron confirmados al migrar.
function assertProfileConfirmed(staff) {
  if (staff?.isActive && !staff.profileConfirmedAt) {
    throw new AppError("Antes de empezar, tómate una foto y confirma tus datos.", 403, { staffState: "PROFILE_PENDING" });
  }
  // Sin aceptar la versión vigente de los términos de uso del equipo no se abre ninguna sección.
  if (staff?.isActive && staff.termsVersion !== STAFF_TERMS_VERSION) {
    throw new AppError("Antes de seguir, lee y acepta los términos de uso.", 403, { staffState: "TERMS_PENDING" });
  }
}

// Bloque 183 (pedido explícito — "solo le va a salir la sección de pedidos
// o la que él designe... las demás secciones él no las verá"): reemplaza
// requireRole("VENDOR","ADMIN") en las rutas del panel de vendedor que
// tienen una sección asignable de verdad. VENDOR/ADMIN pasan siempre
// (dueño de la tienda / soporte de la plataforma — igual que hoy, sin
// ningún cambio de comportamiento para ellos). Un VENDOR_STAFF (usuario de
// sistema) solo pasa si `section` está en su `allowedSections` Y sigue
// activo — el frontend ya oculta lo que no puede ver (VendorLayout.jsx
// filtra el NAV), pero la app real de la restricción es esto: nunca
// alcanza con ocultar un botón, cualquiera puede pegarle directo a la API.
//
// Sin argumentos (`requireVendorAccess()`) = "avísale que sos alguien del
// panel de este negocio, sin importar qué sección" — para endpoints que
// TODO usuario de sistema necesita sin importar su sección asignada (el
// propio /vendors/me para que cargue el layout, el buscador global, las
// notificaciones). Con más de una sección (`requireVendorAccess("pedidos",
// "mesas")`) alcanza con tener CUALQUIERA de las listadas — útil para
// acciones que en la práctica viven a caballo entre 2 pantallas (ej. crear
// un pedido manual desde Mesas).
export function requireVendorAccess(...sections) {
  return async (req, _res, next) => {
    if (!req.user) throw new AppError("No autenticado.", 401);

    if (req.user.role === "ADMIN") return next();
    if (req.user.role === "VENDOR") {
      await assertVendorUsable(req, null, { strict: sections.length > 0 });
      return next();
    }

    if (req.user.role === "VENDOR_STAFF") {
      const staff = await prisma.vendorStaff.findUnique({ where: { userId: req.user.id } });
      const hasAccess = sections.length === 0 || sections.some((s) => staff?.allowedSections.includes(s));
      // Hasta que no se tome la foto y confirme sus datos, el panel está cerrado (ver confirmMyProfile en vendorStaff.controller.js).
      assertProfileConfirmed(staff);
      if (staff?.isActive && hasAccess) {
        await assertVendorUsable(req, staff, { strict: sections.length > 0 });
        await assertStaffPlan(staff);
        req.vendorStaff = staff; // Disponible para quien lo necesite (ver vendorStaff.controller.js).
        return next();
      }
    }

    if (req.user.role === "VENDOR_STAFF") {
      const staff = await prisma.vendorStaff.findUnique({ where: { userId: req.user.id }, select: { isActive: true } });
      await reportDenied(req, staff, "SECTION_DENIED", sections);
    }
    throw new AppError("No tienes permiso para esta sección. El intento quedó registrado y se avisó al administrador.", 403);
  };
}

// Bloque 185 (pedido explícito — "también debe seleccionar qué permisos
// tendrá el usuario en esa sección, si solo lectura o modificar, si leer o
// escribir"): nivel efectivo de una sección para un usuario de sistema.
// Ausente en `sectionPermissions` (nunca configurado, o el usuario se creó
// antes de este bloque) = "manage" — nadie pierde funcionalidad de golpe
// con la migración que agregó la columna.
export function staffSectionLevel(staff, section) {
  return staff?.sectionPermissions?.[section] ?? "manage";
}

// Igual que requireVendorAccess, pero además exige nivel "manage" en AL
// MENOS una de las secciones listadas — para las rutas que escriben/
// modifican datos (crear, editar, borrar, cambiar de estado). Las rutas de
// solo lectura (listar/ver) siguen usando requireVendorAccess a secas: un
// usuario en "view" todavía necesita poder VER la sección, solo no tocarla.
// VENDOR/ADMIN nunca pasan por ningún chequeo de nivel — son el dueño de la
// tienda o soporte de la plataforma, sin restricciones de por sí.
export function requireVendorWrite(...sections) {
  return async (req, _res, next) => {
    if (!req.user) throw new AppError("No autenticado.", 401);

    if (req.user.role === "ADMIN") return next();
    if (req.user.role === "VENDOR") {
      await assertVendorUsable(req, null, { strict: true });
      return next();
    }

    if (req.user.role === "VENDOR_STAFF") {
      const staff = await prisma.vendorStaff.findUnique({ where: { userId: req.user.id } });
      assertProfileConfirmed(staff);
      if (staff?.isActive) await assertVendorUsable(req, staff, { strict: true });
      const hasWriteAccess =
        sections.length === 0
          ? staff?.allowedSections.length > 0
          : sections.some((s) => staff?.allowedSections.includes(s) && staffSectionLevel(staff, s) === "manage");
      if (staff?.isActive && hasWriteAccess) {
        await assertStaffPlan(staff);
        req.vendorStaff = staff;
        return next();
      }
    }

    if (req.user.role === "VENDOR_STAFF") {
      const staff = await prisma.vendorStaff.findUnique({ where: { userId: req.user.id }, select: { isActive: true } });
      await reportDenied(req, staff, "WRITE_DENIED", sections);
    }
    throw new AppError("Tienes acceso de solo lectura a esta sección: no puedes modificarla. El intento quedó registrado y se avisó al administrador.", 403);
  };
}
