const test = require("node:test");
const assert = require("node:assert/strict");

function cargar() {
  delete require.cache[require.resolve("../netlify/functions/transcribir.js")];
  return require("../netlify/functions/transcribir.js");
}
const evento = (bytes, extra = {}) => ({
  httpMethod: "POST",
  headers: { "content-type": "audio/ogg" },
  body: Buffer.from(bytes).toString("base64"),
  isBase64Encoded: true,
  ...extra
});

test("manda el tramo a Whisper con la clave del servidor y devuelve solo el texto", async () => {
  process.env.OPENAI_API_KEY = "sk-prueba";
  const llamadas = [];
  global.fetch = async (url, opts) => {
    llamadas.push({ url, opts });
    return { ok: true, status: 200, json: async () => ({ text: "Hola, ¿cómo andás?" }) };
  };
  const r = await cargar().handler(evento([1, 2, 3, 4]));
  assert.equal(r.statusCode, 200);
  assert.deepEqual(JSON.parse(r.body), { texto: "Hola, ¿cómo andás?" });
  assert.equal(llamadas.length, 1);
  assert.equal(llamadas[0].url, "https://api.openai.com/v1/audio/transcriptions");
  assert.equal(llamadas[0].opts.headers.Authorization, "Bearer sk-prueba");
  const form = llamadas[0].opts.body;
  assert.equal(form.get("model"), "whisper-1");
  assert.equal(form.get("language"), "es");
  const archivo = form.get("file");
  assert.equal(archivo.size, 4);
  assert.equal(archivo.name, "tramo.ogg");
  assert.ok(!r.body.includes("sk-prueba"), "la clave nunca vuelve al navegador");
});

test("usa la extensión según el tipo de audio (m4a para AAC)", async () => {
  process.env.OPENAI_API_KEY = "sk-prueba";
  let nombre;
  global.fetch = async (url, opts) => { nombre = opts.body.get("file").name; return { ok: true, status: 200, json: async () => ({ text: "x" }) }; };
  await cargar().handler(evento([1], { headers: { "content-type": "audio/mp4" } }));
  assert.equal(nombre, "tramo.m4a");
});

test("rechaza GET, cuerpos vacíos y tramos de más de 5 MB", async () => {
  process.env.OPENAI_API_KEY = "sk-prueba";
  global.fetch = async () => { throw new Error("no debería llamar a OpenAI"); };
  const h = cargar().handler;
  assert.equal((await h({ httpMethod: "GET" })).statusCode, 405);
  assert.equal((await h(evento([]))).statusCode, 400);
  assert.equal((await h(evento(new Uint8Array(5 * 1024 * 1024 + 1)))).statusCode, 413);
});

test("si OpenAI falla, devuelve su mensaje de error sin la clave", async () => {
  process.env.OPENAI_API_KEY = "sk-prueba";
  global.fetch = async () => ({ ok: false, status: 429, json: async () => ({ error: { message: "Rate limit" } }) });
  const r = await cargar().handler(evento([1, 2]));
  assert.equal(r.statusCode, 502);
  assert.match(JSON.parse(r.body).error, /Rate limit/);
  assert.ok(!r.body.includes("sk-prueba"));
});
