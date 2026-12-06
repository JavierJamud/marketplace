# Nuevo registro y suscripciones de Baznova

> Documento de trabajo para implementar el **fin del plan gratis** y el **registro con pago antes de entrar al panel**.
> Escrito el 3 de diciembre de 2026. **Todavía no se implementó nada**: es la investigación y la propuesta, para trabajarla juntos
> el viernes o el sábado en la noche.

---

## 1. Qué se quiere lograr

1. **No habrá más plan gratis ni prueba de 30 días.** Todo plan se paga.
2. Las tiendas que hoy están en el Básico gratis o en prueba **deben pagar un plan**. Se les avisa y se les pide disculpas. Si no pagan ni
   eligen un plan, **su tienda queda suspendida** hasta que active uno.
3. Hay **precios nuevos** y se **ajustan los beneficios** de cada plan (se deciden aparte).
4. Por el alto volumen de tiendas registradas, hay que **asegurarse de que las que quedan usen de verdad el servicio**. Los términos de uso
   ya dicen que la plataforma puede hacer cambios cuando quiera.
5. **No debe existir una tienda sin una suscripción activa**, y esa suscripción la **verifica una persona del equipo**.
6. Mejorar la sección **Suscripciones del panel de admin**.

### El flujo que el dueño quiere (decisión del 3 de dic.)

1. **Registro sencillo.** Antes de pagar, el vendedor solo llena lo mínimo para crear su cuenta de vendedor.
2. **Ve los planes.** Apenas se registra, ve qué planes hay y qué ofrece cada uno.
3. **Elige su plan y paga.** Esto es **antes de entrar a su panel**. Hasta que el equipo revise el pago, **no se le muestra nada en su
   dashboard de vendedor**.
4. **Un representante del equipo revisa el pago y lo aprueba.**
5. Al aprobarse, el sistema **activa la tienda solo** y **avisa al vendedor** por **correo** y por **WhatsApp** (si lo tiene activado;
   conviene pedirle que lo active desde el registro).
6. El vendedor entra a su panel con **todos los accesos de su plan**.
7. **La activación (y el periodo pagado) empieza el día en que el equipo aprobó el pago**, no el día en que el vendedor pagó.

---

## 2. Cómo funciona hoy (lo que se leyó del código)

### Planes (`PlanConfig`, administrados desde el admin)
- Cada plan tiene: nombre, precio mensual en CUP y en USD, descuentos por pagar varios meses, límites (productos, usuarios, puntos de venta,
  mesas...) e interruptores de funciones (caja, chatbot IA, correos a clientes, etc.).
- Banderas que importan para este cambio:
  - `isFree` — plan gratis (hoy solo el Básico). Si se apaga, el plan "pasa a cobrarse" y se avisa a sus tiendas.
  - `isDefault` — plan en el que **nace toda tienda** al registrarse (hoy Básico).
  - `isTrialPlan` — plan de la **prueba gratis** (hoy Premium).
  - `grantsBadge` — da la insignia de tienda verificada (exige verificación de documentos).
  - `contactOnly` — sin precio publicado; se contrata por WhatsApp (Empresarial).
- Datos de los planes en el código de prueba (los de producción pueden ser distintos): Básico gratis (precio de lista 700 CUP / 1,99 USD
  tachado, 10 productos, sin caja ni usuarios), Estándar 1.200 CUP / 3,99 USD, Premium 2.500 CUP / 4,99 USD, Empresarial por WhatsApp.
- Cada cambio de plan queda en `VendorPlanChange` (de ahí salen las estadísticas de altas y bajas).

### Registro de una tienda (`createVendor`, `controllers/vendors.controller.js`)
- La cuenta de vendedor ya existe y está autenticada. La tienda se crea siempre en el **plan por defecto** (`getDefaultPlanKey()`), con
  `verification: { create: {} }` vacío, y se anota el cambio de plan `registration`.
- Se piden bastantes datos de golpe (nombre, responsable, documento del responsable, dirección, ubicaciones, tipo de negocio, moneda,
  restaurante o no, horario...). Es lo que queremos **simplificar**.
- La tienda queda **activa y visible desde el primer momento** (se ve en el sitio en cuanto tiene un producto a la vista).

### Prueba gratis de 30 días (`services/trialEligibility.service.js`, `jobs/trialExpiry.job.js`)
- La oferta se acepta desde el panel (`trialStartedAt`). La prueba **se activa sola** al completar un checklist de 13 requisitos (datos,
  logo, documento de identidad, selfie...). **No pasa por revisión de una persona.**
- Dura `SiteSettings.trialDays` (30). Avisos a 7, 3 y 1 día antes. Al vencer, la tienda **vuelve al plan por defecto gratis**
  (`PLAN_ENDED`) y nunca se le vuelve a ofrecer.
- Puede ser con tarjeta (se registra la tarjeta con 0 USD y al terminar Stripe cobra solo) o por transferencia CUP.

### Verificación con documentos y pago (planes con insignia)
- Estados de la verificación: `NOT_STARTED → PENDING_DOCS → IN_REVIEW → PENDING_PAYMENT → VERIFIED` (también `PAYMENT_FAILED`,
  `SUSPENDED`, `REJECTED`, `PLAN_ENDED`).
- Un admin revisa los documentos. Después la tienda paga: **tarjeta (Stripe, se confirma sola)** o **transferencia CUP con comprobante
  (la confirma un admin a mano)**. El admin también puede registrar un pago manual.
- Plan con insignia ⇔ `VERIFIED`. Si faltan requisitos al activar, el plan queda pendiente (`pendingActivation`) y se aplica solo al
  completarlos.
- Pagos en `SubscriptionPayment` (periodo real que cubre cada pago, `periodStart`/`periodEnd`).

### Cobro de planes sin insignia (`services/planBilling.service.js`, `jobs/planBilling.job.js`)
Ya existe y es **la pieza más reutilizable**:
- Si el admin apaga "gratis" en un plan, cada tienda de ese plan recibe el aviso de inicio con **su fecha de cobro**, que cuenta
  mensualmente **desde el día en que se registró la tienda**.
- Avisos: 7 días antes, el día del cobro y 3 días después.
- Desde el día del cobro sin pagar, la tienda **sigue visible pero no recibe pedidos nuevos** (`assertVendorAcceptsOrders`).
- A los `SiteSettings.unpaidSuspendDays` (30) sin pagar, la tienda se **suspende** (`billingSuspendedAt`): nadie la ve y su enlace queda
  cerrado, **pero el dueño entra a su panel a pagar**. Al pagar vuelve sola.
- Corre cada hora.

### Panel de admin: Suscripciones (`pages/admin/AdminSubscriptions.jsx`, 705 líneas)
- Pestañas/filtros: Todas, Pagando, Prueba gratis, Pago pendiente, Con problemas.
- Métricas: pagando, prueba, pago pendiente, problemas de cobro, ingreso mensual en CUP y en USD.
- Acciones: activar un plan a mano (con motivo), revocar, bajar a Regular, confirmar renovaciones, configurar la prueba gratis (plan y días).
- Rutas del servidor: `GET /admin/subscriptions`, `.../vendors/:id/grant-business`, `revoke-business`, `downgrade`,
  `subscription-payments/pending` y `.../confirm`, `verifications/:id/confirm-payment`, `manual-payment`.

### Lugares que hablan de "gratis" o "prueba" (habrá que cambiarlos)
Aproximadamente **45 archivos del panel** y **40 del servidor**. Los principales:
- Frontend: página de planes (`Plans.jsx`, `PlansCatalog.jsx`, `PlanComparisonModal.jsx`), inicio (`Home.jsx`), menú de acceso
  (`LoginMenu.jsx`), pie de página (`Footer.jsx`), términos (`Terms.jsx`, que ya genera la frase de planes gratis desde la configuración),
  popups y banners de prueba (`TrialOfferPopup`, `TrialWelcomePopup`, `TrialChecklistBanner`, `TrialStatusBanner`, `RegisterTrialCard`),
  `VendorVerification.jsx` ("Suscripción" del vendedor), `SubscriptionOverview`, `PaymentChooser`, el asistente de negocio, y en el admin
  `AdminSettings`, `AdminSubscriptions`, `AdminVendors`, `AdminVerifications`, `AdminDashboard` y los componentes de `admin/plans/`.
- Servidor: `vendors.controller.js`, `verification.controller.js`, `settings.controller.js`, `adminPlans.controller.js`, `admin.controller.js`,
  `lib/planConfig.js`, `lib/email.js`, `jobs/trialExpiry.job.js`, `jobs/verificationPayment.job.js`, `services/trialEligibility.service.js`,
  `services/planBilling.service.js`, `services/vendorVerification.service.js`, `services/pendingActivation.service.js`,
  `partnerOrders.controller.js` (API de socios), plantillas de correo y de WhatsApp.

### Lo que NO cumple el objetivo hoy
1. Cualquiera crea una tienda y queda **visible y vendiendo sin pagar ni pasar revisión**.
2. El cobro mensual de planes sin insignia cuenta desde el día de registro y suspende **a los 30 días**; no hay una fecha única de corte.
3. La prueba gratis se activa **sin que nadie la revise**.
4. El Básico gratis existe como plan por defecto y como destino al terminar la prueba.

---

## 3. Diseño propuesto

### 3.1 Estados de una tienda nueva

```
Registrada ──► Eligió plan ──► Pago enviado ──► En revisión ──► Activa
                  │                                  │
                  │                                  └─► Pago rechazado (corrige y reenvía)
                  └─► Sin pagar a los 7 días: aviso · 14 días: se elimina sola
```

- **Registrada:** cuenta y tienda creadas con lo mínimo. Ve los planes. **No ve el panel de vendedor** (solo una pantalla de
  "elige tu plan y paga").
- **Eligió plan:** escogió plan y forma de pago (CUP por transferencia o tarjeta).
- **Pago enviado:** subió el comprobante o pagó con tarjeta.
- **En revisión:** un miembro del equipo revisa el pago (y los documentos, según lo que se decida en 3.4).
- **Activa:** el equipo aprobó. El sistema activa la tienda y avisa. **Aquí empieza el periodo pagado.**
- La tienda **no se ve en el sitio, no recibe pedidos, no se puede encontrar por la API de socios** hasta estar `Activa`.

### 3.2 Registro sencillo (solo lo imprescindible)
Antes del pago: nombre del negocio, nombre del responsable, correo, contraseña, WhatsApp, tipo de negocio y, si es restaurante, esa marca.
Todo lo demás (dirección legal, documento de identidad, selfie, ubicaciones, horario, logo, descripción, mesas) se pide **después de la
activación** o en el paso de verificación, no antes del pago. Eso baja el abandono y evita pedir datos a quien no va a pagar.

- Pedir en el registro que **active los avisos por WhatsApp** (el aviso de "tu tienda está activa" le llegará por ahí y por correo).
- Mantener las reglas de unicidad y lista negra que ya existen (correo, teléfono, documento, nombre de tienda).

### 3.3 Pantalla de planes y pago (antes del panel)
- Muestra cada plan con precio (CUP y USD), descuentos por varios meses, límites y funciones, y el **plan recomendado**.
- Forma de pago:
  - **Transferencia CUP:** muestra los datos de la cuenta, sube el comprobante, queda `Pago enviado`.
  - **Tarjeta (Stripe):** al pagar, queda `Pago enviado` con el pago ya confirmado por Stripe; igual espera la aprobación del equipo
    (ver pregunta abierta Nº 4).
- Mientras tanto, una pantalla de **"estamos revisando tu pago"** con estado, tiempo estimado y contacto del equipo. No muestra el
  dashboard ni ninguna herramienta.

### 3.4 Revisión del equipo
- Cola de **pendientes de revisar** en Suscripciones, ordenada por antigüedad, con: tienda, plan, monto, método, comprobante, quién la
  tomó y desde cuándo.
- El revisor puede **Aprobar** o **Rechazar con motivo** (el vendedor ve el motivo y vuelve a enviar).
- **Al aprobar:** se registra el pago (`SubscriptionPayment`) con `periodStart` = momento de la aprobación y `periodEnd` = + meses pagados;
  la tienda pasa a `Activa` con su plan; se anota el cambio de plan; se manda **correo y WhatsApp** al vendedor; el vendedor entra al
  panel con todo lo del plan.
- La aprobación lleva el **código de acción de admin** ya usado para confirmar pagos (`PAYMENT_CONFIRM`) y queda en el historial de actividad.

### 3.5 Paso intermedio recomendado: documentos
Hoy la insignia exige documento de identidad y selfie revisados. Dos opciones, a decidir:
- **A (recomendada):** el equipo aprueba el **pago** para activar la tienda (rápido, como pidió el dueño) y los **documentos** se piden
  dentro de los primeros días ya con la tienda activa; la **insignia** se aplica al aprobar documentos (como ya funciona con
  `pendingActivation`).
- **B:** el equipo revisa pago **y** documentos antes de activar (más seguro, más lento).

### 3.6 Qué hace el sistema solo
- Al aprobar: activar tienda, empezar el periodo, avisar por correo y WhatsApp, quitar la pantalla de espera.
- **Recordatorios** al vendedor que no ha pagado: día 1, 3, 7 y 10. A los 14 días sin pago, la cuenta/tienda se elimina sola (la limpieza
  de tiendas ya existe).
- **Recordatorio al equipo** si un pago lleva más de 24 horas sin revisar.
- Renovaciones: reutilizar el cobro actual (avisos 7 días antes, el día, 3 después; sin pedidos desde el cobro; suspensión). Se decidirá
  si la suspensión sigue siendo a los 30 días o se acorta.

### 3.7 Garantía de que no existan tiendas sin suscripción
- La regla se aplica **en el servidor**, no solo en pantalla: una tienda que no está `Activa` no puede aparecer en listados públicos,
  recibir pedidos (web, mesas, API de socios), recibir avisos ni usar funciones del panel.
- Una sola función central (`assertVendorActive`) que usan todos los caminos, igual que hoy `assertVendorAcceptsOrders`.
- Pruebas automáticas de que una tienda `Registrada` o `En revisión` es invisible y no puede vender.
- Una tienda nueva no puede saltarse el pago cambiando de plan desde el panel ni con la API.

---

## 4. Tiendas que ya existen (gratis o en prueba)

1. **Clasificar por uso real** antes de avisar: último ingreso, productos, pedidos, si está verificada. Sirve para decidir el trato y para
   limpiar las que nunca se usaron. (Pedir permiso para sacar estos números de producción en solo lectura.)
2. **Un solo corte para todas**, con **fecha límite fija** (por ejemplo, 15 días después del aviso), en vez de la fecha por aniversario
   de registro.
3. **Mensajes** por correo, WhatsApp y panel: se pide disculpas, se explica el cambio y se da el enlace para elegir plan y pagar.
   Avisos a 15, 7, 3 y 1 día.
4. **Al llegar la fecha:** la tienda queda **suspendida hasta que active un plan** (suspensión inmediata). El dueño sigue entrando a su
   panel solo para pagar; al aprobarse el pago vuelve sola. Sus datos se conservan (aplica la limpieza de tiendas inactivas ya existente).
5. **Pruebas gratis en curso:** terminan en su fecha, pero ya no se renuevan ni se ofrecen; reciben el mismo mensaje.
6. **Tiendas con suscripción de Stripe en curso:** mantener su cobro; se revisan aparte (pregunta abierta Nº 5).
7. Decisión pendiente: **gesto de disculpa único** para las tiendas activas (descuento de bienvenida o ninguno).

---

## 5. Sección Suscripciones del admin: mejoras

- **Cola de revisión** de pagos nuevos (la pieza principal): filtros por antigüedad, plan, método y estado; asignar a un miembro del equipo.
- **Detalle de cada pago** con comprobante, plan, meses, descuento aplicado, y botones Aprobar / Rechazar con motivo.
- **Panel del corte** para las tiendas existentes: cuántas faltan por pagar, cuenta regresiva por tienda, botón "avisar a las que no han
  pagado" y "ver las que se van a suspender".
- Vista de **ingreso mensual y por plan**, altas y bajas, y pagos por vencer.
- **Historial** de avisos enviados y de acciones del equipo por tienda.
- Alertas: pagos sin revisar más de 24 horas, comprobantes sospechosos (monto distinto, repetido), pagos por tarjeta fallidos.

---

## 6. Qué hay que construir (por partes)

| # | Pieza | Qué incluye |
|---|-------|-------------|
| 1 | Planes y textos | Definir precios y beneficios nuevos; quitar `isFree`/`isTrialPlan`; eliminar la oferta de prueba de todas las pantallas y correos; actualizar términos |
| 2 | Estado de tienda | Nuevo estado (Registrada → En revisión → Activa), invisible para el público y bloqueada para vender; función central en el servidor |
| 3 | Registro sencillo | Reducir datos del registro; pedir WhatsApp; mover el resto a después de la activación |
| 4 | Planes + pago antes del panel | Pantalla de planes, elección de plan, pago (CUP/tarjeta), pantalla de "en revisión" |
| 5 | Revisión del equipo | Cola, aprobar/rechazar, activación automática, avisos por correo y WhatsApp, inicio del periodo desde la aprobación |
| 6 | Corte de tiendas existentes | Clasificación, mensajes, fecha fija, suspensión al vencer, reactivación al pagar |
| 7 | Admin Suscripciones | Mejoras de la sección (sección 5) |
| 8 | Limpieza y pruebas | Eliminar tiendas sin pago a los 14 días; pruebas de punta a punta; verificar que ninguna ruta deja vender a una tienda inactiva |

**Orden sugerido:** 1 → 2 → 4 → 5 → 3 → 7 → 8, y el corte (6) al final, con todo ya probado. Cada parte se prueba en local y se sube solo
con la orden del dueño.

---

## 7. Riesgos y cuidados

- **Quedarse sin entrar:** un vendedor que paga y espera mucho. Hay que definir un tiempo máximo de revisión (por ejemplo, 24 horas) y
  avisos al equipo.
- **Pago aprobado dos veces / periodo mal contado:** el periodo empieza al aprobar y el pago se guarda una sola vez (ya hay llave única
  por factura de Stripe).
- **Suspender por error a quien sí pagó:** antes del corte, comparar la lista de suspendidos con los pagos confirmados.
- **API de socios y mesas por QR:** deben respetar el nuevo estado; son los caminos que se suelen olvidar.
- **Datos que ya están en el sistema** (documentos, productos): una tienda suspendida los conserva y los recupera al pagar.
- **Mensajes masivos por WhatsApp:** respetar los topes y las bajas (BAJA) que ya existen para no bloquear el número.
- **Tiendas de socios:** revisar si el socio cobra o interviene en el pago.

---

## 8. Preguntas abiertas (para decidir en la sesión)

1. **Precios y beneficios nuevos** de cada plan (Básico, Estándar, Premium, Empresarial). ¿Sigue habiendo plan de entrada barato?
2. **Fecha límite** para las tiendas actuales y duración de la suspensión antes de eliminar datos.
3. **Documentos:** ¿se aprueban junto con el pago (opción B) o después de activar (opción A, recomendada)?
4. **Pago con tarjeta:** ¿se activa solo al confirmar Stripe, o también espera al equipo? (El dueño dijo que el equipo aprueba todo pago;
   con tarjeta el pago ya es real y se podría activar sin esperar.)
5. **Suscripciones de Stripe en curso:** ¿se respetan hasta su fecha o se pasan al nuevo sistema?
6. **Tiempo máximo de revisión** que se promete al vendedor y quién revisa (turnos, horario).
7. **Mes de gracia o descuento de disculpa** para tiendas activas: ¿sí o no?
8. ¿Se mantiene el **Empresarial por WhatsApp** (sin pago en línea)? ¿Cómo se aprueba su activación?
9. ¿Qué pasa con una tienda **rechazada** o que paga menos de lo debido?
10. ¿Cuántas tiendas hay hoy por plan y cuántas se usan de verdad? (se puede leer de producción en solo lectura con permiso).

---

## 9. Texto base para las tiendas actuales (borrador, se ajusta)

> **Asunto:** Cambios en tu plan de Baznova
>
> Hola, {nombre}. Queremos pedirte disculpas: a partir del {fecha} los planes de Baznova pasan a ser de pago y dejamos de ofrecer el
> plan gratis y la prueba de 30 días. Como indican nuestros términos de uso, podemos cambiar las condiciones del servicio, y lo hacemos
> para cuidar la calidad de la plataforma y atender mejor a las tiendas que de verdad la usan.
>
> Para que {tienda} siga activa, elige tu plan y paga antes del {fecha}: {enlace}. Si no lo haces, tu tienda quedará suspendida hasta que
> actives un plan. Tus datos se conservan.
>
> Gracias por haber confiado en Baznova.

---

## 10. Estado y próximos pasos

### Hecho en local el 2026-12-05 (sin subir; migración 20270201000000_store_activation)
Se construyeron las partes 1 (en parte), 2, 4 y 5 con estos valores por defecto (el dueño aún no respondió las 5 preguntas; todos se cambian fácil):
- **Interruptor** en Admin > Activaciones: "Exigir el pago para activar tiendas nuevas" (SiteSettings.requirePaymentToActivate, apagado por defecto: subir esto no cambia nada hasta encenderlo). Encendido: la prueba gratis deja de ofrecerse y no se puede aceptar.
- **Estados** (Vendor.activationStatus): ACTIVE, AWAITING_PAYMENT, IN_REVIEW. Una tienda sin activar queda oculta con la misma suspensión del cobro (status SUSPENDED + billingSuspendedAt): no sale en público, no recibe pedidos (web, mesas), el cobro por planes (planBilling) la ignora. El dueño entra a su panel a prepararla y a pagar (decisión 1: sí puede preparar la tienda).
- **Pago**: se reutiliza el pago de renovación (SubscriptionPayment): plan a elegir (cualquiera de pago), 1 a 60 meses con los descuentos del admin, transferencia CUP con comprobante o tarjeta (Stripe; el cobro ya cuenta como comprobante). Todo pago lo aprueba el equipo (decisión 2: la tarjeta también espera aprobación).
- **Vigencia**: empieza al aprobar y dura meses de calendario hasta una fecha fija ("vigente hasta"). Si a la tienda le faltan requisitos de la insignia, el pago queda aprobado y la tienda se activa, pero el plan con insignia queda pendiente y su tiempo cuenta cuando completa los datos (regla anterior de pendingActivation).
- **Revisión**: Admin > Activaciones (cola con "tomar caso", aprobar con código de acción, rechazar con motivo; el vendedor ve el motivo y reenvía sin perder plan ni meses). Avisos a todos los admins (panel, push y WhatsApp) al recibir el pago; recordatorio a las 2 h y otro al pasar las horas prometidas (por defecto 24, configurable).
- **Vendedor**: página /vendedor/activar (pasos Registro, Pago, Revisión, Tienda activa; "aún no está activa" dicho claro), aviso en el panel y pago en /vendedor/pago-manual.

### Falta
- Parte 3 (registro más corto) y mover datos del registro a después del pago; el registro hoy sigue pidiendo todo.
- Quitar "gratis" y "prueba" de los textos públicos (planes, inicio, términos, correos) cuando el dueño decida precios; hoy solo se corta la oferta de la prueba.
- Recibir el pago por tarjeta sin esperar (decisión 2 alternativa), días de gracia tras vencer, reembolsos y plan de entrada de 1 mes (decisiones 3 a 5).
- Agentes de soporte con permiso para aprobar: hoy no existe ese rol en el panel de la plataforma; los avisos y la cola son de los administradores.
- Avisos de vencimiento a 15, 7, 3 y 1 día con la fecha fija y limpieza de cuentas sin pago a los 14 días (parte 8); corte de tiendas existentes (parte 6); mejoras de Suscripciones (parte 7).
- Probar con una tienda real: crear tienda con el interruptor encendido desde el registro, WhatsApp y correo reales.
- **Reglas de trabajo:** todo se prueba en local primero; se sube solo con la orden y el código del dueño.

### Hecho en local el 2026-12-06 (sin subir; migración 20270202000000_expiry_lifecycle_support)
Todo corre solo con el interruptor "sin plan gratis" encendido (Admin > Activaciones), salvo la eliminación por inactividad y el rol de soporte, que valen siempre.
- **Perfil completo antes de salir:** el pago aprobado con datos faltantes deja la tienda oculta (`AWAITING_PROFILE`); la vigencia empieza al completar los datos (`activateWhenProfileComplete`). Los documentos nunca son públicos.
- **Vencimiento sin días de gracia** (`subscriptionExpiry.service.js`, cada hora): avisos a 15, 7, 3 y 1 día con fecha fija; el día que vence se suspende, pierde insignia y funciones, y el panel queda solo para leer y pagar (`planExpiredAt`). Volver = pagar otra vez en /vendedor/activar.
- **Pagos programados:** un pago aprobado antes de vencer empieza cuando termina el periodo actual (se ve en Suscripción).
- **Aviso emergente** a 30 días (una vez al día) y aviso fijo a 15 días en el panel (`RenewalReminder.jsx`).
- **Limpieza** (`storeCleanup.service.js`, diaria): cuenta sin primer pago, avisos a 1, 3, 7, 10 y 13 días y eliminación a los 14 (configurable). Tienda sin actividad 3 meses (entrar al panel o recibir pedidos): avisos a 30, 14, 7, 3 y 1 día y eliminación (`vendorLifecycle.job.js`); mínimo 30 días de aviso desde el primer aviso para las que ya pasaron los 90 días al estrenar la regla.
- **Registro corto:** sin ubicación; dónde vende y dirección se piden al completar la tienda, después del pago.
- **Reembolsos:** política en /reembolsos (editable en Admin > Páginas), cálculo y registro en Admin > Suscripciones > Pagos y reembolsos (`refund.service.js`, código de acción PAYMENT_REFUND). Los datos que da la tienda al pagar quedan en el pago; con tarjeta, el resto está en Stripe.
- **Rol de soporte** (`Role.SUPPORT`, se presenta como admin con `adminLevel: SUPPORT`): el administrador los crea en Admin > Equipo de soporte; lista blanca de secciones en `middleware/supportScope.js`.
- Textos "gratis"/"prueba" de la web pública, términos y asistente dependen del interruptor.
- **Falta:** corte de las tiendas existentes, probar con WhatsApp/correo/Stripe reales, la aprobación con código TOTP desde pantalla, y que el admin ponga precios del plan de entrada.

### Pruebas gratis en curso: 7 días para elegir plan (2026-12-05)
- Con el interruptor encendido, al terminar la prueba gratis la tienda pasa al plan por defecto (sin insignia ni funciones de pago, como siempre) y empieza una ventana de `SiteSettings.trialChoiceDays` días (7 por defecto, ajustable en Admin > Activaciones, de 1 a 30). Sigue vista y puede editar.
- Avisos: al empezar (con la fecha fija), a 3 días y a 1 día, por panel, push, WhatsApp y correo; aviso fijo en cada pantalla del panel (`RenewalReminder.jsx`).
- Al cumplirse sin pago aprobado, se suspende igual que un plan vencido (oculta, solo lectura, `AWAITING_PAYMENT`). Un pago enviado y en revisión la mantiene; un pago aprobado o una suscripción de Stripe cierran la ventana; una tienda suspendida a mano por un administrador no se toca.
- Código: `startPlanChoiceWindow` y `runPlanChoiceWindow` en `subscriptionExpiry.service.js` (la pasada horaria), enganchado en `expireTrials` de `trialExpiry.job.js`. Migración `20270203000000_trial_choice_window`. Con el interruptor apagado no cambia nada.
- Pendiente de decidir: las tiendas que ya están en el plan por defecto (Básico) sin haber pasado por una prueba no tienen esta ventana.

## Fecha única para elegir plan y oferta de Navidad (2026-12-05, local, sin subir)
- **Fecha única** (Admin > Activaciones, `SiteSettings.planChoiceDeadline`, día del negocio, vale hasta el final de ese día en hora de Cuba). Reemplaza a los "7 días por tienda": `trialChoiceDays` queda solo como red de seguridad si no hay fecha.
- Les toca a las tiendas activas en el plan por defecto y a las pruebas gratis en curso. No les toca: plan de pago vigente, tarjeta (Stripe), suspendida a mano, o sin activar (esas ya deben pagar).
- Al guardar la fecha se reparte y se avisa ya; luego avisos a 15, 7, 3 y 1 día, y pop-up diario más aviso fijo en el panel. Mover la fecha vuelve a avisar; quitarla la cancela. Ese día, sin pago aprobado, se suspende (`expireVendor`); con un pago en revisión espera al equipo. Con la fecha ya pasada no se asigna a tiendas nuevas.
- **Oferta de temporada**: `planPromoEnabled/Name/StartsAt/EndsAt` en Activaciones y `PlanConfig.promoDiscountCup/Usd` (% por moneda) en cada plan; aplica desde 12 meses; se cobra el mayor entre el escalón del plan y la oferta (no se suman). Sale en `plan.promo`, en Suscripción de la tienda, en /planes, en el pop-up y en los avisos.
- Migración `20270204000000_global_plan_deadline_and_promo`. Pruebas: a6 51/51 (más a1, a2, a3, a4, a5 en verde).

## Ideas tomadas de El Yerro (2026-12-06, local, sin subir)
- **Tarjeta de soporte** al final del menú del panel (`SupportCard.jsx`): con el modo "sin plan gratis" encendido reemplaza a "Mejora tu plan"; abre el WhatsApp de soporte con el nombre de la tienda ya escrito.
- **Ubicación en el mapa**: `Vendor.latitude/longitude` (migración 20270205000000), tarjeta "Ubicación en el mapa" en Configuración > Facturación y otros (`MapPinCard.jsx`, Leaflet + OpenStreetMap), `GET /vendors/map` y página pública `/mapa` con filtro por tipo y "Cerca de mí". Solo salen tiendas activas, no privadas y con un producto a la vista.
- Pendiente de la lista: interruptor de pausar domicilio, textos "¿Qué es…?" en pantallas vacías, etiqueta de plan en funciones bloqueadas, POS sin conexión con cola de sincronización (proyecto aparte).

### Segunda tanda de ideas (2026-12-06, local, sin subir)
- **Pin del mapa**: se puede poner al crear la tienda (paso de ubicación del registro completo) y se mueve desde Configuración > Cobertura y visibilidad. Mover o quitar un pin ya guardado pide confirmación y todo el flujo advierte que el mapa cambia en tiempo real. El marcador es un pin con una tienda de toldo (dibujo propio; aro dorado si la tienda es verificada).
- **Pausar pedidos con entrega** (`Vendor.deliveryPausedAt/Note`, migración 20270206000000): interruptor en Cobertura y visibilidad, aplica al instante; el servidor rechaza con 409 los pedidos web con entrega (recoger y los pedidos registrados a mano no se frenan) y el checkout muestra el aviso.
- **Ayuda "¿Qué es…?"** (`EmptyHelp`) en pantallas vacías: productos, clientes, reseñas, facturas, ofertas, códigos, mesas y usuarios.
- **Funciones fuera del plan en el menú**: el dueño las ve con candado y el nombre del plan que las incluye (el personal y el soporte siguen sin verlas).
- Pendiente: POS sin conexión con cola de sincronización (proyecto aparte).
