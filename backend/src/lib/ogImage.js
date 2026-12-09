import fs from "node:fs";
import { createRequire } from "node:module";
import sharp from "sharp";
import * as opentypeNs from "opentype.js";

// Imágenes de vista previa (1200x630) al compartir el enlace de una tienda o de un producto, con lo importante en el cuadrado del centro (ver
// renderStoreOgImage y renderProductOgImage abajo). El texto se convierte a trazos con opentype.js a propósito: así no depende de las fuentes instaladas en el
// servidor, que no tiene ninguna.

const opentype = opentypeNs.default ?? opentypeNs;
const require = createRequire(import.meta.url);
// Se dibuja letra por letra (sin ligaduras ni kerning): con las ligaduras de esta fuente algunas letras salían cortadas.
function advance(f, text, size) {
  let w = 0;
  for (const ch of String(text)) w += (f.charToGlyph(ch).advanceWidth * size) / f.unitsPerEm;
  return w;
}

// Los trazos se arman a mano desde los contornos de la letra: el convertidor de opentype.js devolvía NaN en algunas curvas.
function pathData(f, text, x, y, size) {
  const k = size / f.unitsPerEm;
  const n = (v) => (Math.round(v * 100) / 100).toString();
  const out = [];
  let cx = x;
  for (const ch of String(text)) {
    const g = f.charToGlyph(ch);
    for (const c of g.path.commands) {
      const X = (v) => n(cx + v * k);
      const Y = (v) => n(y - v * k);
      if (c.type === "M" || c.type === "L") out.push(`${c.type}${X(c.x)} ${Y(c.y)}`);
      else if (c.type === "Q") out.push(`Q${X(c.x1)} ${Y(c.y1)} ${X(c.x)} ${Y(c.y)}`);
      else if (c.type === "C") out.push(`C${X(c.x1)} ${Y(c.y1)} ${X(c.x2)} ${Y(c.y2)} ${X(c.x)} ${Y(c.y)}`);
      else if (c.type === "Z") out.push("Z");
    }
    cx += g.advanceWidth * k;
  }
  return out.join("");
}

const W = 1200;
const H = 630;

const fontCache = {};
function font(weight) {
  if (!fontCache[weight]) {
    const file = require.resolve(`@fontsource/montserrat/files/montserrat-latin-${weight}-normal.woff`);
    const buf = fs.readFileSync(file);
    fontCache[weight] = opentype.parse(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));
  }
  return fontCache[weight];
}

// Parte un texto en líneas que caben en `maxWidth`; si sobra texto, la última termina en "...".
function fit(f, text, size, maxWidth) {
  if (advance(f, text, size) <= maxWidth) return text;
  let s = text;
  while (s.length > 1 && advance(f, `${s}...`, size) > maxWidth) s = s.slice(0, -1);
  return `${s.trimEnd()}...`;
}

function wrap(f, text, size, maxWidth, maxLines) {
  const words = String(text).trim().split(/\s+/);
  const lines = [];
  let line = "";
  for (const w of words) {
    const test = line ? `${line} ${w}` : w;
    if (!line || advance(f, test, size) <= maxWidth) line = test;
    else {
      lines.push(line);
      line = w;
    }
  }
  if (line) lines.push(line);
  if (lines.length > maxLines) {
    const kept = lines.slice(0, maxLines);
    kept[maxLines - 1] = `${kept[maxLines - 1]}...`;
    return kept.map((l) => fit(f, l, size, maxWidth));
  }
  return lines.map((l) => fit(f, l, size, maxWidth));
}

function textPath(f, text, x, y, size, fill, opacity = 1) {
  return `<path d="${pathData(f, text, x, y, size)}" fill="${fill}" fill-opacity="${opacity}"/>`;
}

// Dibujos de íconos y temas del banner, copiados de la web (frontend/scripts/export-og-icons.mjs): la imagen usa
// exactamente los mismos íconos que el banner de la tienda.
const OG = JSON.parse(fs.readFileSync(new URL("../assets/og-icons.json", import.meta.url), "utf8"));
const KEYWORDS = OG.keywordTheme.map(([src, theme]) => [new RegExp(src), theme]);

function iconSvg(name, x, y, size, { stroke = "#fff", opacity = 1, strokeWidth = 2, fill = "none" } = {}) {
  const inner = OG.icons[name] ?? OG.icons.Store;
  const k = size / 24;
  return `<g transform="translate(${x.toFixed(1)} ${y.toFixed(1)}) scale(${k.toFixed(4)})" fill="${fill}" stroke="${stroke}" stroke-opacity="${opacity}" stroke-width="${strokeWidth}" stroke-linecap="round" stroke-linejoin="round">${inner}</g>`;
}

const fold = (s) => String(s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/-/g, " ");
function themeIcons(vendor) {
  if (vendor.isRestaurant) return OG.themes.food;
  const direct = OG.categoryTheme[vendor.categorySlug];
  if (direct) return OG.themes[direct];
  const text = `${fold(vendor.categorySlug)} ${fold(vendor.category)}`;
  const match = KEYWORDS.find(([re]) => re.test(text));
  return OG.themes[match?.[1]] ?? OG.themes.default;
}

function mulberry32(seed) {
  let a = seed;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function seedFrom(id) {
  let hash = 0;
  for (const ch of String(id ?? "")) hash = (hash * 31 + ch.charCodeAt(0)) >>> 0;
  return hash || 1;
}

// Fondo de íconos del rubro: mismas reglas que el banner (frontend components/BannerIcons.jsx): cada ícono en su celda
// (no se pisan), filas alternadas, sin huecos y nunca el mismo ícono junto a sus vecinos.
function iconPattern(vendor, { cell = 92, minSize = 26, maxSize = 52 } = {}) {
  const icons = themeIcons(vendor);
  const rand = mulberry32(seedFrom(vendor.id));
  const cols = Math.max(3, Math.round(W / cell));
  const rows = Math.max(2, Math.round(H / cell));
  const cw = W / cols;
  const ch = H / rows;
  const fitSize = Math.min(cw, ch) - 6;
  const biggest = Math.max(8, Math.min(maxSize, fitSize / 1.42));
  const smallest = Math.min(minSize, biggest);
  let bag = [];
  const draw = (exclude) => {
    for (let tries = 0; tries < icons.length * 2; tries++) {
      if (!bag.length) {
        bag = icons.slice();
        for (let i = bag.length - 1; i > 0; i--) {
          const j = Math.floor(rand() * (i + 1));
          [bag[i], bag[j]] = [bag[j], bag[i]];
        }
      }
      const c = bag.pop();
      if (!exclude.has(c) || icons.length <= exclude.size) return c;
      bag.unshift(c);
    }
    return bag.pop() ?? icons[0];
  };
  const out = [];
  const byRow = [];
  for (let r = 0; r < rows; r++) {
    const offset = r % 2 ? -cw / 2 : 0;
    const count = r % 2 ? cols + 1 : cols;
    const row = [];
    for (let c = 0; c < count; c++) {
      const cx = offset + c * cw + cw / 2;
      const cy = r * ch + ch / 2;
      const exclude = new Set();
      if (row.length) exclude.add(row[row.length - 1].name);
      for (const up of byRow[r - 1] ?? []) if (Math.abs(up.cx - cx) <= cw) exclude.add(up.name);
      const name = draw(exclude);
      const size = smallest + rand() * (biggest - smallest);
      const room = Math.max(0, fitSize - size * 1.42) / 2;
      const x = cx + (rand() * 2 - 1) * room;
      const y = cy + (rand() * 2 - 1) * room;
      const rot = Math.floor(rand() * 360);
      const op = 0.16 + rand() * 0.12;
      row.push({ name, cx });
      const k = size / 24;
      out.push(
        `<g transform="translate(${x.toFixed(1)} ${y.toFixed(1)}) rotate(${rot}) scale(${k.toFixed(4)}) translate(-12 -12)" fill="none" stroke="#fff" stroke-opacity="${op.toFixed(2)}" stroke-width="1.25" stroke-linecap="round" stroke-linejoin="round">${OG.icons[name] ?? ""}</g>`
      );
    }
    byRow.push(row);
  }
  return out.join("");
}

// logoPath es una ruta del disco ya validada (brandingLogoDiskPath); nunca una URL.
async function logoBuffer(logoPath, size) {
  if (!logoPath) return null;
  try {
    const input = await fs.promises.readFile(logoPath);
    const mask = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}"><circle cx="${size / 2}" cy="${size / 2}" r="${size / 2}"/></svg>`);
    return await sharp(input)
      .resize(size, size, { fit: "cover", background: "#ffffff" })
      .flatten({ background: "#ffffff" })
      .composite([{ input: mask, blend: "dest-in" }])
      .png()
      .toBuffer();
  } catch {
    return null;
  }
}

// Luminancia relativa (WCAG) de un color #rrggbb.
function luminance(hex) {
  const ch = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * ch[0] + 0.7152 * ch[1] + 0.0722 * ch[2];
}

// Colores de la plataforma (frontend/tailwind.config.js).
const NAVY = "#0e1a28";
const ORANGE = "#fe9800";
const INK = "#1b1b1d";
const INK2 = "#44474c";
const TEAL = "#337475";
const GREEN = "#0cae53";
const SURFACE = "#f0edee";
const ERROR = "#ba1a1a";

// Cuadrado del centro (630x630). Los estados de WhatsApp y algunas redes recortan la vista previa a un cuadrado centrado:
// todo lo que importa va aquí dentro y los lados quedan para el fondo. En la vista ancha (chats, Facebook) se ve completa.
const SQ = H;
const SX = (W - SQ) / 2;
const CX = W / 2;
// Tarjeta blanca del centro, como las de la web.
const CARD_W = 574;
const CARD_X = CX - CARD_W / 2;
const PAD = 30;

function centerText(f, text, y, size, fill, opacity = 1) {
  return textPath(f, text, CX - advance(f, text, size) / 2, y, size, fill, opacity);
}

// Línea de datos: [{ icon, text, star }] con el ícono delante de cada texto y un punto entre ellos.
function rowWidth(f, items, size) {
  const iconSize = Math.round(size * 1.1);
  const gap = Math.round(size * 0.35);
  const dot = Math.round(size * 1.1);
  return items.reduce((a, it) => a + (it.icon ? iconSize + gap : 0) + advance(f, it.text, size), 0) + dot * (items.length - 1);
}
function dataRow(f, items, x, y, size, { center = false } = {}) {
  const iconSize = Math.round(size * 1.1);
  const gap = Math.round(size * 0.35);
  const dot = Math.round(size * 1.1);
  let cx = center ? x - rowWidth(f, items, size) / 2 : x;
  const out = [];
  items.forEach((it, i) => {
    if (i) {
      out.push(`<circle cx="${(cx + dot / 2).toFixed(1)}" cy="${(y - size * 0.34).toFixed(1)}" r="2.6" fill="${INK2}" fill-opacity="0.6"/>`);
      cx += dot;
    }
    if (it.icon) {
      const style = it.star ? { stroke: ORANGE, fill: ORANGE, strokeWidth: 2 } : { stroke: TEAL, strokeWidth: 2.2 };
      out.push(iconSvg(it.icon, cx, y - iconSize * 0.86, iconSize, style));
      cx += iconSize + gap;
    }
    out.push(textPath(f, it.text, cx, y, size, it.star ? INK : INK2));
    cx += advance(f, it.text, size);
  });
  return out.join("");
}

// Quita del final lo que no cabe en `maxWidth`; si queda uno solo y tampoco cabe, lo acorta.
function rowThatFits(f, items, size, maxWidth) {
  const list = items.slice();
  while (list.length > 1 && rowWidth(f, list, size) > maxWidth) list.pop();
  if (list.length === 1 && rowWidth(f, list, size) > maxWidth) list[0] = { ...list[0], text: fit(f, list[0].text, size, maxWidth - size * 1.5) };
  return list;
}

// Nombre en hasta 2 líneas con la letra más grande (de `max` a `min`) con la que entra entero. Con `extraLine`, si ni así
// cabe, prueba 3 líneas bajando hasta `floor` antes de cortarlo con "...".
function fitName(f, text, max, min, maxWidth, { extraLine = false, floor = 30 } = {}) {
  const cut = (ls) => ls.some((l) => l.endsWith("..."));
  for (let size = max; size >= min; size -= 2) {
    const lines = wrap(f, text, size, maxWidth, 2);
    if (!cut(lines)) return { size, lines: lines.length === 2 ? balance(f, text, size, maxWidth) : lines };
  }
  if (extraLine) {
    for (let size = min; size >= floor; size -= 2) {
      const lines = wrap(f, text, size, maxWidth, 3);
      if (!cut(lines)) return { size, lines: lines.length === 3 ? balance3(f, text, size, maxWidth) ?? lines : lines };
    }
    return { size: floor, lines: wrap(f, text, floor, maxWidth, 3) };
  }
  return { size: min, lines: wrap(f, text, min, maxWidth, 2) };
}

// Reparte las palabras en 2 líneas lo más parejas posible (sin una palabra sola abajo, como "Panel solar de 625 / W").
function balance(f, text, size, maxWidth) {
  const words = String(text).trim().split(/\s+/);
  let best = null;
  for (let i = 1; i < words.length; i++) {
    const a = words.slice(0, i).join(" ");
    const b = words.slice(i).join(" ");
    const wide = Math.max(advance(f, a, size), advance(f, b, size));
    if (wide <= maxWidth && (!best || wide < best.wide)) best = { wide, lines: [a, b] };
  }
  return best ? best.lines : wrap(f, text, size, maxWidth, 2);
}

// Igual que balance, para 3 líneas (sin "Rosa" sola en la última).
function balance3(f, text, size, maxWidth) {
  const words = String(text).trim().split(/\s+/);
  let best = null;
  for (let i = 1; i < words.length - 1; i++) {
    for (let j = i + 1; j < words.length; j++) {
      const ls = [words.slice(0, i), words.slice(i, j), words.slice(j)].map((w) => w.join(" "));
      const wide = Math.max(...ls.map((l) => advance(f, l, size)));
      if (wide <= maxWidth && (!best || wide < best.wide)) best = { wide, lines: ls };
    }
  }
  return best?.lines ?? null;
}

// Color de la inicial sobre el color de la tienda: blanco, salvo que el fondo sea claro (ahí, casi negro).
const initialInk = (color) => (luminance(color) > 0.4 ? NAVY : "#fff");

const sealSvg = (cx, cy, r) =>
  `<circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="${r}" fill="${GREEN}"/><path d="M${(cx - r * 0.45).toFixed(1)} ${cy.toFixed(1)}l${(r * 0.3).toFixed(1)} ${(r * 0.3).toFixed(1)} ${(r * 0.6).toFixed(1)}-${(r * 0.62).toFixed(1)}" fill="none" stroke="#fff" stroke-width="${(r * 0.22).toFixed(1)}" stroke-linecap="round" stroke-linejoin="round"/>`;

// Fondo de marca (el mismo azul marino de la portada) con los íconos del rubro de la tienda, muy suaves, y los dos círculos
// de color de la imagen de la portada en las esquinas. Todo eso queda fuera del cuadrado del centro.
function brandBackdrop(vendor) {
  return [
    `<defs><linearGradient id="bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${NAVY}"/><stop offset="1" stop-color="#17365c"/></linearGradient>`,
    `<filter id="sh" x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation="16"/></filter></defs>`,
    `<rect width="${W}" height="${H}" fill="url(#bg)"/>`,
    `<g opacity="0.55">${iconPattern(vendor)}</g>`,
    `<circle cx="${W + 30}" cy="-40" r="190" fill="${ORANGE}"/>`,
    `<circle cx="-30" cy="${H + 50}" r="170" fill="${TEAL}"/>`,
  ].join("");
}

// Pie del cuadrado: la marca (Baz en blanco y nova en naranja) y la dirección del sitio.
function brandFooter(bold, semi, y, host) {
  const size = 30;
  const hostSize = 21;
  const wBaz = advance(bold, "Baz", size);
  const wNova = advance(bold, "nova", size);
  const wHost = host ? advance(semi, host, hostSize) + 18 : 0;
  const x = CX - (wBaz + wNova + wHost) / 2;
  return [
    textPath(bold, "Baz", x, y, size, "#fff"),
    textPath(bold, "nova", x + wBaz, y, size, ORANGE),
    host ? textPath(semi, host, x + wBaz + wNova + 18, y - 1, hostSize, "#fff", 0.8) : "",
  ].join("");
}

// Sombra y tarjeta blanca de esquinas redondeadas.
const cardSvg = (y, h) =>
  `<rect x="${CARD_X}" y="${(y + 10).toFixed(1)}" width="${CARD_W}" height="${h.toFixed(1)}" rx="30" fill="#000" fill-opacity="0.45" filter="url(#sh)"/>` +
  `<rect x="${CARD_X}" y="${y.toFixed(1)}" width="${CARD_W}" height="${h.toFixed(1)}" rx="30" fill="#fff"/>`;
// Borde fino encima de todo, para que la tarjeta se vea aunque el banner o la foto sean del mismo azul del fondo.
const cardEdge = (y, h) =>
  `<rect x="${CARD_X + 0.75}" y="${(y + 0.75).toFixed(1)}" width="${CARD_W - 1.5}" height="${(h - 1.5).toFixed(1)}" rx="29.5" fill="none" stroke="#fff" stroke-opacity="0.22" stroke-width="1.5"/>`;

// Arriba de la tarjeta con las esquinas de arriba redondeadas y las de abajo rectas (para el banner y la foto).
const topRounded = (x, y, w, h, r) =>
  `M${x} ${y + h}V${y + r}a${r} ${r} 0 0 1 ${r}-${r}h${w - r * 2}a${r} ${r} 0 0 1 ${r} ${r}V${y + h}Z`;

const FOOT_GAP = 24;
const FOOT_H = 24;

// Imagen de vista previa al compartir el enlace de una tienda (1200x630, JPEG). Con el estilo de la web: fondo azul marino
// de la marca y, en el cuadrado del centro, una tarjeta blanca como la página de la tienda: arriba su banner (su color e
// íconos de su rubro) con el logo encima, y debajo el nombre con el sello, el rubro, la valoración con los productos y la
// ubicación. Abajo, la marca. No lleva "abierto/cerrado": WhatsApp guarda la vista previa y a otra hora diría algo falso.
// Enlace compartido desde un punto de venta (`pointLabel`): una franja azul marino lo anuncia y `place` es dónde queda.
// vendor: { id, companyName, color, logoUrl (ruta del disco), category, categorySlug, categoryIcon, isRestaurant, place,
//           pointLabel?, verified, rating, reviewCount, productCount, siteHost? }
export async function renderStoreOgImage(vendor) {
  const bold = font(800);
  const semi = font(600);
  // Enlace compartido por un agente de ventas: la tarjeta lleva su nombre y su código (lo más visible), junto al logo y el nombre de
  // la tienda. Para que todo quepa en el cuadrado del centro se omiten el rubro, la ubicación y el punto de venta.
  const agent = vendor.agent ?? null;
  const pointLabel = agent ? null : vendor.pointLabel;
  const agentH = 92;
  const color = /^#[0-9a-f]{6}$/i.test(vendor.color ?? "") ? vendor.color : "#232F3E";
  const inner = CARD_W - PAD * 2;
  // Con la franja del punto, el banner se acorta para que la tarjeta siga dentro del cuadrado.
  const banner = pointLabel ? 108 : agent ? 100 : 132;
  const avatar = 128;
  const ring = 6;
  const sealR = 17;
  const seal = vendor.verified ? sealR * 2 + 12 : 0;
  const { size: nameSize, lines: nameLines } = fitName(bold, vendor.companyName, 50, 36, inner - seal, { extraLine: true });
  const nameLH = Math.round(nameSize * 1.14);

  const rowSize = 23;
  const stats = [];
  if (vendor.reviewCount > 0) stats.push({ icon: "Star", star: true, text: `${Number(vendor.rating).toFixed(1)} (${vendor.reviewCount})` });
  stats.push({ icon: "Package", text: `${vendor.productCount} ${vendor.productCount === 1 ? "producto" : "productos"}` });
  const statsRow = rowThatFits(semi, stats, rowSize, inner);
  // Con la franja del punto, el ícono de ubicación ya va en ella.
  const placeRow = !agent && vendor.place ? rowThatFits(semi, [{ icon: pointLabel ? null : "MapPin", text: vendor.place }], rowSize, inner) : null;
  const pillSize = 21;
  const pillH = 44;
  const pillLabel = !agent && vendor.category ? fit(semi, vendor.category, pillSize, inner - 80) : null;
  // "Punto de venta: X": baja de tamaño antes de cortar un nombre largo.
  const pointH = 52;
  let pointSize = 23;
  while (pointLabel && pointSize > 19 && advance(bold, pointLabel, pointSize) > inner - 76) pointSize -= 1;
  const pointText = pointLabel ? fit(bold, pointLabel, pointSize, inner - 76) : null;

  // Alto de la tarjeta según lo que lleva; la tarjeta y el pie se centran juntos en el cuadrado.
  const nameH = nameLH * (nameLines.length - 1) + nameSize * 0.74;
  const cardH =
    banner + avatar / 2 + ring + 20 + nameH + 20 + (pillLabel ? pillH + 20 : 0) + rowSize * 0.74 + (pointText ? 18 + pointH : 0) + (agent ? 20 + agentH : 0) + (placeRow ? 16 + rowSize * 0.74 : 0) + (pointText || agent ? 24 : 34);
  const top = Math.max(18, (SQ - (cardH + FOOT_GAP + FOOT_H)) / 2);

  const parts = [cardSvg(top, cardH)];
  // Banner de la tienda (su color con los íconos de su rubro), recortado a la forma de la tienda.
  parts.push(
    `<clipPath id="bn"><path d="${topRounded(CARD_X, top, CARD_W, banner, 30)}"/></clipPath>`,
    `<g clip-path="url(#bn)"><rect x="${CARD_X}" y="${top}" width="${CARD_W}" height="${banner}" fill="${color}"/>`,
    `<g transform="translate(0 ${(top - 40).toFixed(1)})">${iconPattern(vendor, { cell: 80 })}</g></g>`
  );
  // Logo con aro blanco (o la inicial sobre el color de la tienda), montado sobre el borde del banner.
  const acy = top + banner;
  parts.push(`<circle cx="${CX}" cy="${acy}" r="${avatar / 2 + ring}" fill="#fff"/>`);
  parts.push(`<circle cx="${CX}" cy="${acy}" r="${avatar / 2}" fill="${color}"/>`);
  if (!vendor.logoUrl) parts.push(centerText(bold, (vendor.companyName[0] ?? "?").toUpperCase(), acy + 24, 66, initialInk(color)));

  // Nombre centrado; el sello va junto a la última línea.
  let y = acy + avatar / 2 + ring + 20 + nameSize * 0.74;
  nameLines.forEach((line, i) => {
    const last = i === nameLines.length - 1;
    const lw = advance(bold, line, nameSize) + (last ? seal : 0);
    const lx = CX - lw / 2;
    const ly = y + i * nameLH;
    parts.push(textPath(bold, line, lx, ly, nameSize, INK));
    if (last && vendor.verified) parts.push(sealSvg(lx + advance(bold, line, nameSize) + 12 + sealR, ly - nameSize * 0.36, sealR));
  });
  y += nameLH * (nameLines.length - 1) + 20;

  // Pastilla del rubro con su ícono (como las etiquetas de la web).
  if (pillLabel) {
    const pw = advance(semi, pillLabel, pillSize) + 74;
    const px = CX - pw / 2;
    parts.push(`<rect x="${px.toFixed(1)}" y="${y.toFixed(1)}" width="${pw.toFixed(1)}" height="${pillH}" rx="${pillH / 2}" fill="#e6efef"/>`);
    parts.push(iconSvg(vendor.categoryIcon ?? "Store", px + 20, y + (pillH - 24) / 2, 24, { stroke: TEAL, strokeWidth: 2.2 }));
    parts.push(textPath(semi, pillLabel, px + 54, y + pillH / 2 + pillSize * 0.36, pillSize, INK));
    y += pillH + 20;
  }

  // Valoración y productos; debajo, la ubicación.
  y += rowSize * 0.74;
  parts.push(dataRow(semi, statsRow, CX, y, rowSize, { center: true }));
  if (pointText) {
    y += 18;
    const pw = advance(bold, pointText, pointSize) + 72;
    const px = CX - pw / 2;
    parts.push(`<rect x="${px.toFixed(1)}" y="${y.toFixed(1)}" width="${pw.toFixed(1)}" height="${pointH}" rx="${pointH / 2}" fill="${NAVY}"/>`);
    parts.push(iconSvg("MapPin", px + 22, y + (pointH - 26) / 2, 26, { stroke: ORANGE, strokeWidth: 2.4 }));
    parts.push(textPath(bold, pointText, px + 54, y + pointH / 2 + pointSize * 0.36, pointSize, "#fff"));
    y += pointH;
  }
  if (agent) {
    // Pastilla azul marino con el nombre del agente y, grande en naranja, su código.
    y += 20;
    const codeSize = 40;
    const who = fit(semi, `Agente de ventas: ${agent.name}`, 21, inner - 36);
    const aw = Math.min(inner, Math.max(advance(bold, agent.code, codeSize) + 90, advance(semi, who, 21) + 56));
    const ax = CX - aw / 2;
    parts.push(`<rect x="${ax.toFixed(1)}" y="${y.toFixed(1)}" width="${aw.toFixed(1)}" height="${agentH}" rx="26" fill="${NAVY}"/>`);
    parts.push(centerText(semi, who, y + 33, 21, "#fff", 0.92));
    parts.push(centerText(bold, agent.code, y + 76, codeSize, ORANGE));
    y += agentH;
  }
  if (placeRow) {
    y += 16 + rowSize * 0.74;
    parts.push(dataRow(semi, placeRow, CX, y, rowSize, { center: true }));
  }
  parts.push(cardEdge(top, cardH));
  parts.push(brandFooter(bold, semi, top + cardH + FOOT_GAP + FOOT_H, vendor.siteHost ?? "baznova.com"));

  const svg = [`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">`, brandBackdrop(vendor), ...parts, `</svg>`].join("");
  const logo = vendor.logoUrl ? await logoBuffer(vendor.logoUrl, avatar) : null;
  return sharp(Buffer.from(svg))
    .composite(logo ? [{ input: logo, left: Math.round(CX - avatar / 2), top: Math.round(acy - avatar / 2) }] : [])
    .flatten({ background: NAVY })
    .jpeg({ quality: 88, mozjpeg: true })
    .toBuffer();
}

// Foto del producto para la parte de arriba de la tarjeta: la foto entera (sin recortar el producto) sobre el color de su
// borde, así una foto de fondo blanco sigue en blanco y una de fondo gris en gris, con las esquinas de arriba redondeadas. Agotado, en gris como en la web.
// photoPath es una ruta del disco ya validada (productImageDiskPath); nunca una URL.
async function photoBlock(photoPath, w, h, gray) {
  if (!photoPath) return null;
  try {
    const input = await fs.promises.readFile(photoPath);
    const base = () => {
      const s = sharp(input).rotate();
      return gray ? s.grayscale() : s;
    };
    const front = await base().resize(w, h, { fit: "inside" }).flatten({ background: "#ffffff" }).png().toBuffer();
    const fm = await sharp(front).metadata();
    // El color de los bordes de la foto (no el promedio de toda): es el fondo que la continúa sin que se note el corte.
    const strip = Math.min(6, fm.width);
    const [left, right] = await Promise.all(
      [0, fm.width - strip].map((x) => sharp(front).extract({ left: x, top: 0, width: strip, height: fm.height }).stats())
    );
    const [r, g, b] = [0, 1, 2].map((i) => Math.round((left.channels[i].mean + right.channels[i].mean) / 2));
    const back = await sharp({ create: { width: w, height: h, channels: 3, background: { r, g, b } } }).png().toBuffer();
    const mask = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><path d="${topRounded(0, 0, w, h, 30)}"/></svg>`);
    return await sharp(back)
      .composite([
        { input: front, left: Math.round((w - fm.width) / 2), top: Math.round((h - fm.height) / 2) },
        { input: mask, blend: "dest-in" },
      ])
      .png()
      .toBuffer();
  } catch {
    return null;
  }
}

// Imagen de vista previa al compartir el enlace de un producto (1200x630, JPEG). Con el estilo de la web: fondo azul marino
// de la marca y, en el cuadrado del centro, una tarjeta blanca como la del producto: arriba la foto entera con la rebaja o
// "Agotado", y debajo la tienda con su sello, el nombre, el precio con el anterior tachado y una línea con la valoración, el
// envío y la ubicación. Abajo, la marca. Todo sale de la base; lo que falta no se dibuja. Enlace compartido desde un punto de
// venta (`pointLabel`): una franja azul marino sobre la foto lo anuncia.
// p: { name, priceText, oldPriceText, discount, inStock, rating, reviewCount, shippingText, place, pointLabel?, photoPath, siteHost,
//      store: { id, companyName, color, logoPath, verified, isRestaurant, category, categorySlug } }
export async function renderProductOgImage(p) {
  const bold = font(800);
  const semi = font(600);
  const s = p.store;
  const color = /^#[0-9a-f]{6}$/i.test(s.color ?? "") ? s.color : "#232F3E";
  const inner = CARD_W - PAD * 2;
  let photoH = 270;
  const logo = 36;
  const storeSize = 20;
  const rowSize = 19;

  const { size: nameSize, lines: nameLines } = fitName(bold, p.name, 38, 30, inner, { extraLine: true, floor: 28 });
  const nameLH = Math.round(nameSize * 1.16);
  // Una tercera línea de nombre sale del alto de la foto, para que la tarjeta siga dentro del cuadrado.
  if (nameLines.length > 2) photoH -= nameLH;
  const priceSize = 44;
  const meta = [];
  if (p.reviewCount > 0) meta.push({ icon: "Star", star: true, text: `${Number(p.rating).toFixed(1)} (${p.reviewCount})` });
  if (p.shippingText) meta.push({ icon: "Truck", text: p.shippingText });
  if (p.place) meta.push({ icon: "MapPin", text: p.place });
  const metaRow = meta.length ? rowThatFits(semi, meta, rowSize, inner) : [];

  const nameH = nameLH * (nameLines.length - 1) + nameSize * 0.74;
  const cardH = photoH + 20 + logo + 16 + nameH + 18 + priceSize * 0.74 + (metaRow.length ? 20 + rowSize * 0.74 : 0) + 30;
  const top = Math.max(16, (SQ - (cardH + FOOT_GAP + FOOT_H)) / 2);
  const X0 = CARD_X + PAD;

  const [photo, logoImg] = await Promise.all([photoBlock(p.photoPath, CARD_W, photoH, !p.inStock), s.logoPath ? logoBuffer(s.logoPath, logo) : null]);

  const parts = [cardSvg(top, cardH)];
  if (!photo) {
    // Sin foto: el mismo aviso que la web.
    parts.push(`<path d="${topRounded(CARD_X, top, CARD_W, photoH, 30)}" fill="${SURFACE}"/>`);
    const lift = p.pointLabel ? 24 : 0;
    parts.push(iconSvg("ImageOff", CX - 32, top + photoH / 2 - 52 - lift, 64, { stroke: "#6b7280", strokeWidth: 1.6 }));
    parts.push(centerText(semi, "Sin fotos todavía", top + photoH / 2 + 46 - lift, 22, INK2));
  }
  // Etiquetas sobre la foto, arriba a la izquierda, como en la tarjeta de la web: rebaja en rojo y agotado en azul marino.
  let bx = CARD_X + 18;
  const badge = (text, fill) => {
    const size = 22;
    const w = advance(bold, text, size) + 30;
    parts.push(`<rect x="${bx.toFixed(1)}" y="${top + 18}" width="${w.toFixed(1)}" height="40" rx="20" fill="${fill}"/>`);
    parts.push(textPath(bold, text, bx + 15, top + 18 + 20 + size * 0.36, size, "#fff"));
    bx += w + 8;
  };
  if (p.discount > 0) badge(`-${p.discount}%`, ERROR);
  if (!p.inStock) badge("Agotado", NAVY);
  if (p.pointLabel) {
    const size = 22;
    const text = fit(bold, p.pointLabel, size, CARD_W - 36 - 70);
    const w = advance(bold, text, size) + 70;
    const px = CARD_X + 18;
    const py = top + photoH - 18 - 46;
    // El borde blanco la separa de las fotos oscuras.
    parts.push(`<rect x="${px}" y="${py.toFixed(1)}" width="${w.toFixed(1)}" height="46" rx="23" fill="${NAVY}" stroke="#fff" stroke-width="2"/>`);
    parts.push(iconSvg("MapPin", px + 20, py + 11, 24, { stroke: ORANGE, strokeWidth: 2.4 }));
    parts.push(textPath(bold, text, px + 50, py + 23 + size * 0.36, size, "#fff"));
  }

  // Enlace compartido por un agente de ventas: su nombre y su código sobre la foto, abajo a la izquierda (encima del punto de venta si lo hay).
  if (p.agent) {
    const size = 21;
    const codeSize = 25;
    const label = fit(semi, `Agente ${p.agent.name}`, size, CARD_W - 36 - 40 - advance(bold, p.agent.code, codeSize) - 24);
    const w = advance(semi, label, size) + 14 + advance(bold, p.agent.code, codeSize) + 40;
    const px = CARD_X + 18;
    const py = top + photoH - 18 - 46 - (p.pointLabel ? 54 : 0);
    parts.push(`<rect x="${px}" y="${py.toFixed(1)}" width="${w.toFixed(1)}" height="46" rx="23" fill="${NAVY}" stroke="#fff" stroke-width="2"/>`);
    parts.push(textPath(semi, label, px + 20, py + 23 + size * 0.36, size, "#fff"));
    parts.push(textPath(bold, p.agent.code, px + 20 + advance(semi, label, size) + 14, py + 23 + codeSize * 0.36, codeSize, ORANGE));
  }

  // Quién lo vende: logo (o la inicial), nombre y sello.
  let y = top + photoH + 20;
  parts.push(`<circle cx="${X0 + logo / 2}" cy="${y + logo / 2}" r="${logo / 2}" fill="${color}"/>`);
  if (!logoImg) {
    const initial = (s.companyName[0] ?? "?").toUpperCase();
    parts.push(textPath(bold, initial, X0 + logo / 2 - advance(bold, initial, 18) / 2, y + logo / 2 + 6.5, 18, initialInk(color)));
  }
  const sealR = 11;
  const storeName = fit(semi, s.companyName, storeSize, inner - logo - 12 - (s.verified ? sealR * 2 + 10 : 0));
  const sx = X0 + logo + 12;
  parts.push(textPath(semi, storeName, sx, y + logo / 2 + storeSize * 0.36, storeSize, INK2));
  if (s.verified) parts.push(sealSvg(sx + advance(semi, storeName, storeSize) + 8 + sealR, y + logo / 2, sealR));
  y += logo + 16;

  // Nombre (hasta 2 líneas parejas), precio con el anterior tachado y la línea de datos.
  y += nameSize * 0.74;
  nameLines.forEach((l, i) => parts.push(textPath(bold, l, X0, y + i * nameLH, nameSize, INK)));
  y += nameLH * (nameLines.length - 1) + 18 + priceSize * 0.74;
  parts.push(textPath(bold, p.priceText, X0, y, priceSize, NAVY));
  if (p.oldPriceText) {
    const ox = X0 + advance(bold, p.priceText, priceSize) + 16;
    const ow = advance(semi, p.oldPriceText, 24);
    if (ox + ow <= X0 + inner) {
      parts.push(textPath(semi, p.oldPriceText, ox, y, 24, INK2));
      parts.push(`<line x1="${ox.toFixed(1)}" y1="${(y - 8).toFixed(1)}" x2="${(ox + ow).toFixed(1)}" y2="${(y - 8).toFixed(1)}" stroke="${INK2}" stroke-width="2.4"/>`);
    }
  }
  if (metaRow.length) {
    y += 20 + rowSize * 0.74;
    parts.push(dataRow(semi, metaRow, X0, y, rowSize));
  }
  parts.push(cardEdge(top, cardH));
  parts.push(brandFooter(bold, semi, top + cardH + FOOT_GAP + FOOT_H, p.siteHost));

  const svg = [`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">`, brandBackdrop(s), ...parts.slice(0, 1)].join("");
  // La foto va entre la tarjeta y lo que va encima de ella (etiquetas), así que se arma en dos capas.
  const over = [`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">`, ...parts.slice(1), `</svg>`].join("");
  const layers = [];
  if (photo) layers.push({ input: photo, left: CARD_X, top: Math.round(top) });
  layers.push({ input: Buffer.from(over), left: 0, top: 0 });
  if (logoImg) layers.push({ input: logoImg, left: X0, top: Math.round(top + photoH + 20) });
  // JPEG y no PNG: con una foto adentro el PNG pasa de 400 KB, y WhatsApp deja de mostrar vistas previas mucho más pesadas
  // que unos 300 KB.
  return sharp(Buffer.from(`${svg}</svg>`)).composite(layers).flatten({ background: NAVY }).jpeg({ quality: 86, mozjpeg: true }).toBuffer();
}
