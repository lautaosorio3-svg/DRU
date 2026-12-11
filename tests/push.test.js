const test = require("node:test");
const assert = require("node:assert/strict");
const webpush = require("web-push");
const { enviarPush } = require("../netlify/lib/push");
const fn = require("../netlify/functions/push-suscripcion");

const VAPID = webpush.generateVAPIDKeys();
function entorno(conVapid = true) {
  process.env.SUPABASE_URL = "https://x.supabase.co";
  process.env.SUPABASE_SERVICE_KEY = "k";
  if (conVapid) { process.env.VAPID_PUBLIC_KEY = VAPID.publicKey; process.env.VAPID_PRIVATE_KEY = VAPID.privateKey; }
  else { delete process.env.VAPID_PUBLIC_KEY; delete process.env.VAPID_PRIVATE_KEY; }
}
const subs = [
  { id: 1, endpoint: "https://fcm.googleapis.com/fcm/send/a", p256dh: "p", auth: "a" },
  { id: 2, endpoint: "https://web.push.apple.com/b", p256dh: "p", auth: "a" }
];

test("sin claves VAPID no manda nada", async (t) => {
  entorno(false);
  const f = t.mock.method(globalThis, "fetch", async () => new Response("[]"));
  const r = await enviarPush({ titulo: "x", texto: "y" });
  assert.equal(r.sent, false);
  assert.match(r.reason, /VAPID/);
  assert.equal(f.mock.callCount(), 0);
});

test("manda a cada dispositivo y borra los que se dieron de baja", async (t) => {
  entorno(true);
  const llamadas = [];
  t.mock.method(globalThis, "fetch", async (url, opts = {}) => {
    llamadas.push({ url, metodo: opts.method || "GET" });
    return new Response(JSON.stringify(subs));
  });
  const cargas = [];
  t.mock.method(webpush, "sendNotification", async (sub, carga) => {
    cargas.push(JSON.parse(carga));
    if (sub.endpoint.includes("apple")) { const e = new Error("gone"); e.statusCode = 410; throw e; }
  });
  const r = await enviarPush({ titulo: "Alerta: Concordia", texto: "Titular", tag: "dru-alerta" });
  assert.equal(r.sent, true);
  assert.equal(r.enviados, 1);
  assert.equal(cargas[0].titulo, "Alerta: Concordia");
  const borrado = llamadas.find(l => l.metodo === "DELETE");
  assert.ok(borrado && borrado.url.includes("id=in.(2)"));
});

test("sin dispositivos avisa el motivo", async (t) => {
  entorno(true);
  t.mock.method(globalThis, "fetch", async () => new Response("[]"));
  const r = await enviarPush({ titulo: "x", texto: "y" });
  assert.equal(r.sent, false);
  assert.match(r.reason, /Nadie/);
});

test("solo acepta endpoints de servicios push conocidos", () => {
  assert.equal(fn.endpointValido("https://fcm.googleapis.com/fcm/send/abc"), true);
  assert.equal(fn.endpointValido("https://web.push.apple.com/QAB"), true);
  assert.equal(fn.endpointValido("https://updates.push.services.mozilla.com/wpush/v2/x"), true);
  assert.equal(fn.endpointValido("https://evil.com/fcm.googleapis.com"), false);
  assert.equal(fn.endpointValido("http://fcm.googleapis.com/x"), false);
  assert.equal(fn.endpointValido("no es url"), false);
});

test("alta guarda el dispositivo en push_suscripciones", async (t) => {
  entorno(true);
  const llamadas = [];
  t.mock.method(globalThis, "fetch", async (url, opts = {}) => { llamadas.push({ url, opts }); return new Response(""); });
  const sub = { endpoint: "https://fcm.googleapis.com/fcm/send/abc", keys: { p256dh: "P", auth: "A" } };
  const r = await fn.handler({ httpMethod: "POST", body: JSON.stringify({ action: "alta", subscription: sub, autor: "Lautaro" }) });
  assert.equal(r.statusCode, 200);
  assert.ok(llamadas[0].url.includes("/push_suscripciones?on_conflict=endpoint"));
  assert.equal(JSON.parse(llamadas[0].opts.body).autor, "Lautaro");
});

test("GET devuelve la clave pública", async () => {
  entorno(true);
  const r = await fn.handler({ httpMethod: "GET" });
  assert.equal(JSON.parse(r.body).publicKey, VAPID.publicKey);
});
