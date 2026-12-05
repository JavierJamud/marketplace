import { emailTakenInRealm } from "../lib/accountRealm.js";
import { assertPhoneFree, assertStaffPhoneFree } from "../lib/phoneUniqueness.js";
import { assertNotBlacklisted } from "../lib/blacklist.js";
import { z } from "zod";
import bcrypt from "bcryptjs";
import { randomBytes } from "node:crypto";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { prisma } from "../lib/prisma.js";
import { AppError } from "../utils/AppError.js";
import { emailField } from "../utils/emailField.js";
import { resolveMyVendor } from "../utils/resolveVendor.js";
import { logActivity } from "../lib/activityLog.js";
import { sendVendorStaffInviteEmail, sendVendorStaffReviewResolvedEmail } from "../lib/email.js";
import { env } from "../config/env.js";
import { newAgentCode } from "../lib/agentCode.js";
import { signatureDataUrl, signatureFromDataUrl } from "../services/invoices.service.js";
import { canSendNow, enqueueStaffInvite, getSession, kindEnabled } from "../whatsapp/outbox.js";
import { VENDOR_SECTION_KEYS, pruneSectionPermissions, withStaffTypeSections } from "../constants/vendorSections.js";
import { assertPlanAllows, getPlanLimit } from "../lib/planConfig.js";
import { plansOffering, plansSentence } from "../lib/planUpsell.js";
import { deleteUploadedImages } from "../lib/uploadFiles.js";
import { normalizePhone, samePhone } from "../whatsapp/phone.js";
import { STAFF_TERMS_VERSION } from "../constants/staffTerms.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
export const STAFF_PHOTO_UPLOAD_DIR = join(__dirname, "..", "..", "uploads", "vendor-staff");

// Bloque 183 (pedido explícito — "quiero que el administrador, vendedor,
// dueño del negocio... pueda crear usuarios con roles dentro de su
// negocio"): panel del DUEÑO para gestionar sus propios usuarios de
// sistema — nunca accesible para un VENDOR_STAFF entre sí (la ruta exige
// requireRole("VENDOR","ADMIN"), nunca requireVendorAccess — evita que un
// usuario con acceso pueda crear una puerta trasera para sí mismo).

const whatsappConfirmed = (staff) => !!staff.whatsappVerifiedPhone && samePhone(staff.whatsappVerifiedPhone, staff.phone);

// En qué punto está cada usuario: INACTIVE (desactivado), INVITED (todavía no entró), PROFILE_PENDING (entró, falta la foto y
// confirmar sus datos), REVIEW (pidió que la tienda revise sus datos) o ACTIVE.
function staffStatus(staff, user) {
  if (!staff.isActive) return "INACTIVE";
  if (staff.profileConfirmedAt) return "ACTIVE";
  if ((staff.reviews ?? []).some((r) => r.status === "PENDING")) return "REVIEW";
  return user.lastLoginAt ? "PROFILE_PENDING" : "INVITED";
}

function publicStaff(staff) {
  // La firma (imagen) nunca sale en el listado: solo se dice si la tiene.
  const { user, reviews, signature, ...rest } = staff;
  const pending = (reviews ?? []).find((r) => r.status === "PENDING") ?? null;
  return {
    ...rest,
    whatsappConfirmed: whatsappConfirmed(staff),
    email: user.email,
    fullName: user.fullName,
    isSuspended: user.isSuspended,
    lastLoginAt: user.lastLoginAt,
    status: staffStatus(staff, user),
    hasSignature: !!signature,
    pendingReview: pending ? { id: pending.id, reason: pending.reason, changes: pending.changes, createdAt: pending.createdAt } : null,
  };
}

const REVIEW_INCLUDE = { reviews: { where: { status: "PENDING" }, orderBy: { createdAt: "desc" }, take: 1 } };

export async function listMyStaff(req, res) {
  const vendor = await resolveMyVendor(req.user.id);
  const staff = await prisma.vendorStaff.findMany({
    where: { vendorId: vendor.id },
    include: { user: { select: { email: true, fullName: true, isSuspended: true, lastLoginAt: true } }, ...REVIEW_INCLUDE },
    orderBy: { createdAt: "desc" },
  });
  res.json({ staff: staff.map(publicStaff), sections: VENDOR_SECTION_KEYS });
}

// Bloque 185: mismo criterio que allowedSections de abajo — llega como JSON
// stringificado (va junto con la foto en el mismo FormData). Solo se
// guardan los niveles de las secciones que además están en allowedSections
// (filtrado en el controller, no acá — ahí ya tenemos las dos listas
// juntas); una sección sin nivel explícito se trata como "manage" en tiempo
// de chequeo (ver staffSectionLevel, requireVendorAccess.js), nunca hace
// falta rellenarla acá con un default.
const sectionPermissionsSchema = z
  .string()
  .optional()
  .transform((s) => {
    if (!s) return {};
    try {
      return JSON.parse(s);
    } catch {
      return {};
    }
  })
  .pipe(z.record(z.enum(VENDOR_SECTION_KEYS), z.enum(["view", "manage"])));

const createStaffSchema = z.object({
  email: emailField(),
  fullName: z.string().trim().min(2, "Ingresa el nombre del usuario."),
  // Bloque 198 (pedido explícito — "ventas manuales"): opcional — solo hace
  // falta si el vendedor le va a dar acceso a esa sección, pero se pide
  // siempre acá para no tener que editarlo después.
  phone: z.string().trim().optional(),
  // Bloque 200 (pedido explícito — "al crear un usuario se debe poder
  // especificar si es un agente de venta o un mesero"): llega como string
  // plano (FormData) — "" o ausente = sin tipo específico.
  staffType: z
    .union([z.enum(["SALES_AGENT", "WAITER"]), z.literal("")])
    .optional()
    .transform((v) => (v ? v : null)),
  // Bloque 205 (pedido explícito — "especificar si el usuario recibe las
  // notificaciones de nuevos pedidos... los meseros la llevarán marcada
  // predeterminadamente, pero los agentes de ventas no"): llega como string
  // ("true"/"false", FormData) — ausente = sin preferencia explícita del
  // formulario, se aplica el default por staffType acá abajo (ver
  // createMyStaff). El formulario de VendorUsers.jsx en la práctica siempre
  // manda un valor explícito; esto es solo la red de seguridad del lado del
  // servidor para cualquier otro caller.
  receivesOrderNotifications: z
    .enum(["true", "false"])
    .optional()
    .transform((v) => (v === undefined ? undefined : v === "true")),
  // Solo ve los pedidos que llevan su código de agente ("true"/"false", FormData).
  ordersOnlyOwn: z.enum(["true", "false"]).optional().transform((v) => v === "true"),
  // Bloque 171: avisos de mesa a su WhatsApp ("true"/"false", FormData). No sale nada hasta que confirme el número con código.
  whatsappTables: z.enum(["true", "false"]).optional().transform((v) => v === "true"),
  // Fase 1 de agentes: id de la comprobación del WhatsApp de este teléfono (target "staff-invite"): la persona envió el código.
  whatsappCheckId: z.string().max(40).optional(),
  // Fase 2: puede proponer pedidos (la tienda los aprueba). "true"/"false" por el FormData.
  canCreateOrders: z.enum(["true", "false"]).optional().transform((v) => v === "true"),
  // Puede crear pedidos directo, sin aprobación (no con comisión).
  directOrders: z.enum(["true", "false"]).optional().transform((v) => v === "true"),
  // Porcentaje que gana de lo que vende con su código (0 a 100; "" = sin definir). Llega como texto por el FormData.
  commissionPercent: z
    .string()
    .optional()
    .transform((v) => (v === undefined || v.trim() === "" ? null : Number(v.replace(",", "."))))
    .pipe(z.number({ invalid_type_error: "El porcentaje de comisión no es válido." }).min(0, "El porcentaje no puede ser negativo.").max(100, "El porcentaje no puede pasar de 100.").nullable()),
  // Bloque 183: llega como JSON stringificado dentro de un FormData (va
  // junto con la foto, multipart/form-data) — nunca un array real en el
  // body de multer.
  // Bloque 200 (pedido explícito — "no es obligatorio asignarle acceso a
  // ninguna de las sesiones, ya que normalmente sin acceso, cuando acceden
  // podrán ver la sección de mi perfil"): ya NO exige mínimo 1 — un usuario
  // sin ninguna sección es válido, simplemente solo ve "Mi perfil".
  // Punto de venta donde trabaja ("" = toda la tienda).
  pointId: z.string().max(40).optional().transform((v) => v || null),
  allowedSections: z
    .string()
    .transform((s) => {
      try {
        return JSON.parse(s);
      } catch {
        return [];
      }
    })
    .pipe(z.array(z.enum(VENDOR_SECTION_KEYS))),
  sectionPermissions: sectionPermissionsSchema,
});

// Tope de usuarios del plan (maxStaffUsers). Cuenta solo los activos: desactivar a alguien (no se borra, para conservar su
// historial de ventas y actividad) libera su cupo. Antes contaba también a los desactivados, así que al llegar al tope el
// dueño no podía reemplazar a un empleado que se fue. Lo usan el alta y la reactivación.
async function assertStaffSlotFree(vendor) {
  const maxStaffUsers = await getPlanLimit(vendor, "maxStaffUsers");
  if (maxStaffUsers === null) return;
  const activeCount = await prisma.vendorStaff.count({ where: { vendorId: vendor.id, isActive: true } });
  if (activeCount < maxStaffUsers) return;
  // Los planes con más usuarios salen de la base (planUpsell.js), nunca de una lista escrita aquí.
  const more = plansSentence(await plansOffering("allowStaffUsers", { limitKey: "maxStaffUsers", above: maxStaffUsers }), {
    one: "Para tener más, cámbiate al plan",
    many: "Para tener más, cámbiate a uno de estos planes:",
  });
  const lead = `Tu plan permite hasta ${maxStaffUsers} ${maxStaffUsers === 1 ? "usuario activo" : "usuarios activos"} del equipo. Desactiva a uno para liberar su lugar.`;
  throw new AppError([lead, more].filter(Boolean).join(" "), 403, { planRequired: "maxStaffUsers" });
}

// Bloque 187: pruneSectionPermissions ahora vive en
// constants/vendorSections.js (compartida con admin.controller.js, que
// necesita el mismo recorte al editar un usuario ajeno).

// Bloque 183 (pedido explícito — "normalmente, el usuario, para crearlo,
// solo el vendedor deberá ingresar un correo electrónico"): además del
// correo (obligatorio) se pide nombre y a qué secciones tiene acceso — un
// User real se crea de una, pero SIN contraseña utilizable todavía
// (passwordHash con un valor aleatorio que nadie conoce, mustSetPassword
// en true) — la persona la define ella misma la primera vez que intenta
// entrar (ver login()/auth.controller.js), nunca el vendedor la escribe
// por ella.
// Comprobación previa del WhatsApp de un usuario nuevo. Es opcional: devuelve la fila verificada si la tienda ya confirmó el número
// antes de crearlo; si no, null y el usuario se crea con el número sin confirmar. Después se confirma con el mensaje de 24 horas
// (la persona envía el código al número de la plataforma) y el panel se actualiza solo.
async function checkInvitePhone(ownerUserId, phone, checkId) {
  const raw = phone?.trim();
  if (!raw || !checkId) return null;
  const row = await prisma.whatsappVerification.findFirst({ where: { id: checkId, userId: ownerUserId, target: "STAFF_INVITE", verifiedAt: { not: null } } });
  if (row && samePhone(row.phone, raw) && Date.now() - row.verifiedAt.getTime() < 2 * 60 * 60 * 1000) return row;
  return null;
}

// Invitación por correo y, si ya confirmó su número, por WhatsApp. Un fallo de envío nunca deshace el alta.
async function sendInvite({ user, staff, vendor }) {
  const emailResult = await sendVendorStaffInviteEmail(user, vendor.companyName, { agentCode: staff.agentCode }).catch(() => null);
  void enqueueStaffInvite({
    userId: user.id, vendorId: vendor.id, phone: staff.phone, verifiedPhone: staff.whatsappVerifiedPhone,
    name: user.fullName.split(" ")[0], storeName: vendor.companyName, url: `${env.frontendUrl}/vendedor/ingresar`, agentCode: staff.agentCode,
  }).catch((err) => console.error("[whatsapp] invitación al personal:", err.message));
  return emailResult;
}

export async function createMyStaff(req, res) {
  const vendor = await resolveMyVendor(req.user.id);
  // Bloque 52 (pedido explícito — "si el chatbot de la tienda, si se lo
  // podemos permitir o no... y todo por el estilo" aplicado a personal):
  // antes cualquier tienda podía crear usuarios de sistema sin límite.
  await assertPlanAllows(vendor, "allowStaffUsers", "Tu plan actual no incluye personal de tienda.");
  await assertStaffSlotFree(vendor);
  const data = createStaffSchema.parse(req.body);
  const email = data.email.trim().toLowerCase();
  await assertOwnPoint(vendor.id, data.pointId);

  // El personal es una cuenta de negocio: su correo no se repite entre cuentas de negocio. Una cuenta de cliente con el
  // mismo correo es otra cuenta, separada (lib/accountRealm.js).
  if (await emailTakenInRealm(email, "business")) throw new AppError("Ya existe una cuenta de negocio con ese correo.", 409);
  await assertNotBlacklisted({ email, phone: data.phone });
  if (data.phone?.trim()) {
    await assertPhoneFree(data.phone, {}, "Ese teléfono ya lo usa otra cuenta.");
    await assertStaffPhoneFree(data.phone);
  }

  // Fase 1 de agentes: el teléfono se comprueba antes de crear al usuario. La persona envió el código desde ese número (así se
  // sabe que tiene WhatsApp y que es suyo). Si la plataforma no puede enviar códigos en este momento, el usuario se crea con
  // el número sin confirmar y sus avisos por WhatsApp quedan apagados hasta que lo confirme.
  const phoneCheck = await checkInvitePhone(req.user.id, data.phone, data.whatsappCheckId);

  // Bloque 183: nunca null (la columna sigue siendo NOT NULL) — un hash de
  // 32 bytes random es, en la práctica, un password que nadie puede
  // adivinar ni usar nunca; mustSetPassword es lo que de verdad decide que
  // hace falta pasar por el flujo de definir una contraseña propia.
  const unusablePasswordHash = await bcrypt.hash(randomBytes(32).toString("hex"), 10);

  // Bloque 200: el tipo elegido precarga su(s) sección(es) — union con lo
  // que el dueño ya haya tildado a mano, nunca un reemplazo.
  const allowedSections = withStaffTypeSections(data.allowedSections, data.staffType);
  // Bloque 205: default por tipo si el formulario no mandó nada explícito —
  // meseros SÍ reciben el aviso en pantalla de pedidos nuevos por default
  // (lo necesitan para su trabajo), agentes de ventas NO (no atienden
  // pedidos de mesa) — el dueño puede prender/apagar esto para cualquiera
  // de los dos desde el checkbox.
  const receivesOrderNotifications = data.receivesOrderNotifications ?? data.staffType === "WAITER";

  const { user, staff } = await prisma.$transaction(async (tx) => {
    const user = await tx.user.create({
      data: {
        email,
        fullName: data.fullName.trim(),
        role: "VENDOR_STAFF",
        passwordHash: unusablePasswordHash,
        mustSetPassword: true,
      },
    });
    const staff = await tx.vendorStaff.create({
      data: {
        userId: user.id,
        vendorId: vendor.id,
        allowedSections,
        sectionPermissions: pruneSectionPermissions(allowedSections, data.sectionPermissions),
        // La foto la toma la persona al entrar por primera vez (ver confirmMyProfile): ya no la sube la tienda al crearla.
        photoUrl: null,
        phone: data.phone?.trim() || null,
        whatsappVerifiedPhone: phoneCheck ? normalizePhone(data.phone) : null,
        whatsappVerifiedAt: phoneCheck?.verifiedAt ?? null,
        inviteSentAt: new Date(),
        agentCode: await newAgentCode(tx),
        canCreateOrders: data.canCreateOrders,
        directOrders: data.directOrders && !(Number(data.commissionPercent) > 0),
        commissionPercent: data.commissionPercent,
        staffType: data.staffType,
        receivesOrderNotifications,
        // Un agente de ventas siempre ve solo lo suyo; los demás, lo que la tienda elija (por defecto solo su parte).
        ordersOnlyOwn: data.staffType === "SALES_AGENT" || data.ordersOnlyOwn,
        whatsappTables: data.whatsappTables,
        pointId: data.pointId,
        createdByUserId: req.user.id,
      },
    });
    return { user, staff };
  });

  // Esa comprobación ya cumplió su trabajo; se borra para que no sirva para otro usuario.
  if (phoneCheck) await prisma.whatsappVerification.delete({ where: { id: phoneCheck.id } }).catch(() => {});
  // Si la tienda mandó una foto (versiones viejas del formulario), no se usa: la toma la propia persona.
  if (req.file) void deleteUploadedImages([`/uploads/vendor-staff/${req.file.filename}`]);

  await sendInvite({ user, staff, vendor });

  logActivity({
    actorId: req.user.id,
    actorRole: "VENDOR",
    vendorId: vendor.id,
    action: "vendor_staff_created",
    description: `Creó el usuario "${user.fullName}" (${user.email}) con acceso a: ${allowedSections.join(", ") || "ninguna sección"}`,
    meta: { staffUserId: user.id, allowedSections, staffType: data.staffType },
  });

  res.status(201).json({ staff: publicStaff({ ...staff, user }) });
}

async function findMyStaffOr404(vendorId, staffId) {
  const staff = await prisma.vendorStaff.findUnique({
    where: { id: staffId },
    include: { user: { select: { id: true, email: true, fullName: true, isSuspended: true, lastLoginAt: true } } },
  });
  if (!staff || staff.vendorId !== vendorId) throw new AppError("Usuario no encontrado.", 404);
  return staff;
}

const updateStaffSchema = z.object({
  fullName: z.string().trim().min(2).optional(),
  email: emailField().optional(),
  phone: z.string().trim().nullable().optional(),
  // Bloque 200: ya NO exige mínimo 1 — mismo criterio que createStaffSchema.
  allowedSections: z.array(z.enum(VENDOR_SECTION_KEYS)).optional(),
  // Bloque 185: acá SÍ llega como objeto real (esta ruta no es multipart,
  // es un PATCH JSON normal — a diferencia de createMyStaff, que comparte
  // FormData con la foto).
  sectionPermissions: z.record(z.enum(VENDOR_SECTION_KEYS), z.enum(["view", "manage"])).optional(),
  isActive: z.boolean().optional(),
  // Bloque 200: null = "sin tipo específico"; ausente = no tocar el que ya
  // tenía. Elegir/cambiar el tipo acá también precarga su(s) sección(es),
  // igual que al crear (ver más abajo).
  staffType: z.enum(["SALES_AGENT", "WAITER"]).nullable().optional(),
  // Bloque 205: PATCH normal (JSON), a diferencia de createStaffSchema —
  // acá sí llega como boolean real, no string.
  receivesOrderNotifications: z.boolean().optional(),
  ordersOnlyOwn: z.boolean().optional(),
  whatsappTables: z.boolean().optional(),
  canCreateOrders: z.boolean().optional(),
  directOrders: z.boolean().optional(),
  // Porcentaje de comisión de sus ventas (0 a 100); null = sin definir.
  commissionPercent: z.number().min(0, "El porcentaje no puede ser negativo.").max(100, "El porcentaje no puede pasar de 100.").nullable().optional(),
  // null = toda la tienda.
  pointId: z.string().max(40).nullable().optional(),
});

async function assertOwnPoint(vendorId, pointId) {
  if (!pointId) return;
  const point = await prisma.salePoint.findFirst({ where: { id: pointId, vendorId }, select: { id: true } });
  if (!point) throw new AppError("Ese punto de venta ya no existe. Actualiza la página e inténtalo de nuevo.", 400);
}

// Bloque 183 (pedido explícito — "en el panel de los vendedores... también
// se podrá cambiar la información de esos usuarios"): a diferencia del
// propio usuario (que solo puede cambiar su contraseña, nunca su nombre ni
// correo — ver updateMyPassword, auth.controller.js, sin cambios), el
// DUEÑO sí puede editar todo desde acá.
export async function updateMyStaff(req, res) {
  const vendor = await resolveMyVendor(req.user.id);
  const staff = await findMyStaffOr404(vendor.id, req.params.id);
  const data = updateStaffSchema.parse(req.body);
  await assertOwnPoint(vendor.id, data.pointId);
  // Reactivar a alguien vuelve a ocupar un lugar del plan: mismo tope que el alta.
  if (data.isActive === true && !staff.isActive) await assertStaffSlotFree(vendor);

  let emailChanged = false;
  if (data.email) {
    const email = data.email.trim().toLowerCase();
    if (await emailTakenInRealm(email, "business", staff.userId)) throw new AppError("Ese correo ya está en uso por otra cuenta.", 409);
    await assertNotBlacklisted({ email }, { userId: staff.userId });
    const current = await prisma.user.findUnique({ where: { id: staff.userId }, select: { email: true } });
    emailChanged = current?.email.toLowerCase() !== email;
  }
  if (data.phone?.trim()) {
    await assertNotBlacklisted({ phone: data.phone }, { userId: staff.userId });
    await assertPhoneFree(data.phone, { userId: staff.userId }, "Ese teléfono ya lo usa otra cuenta.");
    await assertStaffPhoneFree(data.phone, { staffId: staff.id });
  }

  // Bloque 200: si esta llamada cambia (o por primera vez fija) el tipo,
  // sus secciones default se agregan — union con lo que ya tenía/lo que
  // esta misma llamada haya mandado en allowedSections, nunca un reemplazo.
  const sectionsBeforeTypeMerge = data.allowedSections ?? staff.allowedSections;
  const nextSections =
    data.staffType !== undefined ? withStaffTypeSections(sectionsBeforeTypeMerge, data.staffType) : sectionsBeforeTypeMerge;
  // Bloque 185: si esta llamada cambia allowedSections, sectionPermissions
  // se recalcula contra la lista NUEVA (nunca la vieja) — así sacarle una
  // sección a alguien no deja un nivel "manage" huérfano guardado, listo
  // para reaparecer si se la vuelven a dar sin querer especificar nivel.
  const nextPermissions = data.sectionPermissions
    ? { ...(staff.sectionPermissions ?? {}), ...data.sectionPermissions }
    : staff.sectionPermissions;

  const earnsCommission = Number(data.commissionPercent !== undefined ? data.commissionPercent : staff.commissionPercent) > 0;
  if (data.directOrders === true && earnsCommission) {
    throw new AppError("Quien cobra comisión no crea pedidos directo: propone el pedido y la tienda lo aprueba. Quita la comisión primero.", 400);
  }

  const [updatedUser, updatedStaff] = await prisma.$transaction([
    prisma.user.update({
      where: { id: staff.userId },
      data: {
        ...(data.fullName ? { fullName: data.fullName.trim() } : {}),
        ...(data.email ? { email: data.email.trim().toLowerCase() } : {}),
        // Un correo nuevo no está verificado: el próximo ingreso exige crear la contraseña con un código
        // enviado a esa dirección (mismo flujo que el alta), así nadie hereda pedidos ligados a un correo ajeno.
        ...(emailChanged ? { mustSetPassword: true } : {}),
      },
    }),
    prisma.vendorStaff.update({
      where: { id: staff.id },
      data: {
        ...(data.allowedSections || data.staffType !== undefined ? { allowedSections: nextSections } : {}),
        ...(data.isActive != null ? { isActive: data.isActive } : {}),
        ...(data.phone !== undefined ? { phone: data.phone?.trim() || null } : {}),
        ...(data.staffType !== undefined ? { staffType: data.staffType } : {}),
        ...(data.receivesOrderNotifications !== undefined ? { receivesOrderNotifications: data.receivesOrderNotifications } : {}),
        // El agente de ventas siempre ve solo lo suyo; quien deja de serlo, vuelve a ver lo de sus secciones.
        // El agente de ventas siempre ve solo lo suyo; en los demás vale lo que elija la tienda. Quien deja de ser agente vuelve a lo que diga la tienda.
        ...(data.staffType === "SALES_AGENT" || data.staffType === undefined && staff.staffType === "SALES_AGENT"
          ? { ordersOnlyOwn: true }
          : data.ordersOnlyOwn !== undefined
            ? { ordersOnlyOwn: data.ordersOnlyOwn }
            : data.staffType !== undefined
              ? { ordersOnlyOwn: false }
              : {}),
        ...(data.whatsappTables !== undefined ? { whatsappTables: data.whatsappTables } : {}),
        ...(data.pointId !== undefined ? { pointId: data.pointId } : {}),
        ...(data.canCreateOrders !== undefined ? { canCreateOrders: data.canCreateOrders } : {}),
        ...(data.commissionPercent !== undefined ? { commissionPercent: data.commissionPercent } : {}),
        // Quien gana comisión nunca crea pedidos directo: sigue proponiéndolos.
        ...(earnsCommission ? { directOrders: false } : data.directOrders !== undefined ? { directOrders: data.directOrders } : {}),
        sectionPermissions: pruneSectionPermissions(nextSections, nextPermissions),
      },
    }),
  ]);

  // Bloque 183: si se lo desactiva, se le corta el acceso YA — no alcanza
  // con que el próximo login falle (authenticate() valida la Session
  // contra la DB en cada request, mismo criterio que isSuspended en User).
  if (data.isActive === false || emailChanged) {
    await prisma.session.updateMany({ where: { userId: staff.userId, revokedAt: null }, data: { revokedAt: new Date() } });
  }
  if (emailChanged) await prisma.trustedDevice.deleteMany({ where: { userId: staff.userId } });

  logActivity({
    actorId: req.user.id,
    actorRole: "VENDOR",
    vendorId: vendor.id,
    action: "vendor_staff_updated",
    description: `Actualizó al usuario "${updatedUser.fullName}" (${updatedUser.email})`,
    meta: { staffUserId: staff.userId, changes: data },
  });

  res.json({ staff: publicStaff({ ...updatedStaff, user: updatedUser }) });
}

export async function uploadMyStaffPhoto(req, res) {
  const vendor = await resolveMyVendor(req.user.id);
  const staff = await findMyStaffOr404(vendor.id, req.params.id);
  if (!req.file) throw new AppError("No se recibió ninguna foto.", 400);

  const updated = await prisma.vendorStaff.update({
    where: { id: staff.id },
    data: { photoUrl: `/uploads/vendor-staff/${req.file.filename}` },
    include: { user: { select: { email: true, fullName: true, isSuspended: true, lastLoginAt: true } } },
  });
  void deleteUploadedImages([staff.photoUrl]);
  res.json({ staff: publicStaff(updated) });
}

// Bloque 183 (pedido explícito — "su contraseña también se podrá
// restablecer"): en vez de que el dueño escriba una contraseña nueva por
// la persona (como sí hace resetVendorPassword en admin.controller.js
// para el DUEÑO de una tienda), acá se reusa el mismo mecanismo del alta
// — mustSetPassword en true — así el usuario siempre termina eligiendo su
// propia contraseña de nuevo por el flujo seguro de código al correo,
// nunca una que el vendedor conozca. Corta también toda sesión activa de
// esa cuenta (por si el problema era justamente que alguien más la estaba
// usando).
export async function resetMyStaffPassword(req, res) {
  const vendor = await resolveMyVendor(req.user.id);
  const staff = await findMyStaffOr404(vendor.id, req.params.id);

  const unusablePasswordHash = await bcrypt.hash(randomBytes(32).toString("hex"), 10);
  await prisma.user.update({
    where: { id: staff.userId },
    data: { passwordHash: unusablePasswordHash, mustSetPassword: true },
  });
  await prisma.session.updateMany({ where: { userId: staff.userId, revokedAt: null }, data: { revokedAt: new Date() } });

  logActivity({
    actorId: req.user.id,
    actorRole: "VENDOR",
    vendorId: vendor.id,
    action: "vendor_staff_password_reset",
    description: `Restableció la contraseña de "${staff.user.fullName}" (${staff.user.email}). Deberá crear una nueva al entrar.`,
    meta: { staffUserId: staff.userId },
  });

  res.json({ ok: true });
}

// Bloque 183 (pedido explícito — "poder ver qué es lo que está haciendo en
// la cuenta, dónde se movió dentro de la cuenta"): historial real de
// ActivityLog para ESTE usuario puntual — actorId siempre fue el id real
// del usuario logueado (nunca el del dueño), así que esto ya viene
// funcionando desde el momento en que el propio usuario empieza a actuar.
export async function getMyStaffActivity(req, res) {
  const vendor = await resolveMyVendor(req.user.id);
  const staff = await findMyStaffOr404(vendor.id, req.params.id);

  const activity = await prisma.activityLog.findMany({
    where: { actorId: staff.userId, vendorId: vendor.id },
    orderBy: { createdAt: "desc" },
    take: 200,
  });
  res.json({ activity });
}

// Bloque 183 (pedido explícito — "a qué hora accedió a la cuenta, a qué
// hora se cerró la sesión y volvió a iniciar sesión"): Session ya guarda
// exactamente esto (createdAt = inicio, lastUsedAt = última actividad,
// revokedAt = cierre) — nunca hizo falta una tabla nueva.
export async function getMyStaffSessions(req, res) {
  const vendor = await resolveMyVendor(req.user.id);
  const staff = await findMyStaffOr404(vendor.id, req.params.id);

  const sessions = await prisma.session.findMany({
    where: { userId: staff.userId },
    orderBy: { createdAt: "desc" },
    take: 50,
    select: { id: true, userAgent: true, createdAt: true, lastUsedAt: true, expiresAt: true, revokedAt: true },
  });
  res.json({ sessions });
}

// --- Perfil propio del usuario de sistema (Bloque 183 — "esa foto saldrá
// en el perfil del usuario... podrá ver su foto con su nombre, su correo,
// el nombre del negocio... y la sección a la que tiene acceso") ----------

export async function getMyStaffProfile(req, res) {
  const staff = await prisma.vendorStaff.findUnique({
    where: { userId: req.user.id },
    include: { vendor: { select: { companyName: true, logoUrl: true, isRestaurant: true } }, user: { select: { email: true, fullName: true } } },
  });
  if (!staff) throw new AppError("No se encontró tu perfil de usuario.", 404);

  // Bloque 202 (pedido explícito — "no será una sección visible en el panel
  // del... dueño, será una sección que se habilita sola cuando un usuario
  // de venta tiene productos asignados"): VendorLayout.jsx usa esto para
  // mostrar/ocultar "Productos Asignados" en el NAV de un usuario de
  // sistema. "Tiene productos asignados" = existe al menos una fila propia
  // en VendorStaffAllocation — nunca se saca sola si vende todo hasta
  // llegar a remainingQty 0, la fila sigue existiendo (si no, perdería el
  // acceso a su propio historial de ventas/cuadre de caja apenas se
  // quedara sin stock).
  const allocationsCount = await prisma.vendorStaffAllocation.count({ where: { vendorStaffId: staff.id } });

  res.json({
    // Fase 1 de agentes: falso mientras la persona no se haya tomado la foto y confirmado sus datos (el panel le queda cerrado).
    profileConfirmed: !!staff.profileConfirmedAt,
    // Términos de uso del equipo: falso mientras no haya aceptado la versión vigente (el panel le queda cerrado).
    termsAccepted: staff.termsVersion === STAFF_TERMS_VERSION,
    termsVersion: STAFF_TERMS_VERSION,
    // Su firma digital (la que va en las facturas que él emite): solo la ve él.
    signature: signatureDataUrl(staff.signature),
    signatureUpdatedAt: staff.signatureUpdatedAt,
    agentCode: staff.agentCode,
    commissionPercent: staff.commissionPercent != null ? Number(staff.commissionPercent) : null,
    canCreateOrders: staff.canCreateOrders,
    directOrders: staff.directOrders && !(Number(staff.commissionPercent) > 0),
    fullName: staff.user.fullName,
    email: staff.user.email,
    photoUrl: staff.photoUrl,
    allowedSections: staff.allowedSections,
    // Bloque 185: el propio panel (VendorLayout.jsx) necesita esto para
    // decidir qué botones de escritura mostrar/ocultar dentro de las
    // secciones a las que sí tiene acceso — no solo cuáles ve.
    sectionPermissions: staff.sectionPermissions,
    staffType: staff.staffType,
    hasAssignedProducts: allocationsCount > 0,
    // Bloque 205: gate de NewOrderPopup/StaleOrderAlert para este usuario
    // puntual — ver VendorLayout.jsx.
    receivesOrderNotifications: staff.receivesOrderNotifications,
    ordersOnlyOwn: staff.ordersOnlyOwn,
    vendorName: staff.vendor.companyName,
    isRestaurant: staff.vendor.isRestaurant,
    phone: staff.phone,
    vendorLogoUrl: staff.vendor.logoUrl,
  });
}

// Reenviar la invitación mientras el usuario no haya terminado de entrar (correo perdido, número nuevo...). Máximo una por minuto.
export async function resendMyStaffInvite(req, res) {
  const vendor = await resolveMyVendor(req.user.id);
  const staff = await findMyStaffOr404(vendor.id, req.params.id);
  if (!staff.isActive) throw new AppError("Ese usuario está desactivado.", 409);
  if (staff.profileConfirmedAt && !staff.user.mustSetPassword) throw new AppError("Ese usuario ya entró y confirmó sus datos.", 409);
  if (staff.inviteSentAt && Date.now() - staff.inviteSentAt.getTime() < 60 * 1000) throw new AppError("Ya se envió la invitación hace un momento. Espera un minuto.", 429);
  await sendInvite({ user: staff.user, staff, vendor });
  await prisma.vendorStaff.update({ where: { id: staff.id }, data: { inviteSentAt: new Date() } });
  logActivity({ actorId: req.user.id, actorRole: "VENDOR", vendorId: vendor.id, action: "vendor_staff_invite_resent", description: `Reenvió la invitación a "${staff.user.fullName}" (${staff.user.email})`, meta: { staffUserId: staff.userId } });
  res.json({ ok: true });
}

// --- Primer ingreso del usuario: foto y confirmación de sus datos ------------------------------------------------------

async function myStaffRow(req) {
  const staff = await prisma.vendorStaff.findUnique({
    where: { userId: req.user.id },
    include: { user: { select: { id: true, email: true, fullName: true } }, vendor: { select: { id: true, companyName: true, logoUrl: true } } },
  });
  if (!staff || !staff.isActive) throw new AppError("No se encontró tu perfil de usuario.", 404);
  return staff;
}

const REVIEW_FIELDS = { fullName: "Nombre", email: "Correo", phone: "Teléfono" };

function presentReview(r) {
  return { id: r.id, reason: r.reason, changes: r.changes, status: r.status, resolutionNote: r.resolutionNote, createdAt: r.createdAt, resolvedAt: r.resolvedAt };
}

// Lo que ve la persona al entrar: sus datos, su foto y cómo va su revisión (si la pidió).
export async function getMyOnboarding(req, res) {
  const staff = await myStaffRow(req);
  const last = await prisma.vendorStaffReview.findFirst({ where: { vendorStaffId: staff.id }, orderBy: { createdAt: "desc" } });
  res.json({
    confirmed: !!staff.profileConfirmedAt,
    termsAccepted: staff.termsVersion === STAFF_TERMS_VERSION,
    termsVersion: STAFF_TERMS_VERSION,
    vendorName: staff.vendor.companyName,
    vendorLogoUrl: staff.vendor.logoUrl,
    photoUrl: staff.photoUrl,
    fullName: staff.user.fullName,
    email: staff.user.email,
    phone: staff.phone,
    review: last ? presentReview(last) : null,
  });
}

export async function uploadMyOwnPhoto(req, res) {
  const staff = await myStaffRow(req);
  if (staff.profileConfirmedAt) {
    if (req.file) void deleteUploadedImages([`/uploads/vendor-staff/${req.file.filename}`]);
    throw new AppError("Tus datos ya están confirmados. Si quieres cambiar tu foto, pídeselo a la tienda.", 409);
  }
  if (!req.file) throw new AppError("No se recibió ninguna foto.", 400);
  const photoUrl = `/uploads/vendor-staff/${req.file.filename}`;
  await prisma.vendorStaff.update({ where: { id: staff.id }, data: { photoUrl } });
  void deleteUploadedImages([staff.photoUrl]);
  logActivity({ actorId: req.user.id, actorRole: "VENDOR_STAFF", vendorId: staff.vendorId, action: "vendor_staff_photo_taken", description: `${staff.user.fullName} se tomó su foto de perfil`, meta: { staffUserId: staff.userId } });
  res.json({ photoUrl });
}

// "Todo está bien": con foto y sin una revisión pendiente, la persona queda confirmada y el panel se abre.
// Acepta la versión vigente de los términos de uso del equipo. Queda la fecha y la versión.
export async function acceptMyTerms(req, res) {
  const staff = await myStaffRow(req);
  if (req.body?.accept !== true) throw new AppError("Para seguir tienes que aceptar los términos de uso.", 400);
  await prisma.vendorStaff.update({ where: { id: staff.id }, data: { termsAcceptedAt: new Date(), termsVersion: STAFF_TERMS_VERSION } });
  logActivity({ actorId: req.user.id, actorRole: "VENDOR_STAFF", vendorId: staff.vendorId, action: "staff_terms_accepted", description: `${staff.user.fullName} aceptó los términos de uso (versión ${STAFF_TERMS_VERSION})`, meta: { version: STAFF_TERMS_VERSION } });
  res.json({ termsAccepted: true });
}

export async function confirmMyProfile(req, res) {
  const staff = await myStaffRow(req);
  if (staff.profileConfirmedAt) return res.json({ confirmed: true });
  if (req.body?.acceptTerms !== true) throw new AppError("Para empezar tienes que aceptar los términos de uso.", 400);
  if (!staff.photoUrl) throw new AppError("Tómate una foto antes de confirmar tus datos.", 400);
  const pending = await prisma.vendorStaffReview.count({ where: { vendorStaffId: staff.id, status: "PENDING" } });
  if (pending) throw new AppError("Tu solicitud de revisión sigue pendiente: espera la respuesta de la tienda.", 409);
  await prisma.vendorStaff.update({ where: { id: staff.id }, data: { profileConfirmedAt: new Date(), termsAcceptedAt: new Date(), termsVersion: STAFF_TERMS_VERSION } });
  logActivity({ actorId: req.user.id, actorRole: "VENDOR_STAFF", vendorId: staff.vendorId, action: "vendor_staff_confirmed", description: `${staff.user.fullName} confirmó sus datos y ya puede trabajar`, meta: { staffUserId: staff.userId } });
  await prisma.vendorNotification
    .create({ data: { vendorId: staff.vendorId, type: "STAFF_JOINED", title: "Tu usuario ya puede trabajar", body: `${staff.user.fullName} confirmó sus datos y ya puede entrar al panel.` } })
    .catch(() => {});
  res.json({ confirmed: true });
}

const reviewSchema = z.object({
  reason: z.string().trim().min(5, "Cuenta qué está mal (mínimo 5 caracteres).").max(500),
  changes: z
    .array(z.object({ field: z.enum(["fullName", "email", "phone"]), proposed: z.string().trim().min(1, "Escribe el dato correcto.").max(120) }))
    .max(3)
    .default([]),
});

// "Hay algo mal": el motivo es obligatorio; si sabe cuál es el dato correcto, lo dice. La tienda lo corrige o lo rechaza.
export async function requestMyReview(req, res) {
  const staff = await myStaffRow(req);
  if (staff.profileConfirmedAt) throw new AppError("Tus datos ya están confirmados. Pídele el cambio a la tienda.", 409);
  const data = reviewSchema.parse(req.body);
  const pending = await prisma.vendorStaffReview.count({ where: { vendorStaffId: staff.id, status: "PENDING" } });
  if (pending) throw new AppError("Ya enviaste una solicitud. Espera la respuesta de la tienda.", 409);
  const current = { fullName: staff.user.fullName, email: staff.user.email, phone: staff.phone ?? "" };
  const changes = data.changes
    .filter((c) => c.proposed.trim().toLowerCase() !== String(current[c.field]).trim().toLowerCase())
    .map((c) => ({ field: c.field, label: REVIEW_FIELDS[c.field], current: current[c.field], proposed: c.proposed }));
  const review = await prisma.vendorStaffReview.create({ data: { vendorStaffId: staff.id, vendorId: staff.vendorId, reason: data.reason, changes } });
  const what = changes.length ? changes.map((c) => `${c.label}: ${c.current || "sin dato"} → ${c.proposed}`).join("; ") : "sin dato nuevo";
  logActivity({ actorId: req.user.id, actorRole: "VENDOR_STAFF", vendorId: staff.vendorId, action: "vendor_staff_review_requested", description: `${staff.user.fullName} pidió revisar sus datos: ${data.reason} (${what})`, meta: { staffUserId: staff.userId, reviewId: review.id } });
  await prisma.vendorNotification
    .create({ data: { vendorId: staff.vendorId, type: "STAFF_REVIEW_REQUEST", title: "Un usuario pide revisar sus datos", body: `${staff.user.fullName}: ${data.reason}`.slice(0, 500) } })
    .catch(() => {});
  res.status(201).json({ review: presentReview(review) });
}

// --- La tienda responde a las solicitudes de revisión --------------------------------------------------------------------

export async function listMyStaffReviews(req, res) {
  const vendor = await resolveMyVendor(req.user.id);
  const rows = await prisma.vendorStaffReview.findMany({
    where: { vendorId: vendor.id },
    orderBy: [{ createdAt: "desc" }],
    take: 100,
    include: { vendorStaff: { select: { id: true, phone: true, user: { select: { fullName: true, email: true } } } } },
  });
  res.json({
    reviews: rows.map((r) => ({ ...presentReview(r), staffId: r.vendorStaff.id, staffName: r.vendorStaff.user.fullName, staffEmail: r.vendorStaff.user.email, staffPhone: r.vendorStaff.phone })),
    pending: rows.filter((r) => r.status === "PENDING").length,
  });
}

const resolveSchema = z.object({
  action: z.enum(["apply", "reject"]),
  note: z.string().trim().max(300).optional(),
  // Valores finales (la tienda puede ajustar lo que pidió la persona antes de aplicarlo).
  values: z.object({ fullName: z.string().trim().min(2).max(120).optional(), email: emailField().optional(), phone: z.string().trim().max(30).optional() }).optional(),
});

export async function resolveMyStaffReview(req, res) {
  const vendor = await resolveMyVendor(req.user.id);
  const review = await prisma.vendorStaffReview.findUnique({ where: { id: req.params.reviewId }, include: { vendorStaff: { include: { user: true } } } });
  if (!review || review.vendorId !== vendor.id) throw new AppError("Solicitud no encontrada.", 404);
  if (review.status !== "PENDING") throw new AppError("Esa solicitud ya fue respondida.", 409);
  const data = resolveSchema.parse(req.body);
  const staff = review.vendorStaff;
  const user = staff.user;
  let nextUser = user;
  let emailChanged = false;

  if (data.action === "apply") {
    const proposed = Object.fromEntries((review.changes ?? []).map((c) => [c.field, c.proposed]));
    const values = { ...proposed, ...(data.values ?? {}) };
    const email = values.email?.trim().toLowerCase();
    const phone = values.phone?.trim();
    const fullName = values.fullName?.trim();
    if (email && email !== user.email.toLowerCase()) {
      if (await emailTakenInRealm(email, "business", user.id)) throw new AppError("Ese correo ya está en uso por otra cuenta.", 409);
      await assertNotBlacklisted({ email }, { userId: user.id });
      emailChanged = true;
    }
    const phoneChanged = Boolean(phone) && phone !== (staff.phone ?? "");
    if (phoneChanged) {
      await assertNotBlacklisted({ phone }, { userId: user.id });
      await assertPhoneFree(phone, { userId: user.id }, "Ese teléfono ya lo usa otra cuenta.");
      await assertStaffPhoneFree(phone, { staffId: staff.id });
    }
    const ops = [];
    const userOp = fullName || emailChanged;
    if (userOp) ops.push(prisma.user.update({ where: { id: user.id }, data: { ...(fullName ? { fullName } : {}), ...(emailChanged ? { email, mustSetPassword: true } : {}) } }));
    // Un teléfono nuevo no está confirmado: sus avisos por WhatsApp quedan apagados hasta que lo verifique.
    if (phoneChanged) ops.push(prisma.vendorStaff.update({ where: { id: staff.id }, data: { phone, whatsappVerifiedPhone: null, whatsappVerifiedAt: null } }));
    if (ops.length) {
      const results = await prisma.$transaction(ops);
      if (userOp) nextUser = results[0];
    }
    if (emailChanged) {
      await prisma.session.updateMany({ where: { userId: user.id, revokedAt: null }, data: { revokedAt: new Date() } });
      await prisma.trustedDevice.deleteMany({ where: { userId: user.id } });
    }
  }

  await prisma.vendorStaffReview.update({
    where: { id: review.id },
    data: { status: data.action === "apply" ? "APPLIED" : "REJECTED", resolutionNote: data.note || null, resolvedById: req.user.id, resolvedAt: new Date() },
  });
  logActivity({
    actorId: req.user.id,
    actorRole: "VENDOR",
    vendorId: vendor.id,
    action: "vendor_staff_review_resolved",
    description: `${data.action === "apply" ? "Corrigió" : "Rechazó la revisión de"} los datos de "${nextUser.fullName}"${data.note ? `: ${data.note}` : ""}`,
    meta: { staffUserId: user.id, reviewId: review.id, action: data.action },
  });
  void sendVendorStaffReviewResolvedEmail(nextUser, vendor.companyName, { applied: data.action === "apply", note: data.note }).catch(() => {});
  res.json({ ok: true });
}

// --- Supervisión (fase 4) ------------------------------------------------------------------------------------------------

// Todo lo que hizo el equipo, de todos los usuarios juntos, del más reciente al más viejo. Filtra por usuario y por tipo de
// acción; se pide por páginas con `before` (fecha del último que ya se tiene).
const feedQuerySchema = z.object({
  staffId: z.string().max(40).optional(),
  group: z.enum(["all", "orders", "products", "invoices", "money", "access"]).default("all"),
  before: z.string().datetime().optional(),
});
const FEED_GROUPS = {
  orders: ["order_", "table_order_", "agent_order_", "manual_order_", "pos_sale_"],
  products: ["product_"],
  invoices: ["invoice_"],
  money: ["staff_payout_", "staff_wallet_", "wallet_", "staff_manual_sale_", "staff_allocation_", "staff_cash_close_"],
  access: ["staff_login", "vendor_staff_"],
};

export async function getTeamActivity(req, res) {
  const vendor = await resolveMyVendor(req.user.id);
  const q = feedQuerySchema.parse(req.query);
  const prefixes = FEED_GROUPS[q.group];
  const staffUserIds = (await prisma.vendorStaff.findMany({ where: { vendorId: vendor.id, ...(q.staffId ? { id: q.staffId } : {}) }, select: { userId: true } })).map((s) => s.userId);
  const rows = await prisma.activityLog.findMany({
    where: {
      vendorId: vendor.id,
      actorId: { in: staffUserIds },
      ...(q.before ? { createdAt: { lt: new Date(q.before) } } : {}),
      ...(prefixes ? { OR: prefixes.map((p) => ({ action: { startsWith: p } })) } : {}),
    },
    orderBy: { createdAt: "desc" },
    take: 41,
    include: { actor: { select: { fullName: true } } },
  });
  const page = rows.slice(0, 40);
  res.json({
    events: page.map((r) => ({ id: r.id, at: r.createdAt, action: r.action, description: r.description, staffName: r.actor?.fullName ?? "Usuario" })),
    hasMore: rows.length > 40,
  });
}

export async function getSupervisionSettings(req, res) {
  const vendor = await resolveMyVendor(req.user.id);
  res.json({ alerts: !!(await prisma.vendor.findUnique({ where: { id: vendor.id }, select: { superviseStaffAlerts: true } }))?.superviseStaffAlerts });
}

export async function setSupervisionSettings(req, res) {
  const vendor = await resolveMyVendor(req.user.id);
  const { alerts } = z.object({ alerts: z.boolean() }).parse(req.body);
  await prisma.vendor.update({ where: { id: vendor.id }, data: { superviseStaffAlerts: alerts } });
  logActivity({ actorId: req.user.id, actorRole: "VENDOR", vendorId: vendor.id, action: "vendor_staff_supervision_changed", description: alerts ? "Activó los avisos de lo que hace su equipo" : "Apagó los avisos de lo que hace su equipo (todo se sigue registrando)" });
  res.json({ alerts });
}

// --- Firma digital propia del usuario (fase 5) ----------------------------------------------------------------------------

// La registra una vez, dibujada en el teléfono; las facturas que emita llevan esa firma con su nombre y cargo. Cambiarla o
// borrarla queda registrado. Solo se puede mientras ya confirmó sus datos.
export async function saveMyOwnSignature(req, res) {
  const staff = await myStaffRow(req);
  const { data } = z.object({ data: z.string().max(500_000) }).parse(req.body);
  const signature = await signatureFromDataUrl(data);
  await prisma.vendorStaff.update({ where: { id: staff.id }, data: { signature, signatureUpdatedAt: new Date() } });
  logActivity({ actorId: req.user.id, actorRole: "VENDOR_STAFF", vendorId: staff.vendorId, action: "vendor_staff_signature_saved", description: `${staff.user.fullName} registró su firma digital`, meta: { staffUserId: staff.userId } });
  res.json({ signature: signatureDataUrl(signature) });
}

export async function deleteMyOwnSignature(req, res) {
  const staff = await myStaffRow(req);
  await prisma.vendorStaff.update({ where: { id: staff.id }, data: { signature: null, signatureUpdatedAt: null } });
  logActivity({ actorId: req.user.id, actorRole: "VENDOR_STAFF", vendorId: staff.vendorId, action: "vendor_staff_signature_removed", description: `${staff.user.fullName} borró su firma digital`, meta: { staffUserId: staff.userId } });
  res.json({ signature: null });
}
