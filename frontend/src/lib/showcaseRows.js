// Reparto de los productos de la portada en filas de `cols` columnas.

const isDiscounted = (p) => Number(p.oldPrice) > Number(p.price) && Math.round(100 - (Number(p.price) / Number(p.oldPrice)) * 100) > 0;

// Los de la franja "Rebajados": en oferta y sin tarjeta horizontal propia. Si no alcanzan para llenarla, pasan a ella los
// destacados por rebaja (siempre quedan al menos dos tarjetas horizontales). En celular, dos o cuatro (filas completas); en
// pantallas mayores, hasta una fila. Con menos de dos no hay franja y quedan en la cuadrícula.
export function pickSale(products, cols) {
  const free = products.filter((p) => !p.highlight && isDiscounted(p));
  const highlighted = products.filter((p) => p.highlight);
  const missing = Math.max(0, Math.min((cols === 2 ? 4 : cols) - free.length, highlighted.length - 2));
  const lent = highlighted.filter((p) => p.highlight.kind === "discount").reverse().slice(0, missing);
  const sale = [...free, ...lent];
  if (sale.length < 2) return [];
  return sale.slice(0, cols === 2 ? (sale.length >= 4 ? 4 : 2) : cols);
}

// "Recién publicados": los más nuevos de los últimos tres meses que no estén ya destacados ni rebajados arriba. En celular, cuatro o
// dos; en pantallas mayores, hasta una fila. Con menos de dos no hay bloque.
const RECENT_DAYS = 90;
export function pickRecent(newest, cols, taken, now = Date.now()) {
  const recent = newest.filter((p) => !taken.has(p.id) && now - new Date(p.createdAt).getTime() <= RECENT_DAYS * 86_400_000);
  if (recent.length < 2) return [];
  return recent.slice(0, cols === 2 ? (recent.length >= 4 ? 4 : 2) : cols);
}

// Primero un destacado de cada tienda, después el segundo de cada una: así no quedan seguidos los de la misma.
function byTurns(products) {
  const count = new Map();
  return products
    .map((product, i) => {
      const turn = count.get(product.vendorId) ?? 0;
      count.set(product.vendorId, turn + 1);
      return { product, turn, i };
    })
    .sort((a, b) => a.turn - b.turn || a.i - b.i)
    .map((x) => x.product);
}

// Los destacados (product.highlight) ocupan al menos dos columnas: con 2 columnas (celular) va uno cada dos filas normales;
// con más, uno cada otra fila, alternando izquierda y derecha. Si ya no quedan productos normales para completar la fila, los
// destacados ocupan el espacio libre (`span`). La portada muestra solo filas completas: lo que no llena la última queda para
// el catálogo (salvo que sea lo único que hay). Sin destacados queda la cuadrícula normal.
export function showcaseRows(products, cols) {
  const highlighted = byTurns(products.filter((p) => p.highlight));
  const normal = products.filter((p) => !p.highlight);
  const period = cols === 2 ? 3 : 2;
  const rows = [];
  let n = 0;
  let h = 0;
  let side = 0;
  const wide = (span, flip) => ({ product: highlighted[h++], wide: true, flip, span });
  while (n < normal.length || h < highlighted.length) {
    const due = rows.length % period === period - 1;
    // También cuando lo que queda no llena una fila: el destacado completa el hueco.
    if (h < highlighted.length && (due || normal.length - n < cols)) {
      const beside = normal.slice(n, n + cols - 2).map((product) => ({ product }));
      n += beside.length;
      const flip = side++ % 2 === 1;
      if (!beside.length && cols >= 4 && highlighted.length - h >= 2) {
        // Dos destacados llenan la fila.
        rows.push([wide(Math.ceil(cols / 2), false), wide(Math.floor(cols / 2), true)]);
        continue;
      }
      const card = wide(cols - beside.length, flip);
      rows.push(flip ? [...beside, card] : [card, ...beside]);
    } else {
      rows.push(normal.slice(n, n + cols).map((product) => ({ product })));
      n += cols;
    }
  }
  const full = rows.filter((row) => row.some((c) => c.wide) || row.length === cols);
  return full.length ? full : rows;
}
