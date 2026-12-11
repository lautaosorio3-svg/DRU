const test = require("node:test");
const assert = require("node:assert/strict");
const { conContinuacion, AVISO_CORTE, MAX_CONTINUACIONES } = require("../ia-continuar");

const resp = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json" } });
const msg = (text, stop_reason) => ({ content: [{ type: "text", text }], stop_reason });
const post = (body) => ({ method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

function fetchFalso(respuestas) {
  const llamadas = [];
  const f = async (url, init) => { llamadas.push({ url, body: JSON.parse(init.body) }); return resp(respuestas.shift()); };
  return { f, llamadas };
}

test("respuesta completa: pasa sin cambios y con una sola llamada", async () => {
  const { f, llamadas } = fetchFalso([msg("Nota entera.", "end_turn")]);
  const data = await (await conContinuacion(f)("/.netlify/functions/ai", post({ messages: [{ role: "user", content: "x" }] }))).json();
  assert.equal(llamadas.length, 1);
  assert.equal(data.content[0].text, "Nota entera.");
});

test("respuesta cortada: pide la continuación y une el texto", async () => {
  const { f, llamadas } = fetchFalso([msg("Primera parte ", "max_tokens"), msg("y final.", "end_turn")]);
  const data = await (await conContinuacion(f)("/.netlify/functions/ai", post({ model: "m", max_tokens: 2000, messages: [{ role: "user", content: "Escribí" }] }))).json();
  assert.equal(data.content[0].text, "Primera parte y final.");
  assert.equal(data.stop_reason, "end_turn");
  const seg = llamadas[1].body;
  assert.equal(seg.model, "m");
  assert.deepEqual(seg.messages.slice(0, 2), [{ role: "user", content: "Escribí" }, { role: "assistant", content: "Primera parte" }]);
  assert.equal(seg.messages[2].role, "user");
});

test("si sigue cortada después de los reintentos, lo avisa", async () => {
  const cortes = Array.from({ length: MAX_CONTINUACIONES + 1 }, (_, i) => msg("p" + i, "max_tokens"));
  const { f, llamadas } = fetchFalso(cortes);
  const data = await (await conContinuacion(f)("/.netlify/functions/openai", post({ messages: [] }))).json();
  assert.equal(llamadas.length, MAX_CONTINUACIONES + 1);
  assert.ok(data.content[0].text.endsWith(AVISO_CORTE));
});

test("si falla la continuación, devuelve lo que hay con el aviso", async () => {
  const { f } = fetchFalso([msg("Parte", "max_tokens"), { error: "timeout" }]);
  const data = await (await conContinuacion(f)("/.netlify/functions/ai", post({ messages: [] }))).json();
  assert.equal(data.content[0].text, "Parte" + AVISO_CORTE);
});

test("con herramientas o en otras rutas no toca nada", async () => {
  const { f, llamadas } = fetchFalso([msg("a", "max_tokens"), msg("b", "max_tokens")]);
  const g = conContinuacion(f);
  assert.equal((await (await g("/.netlify/functions/ai", post({ tools: [{ name: "web_search" }], messages: [] }))).json()).content[0].text, "a");
  assert.equal((await (await g("/.netlify/functions/db", post({}))).json()).content[0].text, "b");
  assert.equal(llamadas.length, 2);
});
