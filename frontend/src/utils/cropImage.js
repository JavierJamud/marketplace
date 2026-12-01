// Receta estándar de react-easy-crop (docs oficiales) adaptada a Promise +
// Blob: recorta `imageSrc` según `pixelCrop` (el objeto que entrega
// onCropComplete) usando un canvas, sin depender de ninguna librería extra.
// Bug real (Bloque 52): con crossOrigin="anonymous" seteado ANTES del src, el
// recorte final salía sólido negro para imágenes locales — el blob: URL que
// genera esta pantalla (URL.createObjectURL sobre un archivo elegido por el
// usuario) es siempre mismo-origen, nunca necesita CORS, y ese atributo
// alcanzaba a correr una carrera con la decodificación real del bitmap en
// Chromium. Sacarlo no tiene contra — este helper nunca carga una URL remota.
function createImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.addEventListener("load", () => resolve(img));
    img.addEventListener("error", reject);
    img.src = src;
  });
}

// Lado mayor de la foto que se envía. El servidor la guarda a 1600 px como mucho; mandarla a tamaño de cámara pasaba el
// límite de subida (una de 24 MP queda en más de 5 MB), superaba lo que el iPhone puede dibujar en un canvas (16,7 millones
// de píxeles) y gastaba datos móviles de la tienda.
const MAX_SIDE = 2000;

export async function getCroppedImageBlob(imageSrc, pixelCrop, mimeType = "image/jpeg") {
  const image = await createImage(imageSrc);
  // Si el bitmap no llegó a decodificar (0×0), seguir de largo generaba un
  // canvas vacío que toBlob() rellenaba de negro sólido (JPEG no soporta
  // transparencia) — mejor fallar fuerte acá que subir una foto rota.
  if (!image.naturalWidth || !image.naturalHeight) {
    throw new Error("La imagen no terminó de cargar. Intenta de nuevo.");
  }
  // El marco puede salirse de la foto (al alejarla para verla completa): lo que queda fuera se rellena de blanco. Se dibuja
  // la foto entera desplazada, así sirve igual cuando el marco cae del todo dentro de ella.
  const scale = Math.min(1, MAX_SIDE / Math.max(pixelCrop.width, pixelCrop.height));
  const width = Math.max(1, Math.round(pixelCrop.width * scale));
  const height = Math.max(1, Math.round(pixelCrop.height * scale));
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, width, height);
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(image, -pixelCrop.x * scale, -pixelCrop.y * scale, image.naturalWidth * scale, image.naturalHeight * scale);

  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error("No se pudo generar la imagen recortada."))),
      mimeType,
      0.92
    );
  });
}
