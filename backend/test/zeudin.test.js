// Pruebas del módulo de IA contra un servidor simulado de ZeuDin IA (npm test). No usan la base de datos ni internet.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { chatCompletion, listModels, transcribe, ZeudinError } from "../src/lib/zeudin.js";
import { redactForAi } from "../src/lib/aiPrivacy.js";
import { createFinalTextStreamer, parseChatJson } from "../src/lib/aiStream.js";

const KEY = "zdn_prueba1234567890";
let server, baseUrl, scenario, last;
const sse = (res, events) => {
  res.writeHead(200, { "Content-Type": "text/event-stream", "X-ZeuDin-Model": "modelo-x", "X-ZeuDin-Attempts": "2" });
  for (const e of events) res.write(`data: ${typeof e === "string" ? e : JSON.stringify(e)}\n\n`);
};
const delta = (content) => ({ choices: [{ delta: { content } }] });
const fail = (res, status, code) => {
  res.writeHead(status, { "Content-Type": "application/json" });
  res.end(JSON.stringify({ error: { message: `fallo con ${KEY}`, type: "x", code } }));
};

before(async () => {
  server = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    last = { url: req.url, headers: req.headers, body: Buffer.concat(chunks) };
    scenario(req, res);
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  baseUrl = `http://127.0.0.1:${server.address().port}/api/ai/v1`;
});
after(() => {
  server.closeAllConnections();
  server.close();
});

const chat = (extra = {}) => chatCompletion({ apiKey: KEY, baseUrl, messages: [{ role: "user", content: "hola" }], temperature: 0.2, maxTokens: 50, ...extra });
const ok = (content) => (_req, res) => {
  res.writeHead(200, { "Content-Type": "application/json", "X-ZeuDin-Model": "modelo-x", "X-ZeuDin-Attempts": "1" });
  res.end(JSON.stringify({ choices: [{ message: { content } }] }));
};

test("respuesta normal, con cabeceras, clave y modelo zeudin-ai", async () => {
  scenario = ok("<think>dudo</think> Hola");
  assert.deepEqual(await chat(), { text: "Hola", meta: { model: "modelo-x", attempts: 1 } });
  assert.equal(last.headers.authorization, `Bearer ${KEY}`);
  const body = JSON.parse(last.body);
  assert.equal(body.model, "zeudin-ai");
  assert.equal(body.stream, undefined);
});

test("JSON: pide json_object y el chat entiende la respuesta", async () => {
  scenario = ok('Claro: {"text":"Sí hay","productIds":["2"],"clearCart":false}');
  const { text } = await chat({ json: true });
  assert.deepEqual(JSON.parse(last.body).response_format, { type: "json_object" });
  assert.equal(parseChatJson(text).text, "Sí hay");
  assert.deepEqual(parseChatJson(text).productIds, ["2"]);
});

test("streaming: entrega los trozos en vivo aunque una tilde o una línea llegue partida", async () => {
  scenario = (_req, res) => {
    res.writeHead(200, { "Content-Type": "text/event-stream", "X-ZeuDin-Model": "modelo-x", "X-ZeuDin-Attempts": "2" });
    const raw = Buffer.from(`data: ${JSON.stringify(delta('{"text":"Camión '))}\n\ndata: ${JSON.stringify(delta('azul"}'))}\n\ndata: [DONE]\n\n`);
    const at = raw.indexOf(0xc3) + 1;
    res.write(raw.subarray(0, at));
    setTimeout(() => res.end(raw.subarray(at)), 20);
  };
  let live = "";
  const streamer = createFinalTextStreamer((t) => (live += t), "text");
  const { text, meta } = await chat({ onDelta: (p) => streamer.push(p) });
  assert.equal(live, "Camión azul");
  assert.equal(parseChatJson(text).text, "Camión azul");
  assert.equal(meta.attempts, 2);
  assert.equal(JSON.parse(last.body).stream, true);
});

test("streaming: error a la mitad como evento data", async () => {
  scenario = (_req, res) => {
    sse(res, [delta("Ho"), { error: { message: "corte", code: "stream_interrupted" } }]);
    res.end();
  };
  const pieces = [];
  await assert.rejects(chat({ onDelta: (p) => pieces.push(p) }), (e) => e.kind === "interrupted" && e.internal.code === "stream_interrupted");
  assert.deepEqual(pieces, ["Ho"]);
});

test("streaming: la conexión se corta de golpe", async () => {
  scenario = (_req, res) => {
    sse(res, [delta("Ho")]);
    setTimeout(() => res.destroy(), 20);
  };
  await assert.rejects(chat({ onDelta() {} }), (e) => e instanceof ZeudinError && e.kind === "network");
});

for (const [status, code, kind, userStatus] of [[401, "invalid_api_key", "invalid_key", 503], [404, "model_not_found", "model_not_found", 503], [413, "too_large", "too_large", 413], [429, "rate_limited", "rate_limited", 503], [502, "stream_interrupted", "interrupted", 503], [503, "all_failed", "unavailable", 503]]) {
  test(`error ${status} ${code}: un solo pedido, mensaje sencillo y sin la clave`, async () => {
    let calls = 0;
    scenario = (_req, res) => {
      calls++;
      fail(res, status, code);
    };
    await assert.rejects(chat(), (e) => {
      assert.equal(e.kind, kind);
      assert.equal(e.statusCode, userStatus);
      assert.equal(e.details, undefined);
      assert.ok(!JSON.stringify(e.internal).includes(KEY));
      return true;
    });
    assert.equal(calls, 1);
  });
}

test("tiempo agotado, antes de responder y a mitad del streaming", async () => {
  scenario = () => {};
  await assert.rejects(chat({ timeoutMs: 80 }), (e) => e.kind === "timeout");
  scenario = (_req, res) => sse(res, [delta("a")]);
  await assert.rejects(chat({ timeoutMs: 120, onDelta() {} }), (e) => e.kind === "timeout");
});

test("respuesta vacía y redirección: se rechazan y la clave no viaja a otra dirección", async () => {
  scenario = ok("  ");
  await assert.rejects(chat(), (e) => e.kind === "empty");
  let calls = 0;
  scenario = (_req, res) => {
    calls++;
    res.writeHead(302, { Location: "/otra" }).end();
  };
  await assert.rejects(chat(), (e) => e.kind === "network");
  assert.equal(calls, 1);
});

test("audio: multipart con archivo, idioma y extensión según el formato", async () => {
  scenario = (_req, res) => res.writeHead(200, { "Content-Type": "application/json" }).end('{"text":" busco un panel "}');
  const { text } = await transcribe({ apiKey: KEY, baseUrl, audioBuffer: Buffer.from("x"), mimeType: "audio/mp4;codecs=mp4a" });
  assert.equal(text, "busco un panel");
  assert.equal(last.url, "/api/ai/v1/audio/transcriptions");
  assert.match(last.body.toString(), /filename="audio\.mp4"/);
  assert.match(last.body.toString(), /name="language"\r\n\r\nes/);
});

test("modelos de la clave", async () => {
  scenario = (_req, res) => res.writeHead(200, { "Content-Type": "application/json" }).end('{"data":[{"id":"zeudin-ai"},{"id":"zeudin-vision"}]}');
  assert.deepEqual(await listModels({ apiKey: KEY, baseUrl }), ["zeudin-ai", "zeudin-vision"]);
});

test("privacidad: tapa lo que no puede salir", () => {
  for (const [text, secret] of [
    ["mi tarjeta es 9225 1299 7845 1236", "9225 1299 7845 1236"],
    ["9225129978451236", "9225129978451236"],
    ["amex 378282246310005", "378282246310005"],
    ["cuenta bancaria: 0598 7700 1234", "0598 7700 1234"],
    ["IBAN ES9121000418450200051332", "ES9121000418450200051332"],
    ["mi contraseña es Habana2026!", "Habana2026!"],
    ['{"password":"abc12345"}', "abc12345"],
    [`clave ${KEY}`, KEY],
    ["carné 85061512345", "85061512345"],
    ["soy 85061512345", "85061512345"],
    ["pasaporte K123456", "K123456"],
    ["cvv 123", "123"],
    ["código de verificación 482913", "482913"],
  ]) assert.ok(!redactForAi(text).includes(secret), text);
});

test("privacidad: no estropea los datos normales", () => {
  for (const text of [
    "WhatsApp: +17865094576", "WhatsApp: 13052221234", '"telefono":"13052221234"', "wa.me/13052221234", "+53 5 2345678", "Panel de 625 W a 145.00 USD", "pedido Z-MRPQJECP del 2026-12-31",
    '{"cuentaCreadaEl":"2026-12-01T10:20:30.000Z","ventas":1250000}', "código de barras 7501031311309", "La contraseña es personal y debe tener mínimo 8 caracteres", "La cuenta se crea en 5 minutos",
    "precios 1000, 2000, 3000 y 4000", "Identidad verificada el 2026-12-31", "cmrdnjaxq0001abcd1234efgh",
  ]) assert.equal(redactForAi(text), text);
});
