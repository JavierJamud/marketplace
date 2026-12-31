-- Condiciones de cada tienda: plazos de entrega, devoluciones y reembolsos (la garantía ya existía).
-- Todo opcional: una tienda sin configurar sigue funcionando igual y se muestra que no lo indicó.
ALTER TABLE "Vendor" ADD COLUMN "deliveryPrepDays" INTEGER;
ALTER TABLE "Vendor" ADD COLUMN "deliveryMinDays" INTEGER;
ALTER TABLE "Vendor" ADD COLUMN "deliveryMaxDays" INTEGER;
ALTER TABLE "Vendor" ADD COLUMN "returnsAccepted" BOOLEAN;
ALTER TABLE "Vendor" ADD COLUMN "returnDays" INTEGER;
ALTER TABLE "Vendor" ADD COLUMN "returnCondition" TEXT;
ALTER TABLE "Vendor" ADD COLUMN "returnRefundType" TEXT;
ALTER TABLE "Vendor" ADD COLUMN "returnShippingBy" TEXT;
ALTER TABLE "Vendor" ADD COLUMN "returnMethod" TEXT;
ALTER TABLE "Vendor" ADD COLUMN "returnTerms" TEXT;

-- Condiciones que tenía la tienda al hacerse el pedido.
ALTER TABLE "Order" ADD COLUMN "storePolicy" JSONB;

-- Textos legales ya publicados: se cambian solo las frases afectadas. Si el admin las editó, esa frase no coincide y queda como está.
UPDATE "StaticPage" SET "htmlContent" = replace("htmlContent", $txt$pero no vende ni entrega los productos.$txt$, $txt$pero no vende ni entrega los productos. Cada tienda define y cumple sus entregas, devoluciones, reembolsos y garantías (secciones 6.6 y 7).$txt$), "updatedAt" = CURRENT_TIMESTAMP WHERE "slug" = 'terminos';
UPDATE "StaticPage" SET "htmlContent" = replace("htmlContent", $txt$impuestos, entregas, devoluciones y atención postventa.</li>$txt$, $txt$impuestos, entregas, devoluciones, reembolsos, garantías y atención postventa.</li>
  <li>Baznova no fija los plazos de entrega, no recibe productos devueltos, no paga reembolsos de compras hechas a las tiendas y no presta la garantía de sus productos. Las condiciones que mostramos sobre todo eso son las que declaró cada tienda.</li>$txt$), "updatedAt" = CURRENT_TIMESTAMP WHERE "slug" = 'terminos';
UPDATE "StaticPage" SET "htmlContent" = replace("htmlContent", $txt$  <li>Los bloques pagados <strong>no se reembolsan</strong>, salvo que la ley aplicable$txt$, $txt$  <li>Cuándo se devuelve lo que pagaste por un plan, y cuánto, está en la <a href="/reembolsos">Política de reembolso</a>. Fuera de esos casos, los bloques pagados <strong>no se reembolsan</strong>, salvo que la ley aplicable$txt$), "updatedAt" = CURRENT_TIMESTAMP WHERE "slug" = 'terminos';
UPDATE "StaticPage" SET "htmlContent" = replace("htmlContent", $txt$<h2>7. Reglas para compradores</h2>$txt$, $txt$<h3>6.6 Entregas, devoluciones, reembolsos y garantías de tu tienda</h3>
<ul>
  <li>Tú decides y configuras en tu panel los plazos de entrega, si aceptas devoluciones, en qué estado debe venir el producto, cómo reembolsas y qué cubre tu garantía. Tú respondes por esas condiciones ante el comprador.</li>
  <li>Deben ser ciertas, estar al día y respetar la ley que te aplique. Ninguna condición tuya le quita al comprador los derechos que la ley le da, por ejemplo ante un producto defectuoso o distinto del anunciado.</li>
  <li>Con cada pedido guardamos las condiciones que tenías publicadas en ese momento. Si las cambias después, los pedidos ya hechos conservan las anteriores.</li>
  <li>Nos autorizas a mostrarlas en tu tienda, en tus productos, en los pedidos y en el asistente, y a comunicarlas a buscadores como Google junto con los datos de tus productos.</li>
  <li>Si no las configuras, se lo indicamos al comprador. Si son falsas o no las cumples, podemos ocultar tus productos o suspender tu tienda (sección 21). Hacerlo no nos convierte en parte de la venta.</li>
</ul>
<h2>7. Reglas para compradores</h2>$txt$), "updatedAt" = CURRENT_TIMESTAMP WHERE "slug" = 'terminos';
UPDATE "StaticPage" SET "htmlContent" = replace("htmlContent", $txt$  <li>Las devoluciones, cambios, garantías y reembolsos dependen de la tienda y de la ley aplicable. Antes de comprar, revisa la política de la tienda.</li>$txt$, $txt$  <li>Los plazos de entrega, las devoluciones, los cambios, los reembolsos y las garantías los define y los cumple cada tienda, dentro de la ley aplicable. Que una devolución proceda depende de la política de esa tienda, del estado en que esté el producto y de lo que cubra su garantía. Todo eso lo ves en la página de la tienda, en cada producto y antes de confirmar tu pedido, y quedan guardados con él. Si una tienda no los ha indicado, pregúntale antes de comprar.</li>
  <li>Para devolver un producto, pedir un reembolso o usar una garantía, escribe a la tienda. Si no responde o no cumple lo que publicó, avísanos: podemos revisar el caso y tomar medidas con ella, pero no pagamos el reembolso ni reponemos el producto. Nada de esto limita los derechos que te da la ley.</li>$txt$), "updatedAt" = CURRENT_TIMESTAMP WHERE "slug" = 'terminos';
UPDATE "StaticPage" SET "htmlContent" = replace("htmlContent", $txt$11 de octubre de 2026</p>$txt$, $txt$30 de diciembre de 2026</p>$txt$) WHERE "slug" = 'terminos' AND "htmlContent" LIKE '%<h3>6.6 Entregas%';
UPDATE "FaqItem" SET "answer" = replace("answer", $txt$Intervenimos como intermediarios, pero no podemos garantizar un reembolso en nombre de la tienda.$txt$, $txt$Podemos revisar el caso y tomar medidas con la tienda, pero Baznova no vende ni cobra el producto, así que no puede devolverte el dinero en su nombre.$txt$) WHERE "audience" = 'CUSTOMER';
UPDATE "FaqItem" SET "answer" = replace("answer", $txt$pero la decisión es de la tienda según su política. Si el pedido ya salió, tendrás que acordar con ella una devolución o cambio.$txt$, $txt$pero la decisión es de la tienda según su política. Si ya salió, revisa si la tienda acepta devoluciones: lo dice su página y el detalle de tu pedido.$txt$) WHERE "audience" = 'CUSTOMER';
UPDATE "FaqItem" SET "answer" = replace("answer", $txt$Los bloques ya pagados no se reembolsan, salvo que la ley lo exija o que nosotros no hayamos podido prestarte el servicio por una causa imputable a Baznova. Consulta los detalles en la sección 6.3 de los <a href="/terminos">Términos y condiciones</a>.$txt$, $txt$Depende de cuándo lo pidas. Si el plan no empezó, o si pasaron menos de 48 horas y no has recibido pedidos, te devolvemos el pago completo. Después se devuelven los meses que no hayan empezado. Los detalles están en la <a href="/reembolsos">Política de reembolso</a>.$txt$) WHERE "audience" = 'VENDOR';
UPDATE "FaqItem" SET "answer" = replace("answer", $txt$Los bloques ya pagados no se reembolsan, salvo que la ley lo exija o que nosotros no hayamos podido prestarte el servicio por una causa imputable a Baznova. Consulta los detalles en la sección 6.3 de los <a href="/terminos" target="_blank" rel="noopener noreferrer">Términos y condiciones</a>.$txt$, $txt$Depende de cuándo lo pidas. Si el plan no empezó, o si pasaron menos de 48 horas y no has recibido pedidos, te devolvemos el pago completo. Después se devuelven los meses que no hayan empezado. Los detalles están en la <a href="/reembolsos" target="_blank" rel="noopener noreferrer">Política de reembolso</a>.$txt$) WHERE "audience" = 'VENDOR';

-- Política de reembolso: hasta ahora vivía solo en el código de la página. En la base la pueden leer también los buscadores y editar el admin.
INSERT INTO "StaticPage" ("slug", "htmlContent", "updatedAt") VALUES ('reembolsos', $txt$<p class="etiqueta-legal">Legal</p>
<h1>Política de reembolso</h1>
<p class="fecha-legal">Última actualización: 30 de diciembre de 2026</p>

<h2>1. Qué cubre esta política</h2>
<p>Solo lo que una tienda paga a Baznova por su plan, sea uno o varios meses por adelantado.</p>
<p><strong>Si compraste un producto en una tienda</strong>, el reembolso lo decide y lo paga esa tienda. Baznova no cobra esas compras, así que no puede devolverlas. Las condiciones de cada tienda están en su página, en cada producto y en el detalle de tu pedido. Mira también la sección 7 de los <a href="/terminos">Términos y condiciones</a>.</p>

<h2>2. Pago que todavía no empezó</h2>
<p>Si el pago ya está aprobado pero el plan aún no empezó (porque faltan datos obligatorios de la tienda, o porque es un pago adelantado que empieza cuando termina el periodo actual), se devuelve completo.</p>

<h2>3. Primeras 48 horas</h2>
<p>Si pides el reembolso dentro de las primeras 48 horas desde que empezó tu plan y tu tienda no ha recibido ningún pedido, te devolvemos el pago completo.</p>

<h2>4. Meses prepagados que no has usado</h2>
<p>Pasado ese plazo, el mes en curso y los meses que ya empezaron no se devuelven, y se cuentan al precio mensual sin descuento por pagar varios meses. Se te devuelve el resto: lo que pagaste menos los meses empezados a precio de lista. Si todo lo pagado ya empezó, no queda saldo por devolver.</p>

<h2>5. Cuándo no hay reembolso</h2>
<p>No hay reembolso si Baznova suspendió o eliminó la tienda por incumplir los términos de uso, ni de un plan que ya terminó. Tampoco cuando la tienda pierde el plan por no renovarlo a tiempo. Todo esto se aplica salvo que la ley exija otra cosa.</p>

<h2>6. Qué pasa con tu plan al reembolsar</h2>
<p>Si se devuelve lo que aún no empezó, tu plan sigue hasta el final del último mes ya empezado. Si se devuelve todo, el plan termina ese día y la tienda queda suspendida, sin insignia ni funciones del plan, hasta que pagues un plan de nuevo.</p>

<h2>7. Cómo se pide y cómo se devuelve</h2>
<p>Escríbenos desde tu panel o por la página de <a href="/contacto">contacto</a> indicando tu tienda y el pago. El equipo revisa tu caso, te dice cuánto corresponde y lo devuelve por la misma vía con la que pagaste: a tu tarjeta si fue con tarjeta (Stripe), o a la cuenta o tarjeta que indicaste al pagar si fue por transferencia en CUP.</p>

<h2>8. Qué datos del pago guardamos</h2>
<p>Para poder devolverte el dinero y llevar las cuentas claras, Baznova guarda los datos que indicas al pagar por transferencia (nombre, cuenta o tarjeta de origen, teléfono y comprobante). Si pagas con tarjeta, los datos de la tarjeta los guarda Stripe, no Baznova; aquí solo quedan las referencias del cobro.</p>
$txt$, CURRENT_TIMESTAMP)
ON CONFLICT ("slug") DO UPDATE SET "htmlContent" = EXCLUDED."htmlContent", "updatedAt" = EXCLUDED."updatedAt" WHERE "StaticPage"."htmlContent" IS NULL;
