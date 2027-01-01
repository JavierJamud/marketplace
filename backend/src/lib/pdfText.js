import { readFile } from "node:fs/promises";
import { extractText, getDocumentProxy } from "unpdf";

// Texto de un PDF que subió una tienda o el admin, para dárselo a la IA (que solo recibe texto). Cada archivo se guarda con
// un nombre único, así que el resultado se recuerda. Un PDF escaneado (solo fotos) no tiene texto y devuelve "".
const MAX_PAGES = 15;
const cache = new Map();

export async function readPdfText(filepath, maxChars) {
  let text = cache.get(filepath);
  if (text === undefined) {
    const pdf = await getDocumentProxy(new Uint8Array(await readFile(filepath)), { verbosity: 0 });
    try {
      const pages = Array.from({ length: Math.min(pdf.numPages, MAX_PAGES) }, (_, i) => i + 1);
      text = (await extractText(pdf, { pages, mergePages: true })).text.trim().slice(0, 20_000);
    } finally {
      await pdf.loadingTask.destroy();
    }
    if (cache.size > 200) cache.clear();
    cache.set(filepath, text);
  }
  return text.slice(0, maxChars);
}
