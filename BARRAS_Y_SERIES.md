# Códigos de barras y números de serie por unidad

> Propuesta para trabajarla después. **Todavía no se implementó nada.** Escrita el 4 de diciembre de 2026.

## 1. Qué se quiere lograr

- Que una tienda (o un agente de ventas) pueda **vender escaneando el código de barras**, sin escribir.
- Que un producto como "Panel solar", donde **cada unidad tiene su propio código o serie**, pueda registrar cada unidad
  por separado: 70 paneles = 70 series, todos del mismo producto.
- Que otros productos con **un solo código para todas las unidades** (como una caja de mercado) funcionen igual de fácil: se
  escanea una vez y se pone la cantidad.
- Que las series **se descuenten del inventario al vender**, queden **en la factura**, y **vuelvan al inventario** si el pedido
  se cancela o se libera.
- Que **nada de esto sea obligatorio**: quien solo quiere nombre, descripción y precio no ve opciones de más.

## 2. Lo que ya existe (se reutiliza)

- `Product.barcode`: un solo código por producto. Se guarda al crear o editar el producto.
- **Caja (POS)**: escáner de cámara (`CameraScanner`, librería `@zxing`) y un endpoint de escaneo que busca el producto por su
  `barcode`. Hoy el código es de **un producto**, no de una unidad.
- **Facturas**: cada línea ya admite una lista de números de serie (`InvoiceItem.serials`) y el sistema impide repetir una serie
  en dos facturas vigentes de la tienda.
- **Pedidos manuales y propuestas de agentes**: ya existen, con aprobación de la tienda y descuento de inventario al aprobar.
- **Inventario**: `Product.stock`, existencias por talla y por punto de venta.

## 3. Diseño propuesto

### 3.1 El producto sigue siendo simple
Crear un producto no cambia: nombre, descripción, precio. Debajo hay un bloque **cerrado** que dice "Códigos y series
(opcional)". Solo si la tienda lo abre, elige una de dos formas:

1. **Un código para todas las unidades** (lo que ya hay hoy: el código de barras del producto).
2. **Un código o serie distinto para cada unidad**: aparece una caja grande donde se **pega la lista** (una por línea, o
   separadas por espacio o coma). El sistema separa cada una y la guarda como unidad aparte.

También se puede hacer lo mismo **editando un producto ya creado** (las "70 series" de los paneles que ya existen).

### 3.2 Datos
Nueva tabla `ProductUnit` (una fila por unidad con serie):

| Campo | Para qué |
|-------|----------|
| `productId`, `vendorId` | de qué producto y tienda es |
| `code` | el código o serie, único dentro de la tienda |
| `status` | `AVAILABLE` (disponible), `RESERVED` (en un pedido sin terminar), `SOLD` (vendida) |
| `orderItemId`, `invoiceId` | a qué venta y factura salió (trazabilidad) |
| `reservedAt`, `soldAt` | para liberar reservas viejas y para consultar |

- El **stock** de un producto con series **se calcula solo**: cuántas unidades están `AVAILABLE`. La tienda no lo teclea.
- Para productos con un solo código, nada cambia: siguen usando `Product.stock` y `Product.barcode`.
- Si una serie ya existe en otro producto de la tienda, al pegar la lista se avisa cuáles repiten y no se duplican.

### 3.3 Escanear (tienda y agente de ventas)
- El **escáner no se cierra solo**: queda abierto para seguir escaneando. Cada lectura suena (y vibra en el teléfono) y suma una
  línea abajo.
- Al leer un código el sistema busca primero entre las **series de unidades** y luego entre los **códigos de producto**.
- **Producto con series:** cada lectura agrega **esa unidad**. Si se escanea la misma otra vez: error "Esa unidad ya está en el
  pedido". Varias unidades del mismo producto salen juntas en una sola línea con sus series una debajo de otra.
- **Producto con un solo código:** se escanea una vez y se pone la cantidad (por ejemplo, 20). Si se vuelve a escanear: aviso
  "Ya está en el pedido: cambia la cantidad".
- **Código desconocido:** aviso con la opción de crear el producto con ese código.
- Botón **Completar**: abre el resumen con todo lo escaneado, y de ahí se crea el pedido (la tienda lo registra; el agente lo
  propone y la tienda lo aprueba).

### 3.4 Qué pasa con el inventario
| Momento | Efecto |
|---------|--------|
| Se escanea una unidad en un pedido sin terminar | `RESERVED` (nadie más puede venderla) |
| Se confirma / aprueba el pedido | pasa a `SOLD` y el stock baja |
| Se anula el pedido, se rechaza la propuesta del agente, o se abandona la reserva (24 h) | vuelve a `AVAILABLE` |
| Se emite la factura | las series de ese pedido **se escriben solas** en la línea de la factura |
| Se suspende o se elimina la factura | la serie sigue ligada al pedido; si se anula el pedido, vuelve a `AVAILABLE` |

Para los **pedidos de la web** (el cliente compra "2 paneles" sin elegir serie): la tienda asigna las series al **prepararlos**
(escaneando las unidades que saca del almacén) o el sistema propone las más antiguas. Hasta entonces el pedido no tiene series.

### 3.5 Beneficios extra casi gratis
- **Buscar por serie** en el buscador del panel: "¿a quién le vendí el panel SN-00123?".
- **Garantía por serie**: el certificado puede decir de qué unidad es.
- **Trazabilidad** en la factura y en el pedido.

## 4. Permisos
- El **agente de ventas** ve y escanea las unidades disponibles, pero no ve la lista completa de series de la tienda ni los
  costos. Solo ve lo que escanea y lo suyo.
- Pegar o editar series: solo el dueño o personal con permiso de Productos (escritura).

## 5. Pasos para construirlo

| # | Parte | Incluye |
|---|-------|---------|
| 1 | Datos y producto | `ProductUnit`, bloque "Códigos y series" cerrado, pegar lista, editar producto, stock calculado |
| 2 | Búsqueda y escaneo | Resolver un código a una unidad o producto; escáner continuo; errores de repetido y desconocido |
| 3 | Pedidos | Reservar, vender y liberar; propuestas de agentes; pedidos de la web con asignación de series |
| 4 | Facturas | Series automáticas en cada línea; búsqueda por serie; garantía por serie |
| 5 | Extras | Importar desde un archivo (CSV/Excel), reportes de trazabilidad, etiquetas |

## 6. Riesgos
- **Stock desalineado:** al activar series en un producto que ya tenía stock numérico, hay que preguntar cuántas unidades tienen
  serie (las que no tengan se quedan como "sin serie").
- **Reservas colgadas:** un escaneo abandonado no debe dejar unidades bloqueadas; por eso la reserva vence a las 24 horas.
- **Cámaras y luz:** el escáner depende de la cámara del teléfono; se mantiene la opción de escribir o pegar el código.
- **Series repetidas entre productos:** se valida al guardar.
- **Rendimiento:** listas de miles de series; se paginan y se busca por índice.

## 7. Decisiones para tomar juntos
1. ¿El stock de un producto con series se **calcula solo** (recomendado) o se sigue tecleando?
2. En los pedidos de la web, ¿las series las **asigna la tienda al preparar** o el sistema las **propone solas**?
3. ¿Cuánto vale una **reserva** antes de liberarse sola? (propongo 24 horas)
4. ¿El agente puede **ver** cuántas unidades quedan, o solo escanear?
5. ¿Se quiere **importar desde un archivo** (CSV/Excel) en la primera versión?
6. ¿Un producto con series puede venderse también **sin serie** (por ejemplo, unidades sin etiqueta)?
