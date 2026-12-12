const test = require("node:test");
const assert = require("node:assert/strict");
const av = require("../netlify/lib/avisos-core");

// 15 h local (18 UTC), fuera del horario de noche.
const NOW = Date.parse("2026-12-12T18:00:00Z");
const hace = (min) => new Date(NOW - min * 60e3).toISOString();
const alerta = (id, x = {}) => ({ id, titulo: "Titular " + id, fuente: "El Heraldo", keyword: "Concordia", publicado: hace(10), ...x });
const s = (puntaje, repetida = false) => ({ puntaje, repetida, motivo: "" });

test("ranking de medios: locales nivel 1, provinciales 2, el resto 3", () => {
  assert.equal(av.nivelMedio("El Heraldo (IG)"), 1);
  assert.equal(av.nivelMedio("Diario Junio"), 1);
  assert.equal(av.nivelMedio("El Once"), 2);
  assert.equal(av.nivelMedio("Flipr.news"), 3);
  assert.equal(av.nivelMedio("La Nación"), 3);
});

test("candidatos: descarta notas de más de 1 hora y lo ya evaluado", () => {
  const c = av.armarCandidatos({
    alertas: [alerta(1), alerta(2, { publicado: hace(av.FRESCURA_MIN + 5) }), alerta(3)],
    calientes: [{ id: 7, titulo: "Corte de ruta", titulares: [{ fuente: "El Once", publicado: hace(5) }, { fuente: "UNO Entre Ríos", publicado: hace(20) }, { fuente: "DRU", es_dru: true, publicado: hace(1) }] }],
    senales: [{ id: 8, titulo: "Incendio", primera_fuente: "Concordia 24 Noticias (IG)", primer_visto: hace(70) }]
  }, NOW, new Set(["alerta:3"]));
  assert.deepEqual(c.map(x => x.clave), ["alerta:1", "caliente:7"]);
  assert.deepEqual(c[1].fuentes, ["El Once", "UNO Entre Ríos"]);
});

test("decidir: avisa desde 7, con ajuste por medio y por tema caliente", () => {
  const c = [
    { clave: "alerta:1", tipo: "alerta", fuentes: ["El Heraldo"] },       // 6 + 1 = 7 → sí
    { clave: "alerta:2", tipo: "alerta", fuentes: ["Flipr.news"] },       // 7 − 1 = 6 → no
    { clave: "caliente:3", tipo: "caliente", fuentes: ["El Once", "UNO Entre Ríos", "Análisis"] }, // 7 + 0 + 1 = 8 → sí, primero
    { clave: "alerta:4", tipo: "alerta", fuentes: ["El Heraldo"] }        // repetida → no
  ];
  const { enviar, filas } = av.decidir(c, [s(6), s(7), s(7), s(9, true)], NOW, null);
  assert.deepEqual(enviar.map(x => x.clave), ["caliente:3", "alerta:1"]);
  assert.deepEqual(filas.map(f => f.puntaje), [7, 6, 8, 10]);
  assert.match(filas[1].motivo, /puntaje bajo/);
  assert.match(filas[3].motivo, /repetida/);
});

test("decidir: como máximo un aviso cada 30 minutos, salvo lo muy urgente", () => {
  const c = [{ clave: "alerta:1", tipo: "alerta", fuentes: ["El Once"] }];
  assert.equal(av.decidir(c, [s(8)], NOW, hace(10)).enviar.length, 0);
  assert.match(av.decidir(c, [s(8)], NOW, hace(10)).filas[0].motivo, /espera/);
  assert.equal(av.decidir(c, [s(9)], NOW, hace(10)).enviar.length, 1);
  assert.equal(av.decidir(c, [s(8)], NOW, hace(40)).enviar.length, 1);
});

test("decidir: de noche solo avisa desde 9", () => {
  const noche = Date.parse("2026-12-12T06:00:00Z"); // 3 h local
  const c = [{ clave: "alerta:1", tipo: "alerta", fuentes: ["El Once"] }];
  assert.ok(av.esNoche(noche));
  assert.equal(av.decidir(c, [s(8)], noche, null).enviar.length, 0);
  assert.match(av.decidir(c, [s(8)], noche, null).filas[0].motivo, /de noche/);
  assert.equal(av.decidir(c, [s(9)], noche, null).enviar.length, 1);
});

test("parseScores: ignora números fuera de la lista y acota el puntaje", () => {
  const r = av.parseScores({ notas: [{ n: 0, puntaje: 14, repetida: false, motivo: "x" }, { n: 5, puntaje: 9 }, { n: 1, puntaje: -2, repetida: true, motivo: "y" }] }, 3);
  assert.deepEqual(r.map(x => x && x.puntaje), [10, 0, null]);
  assert.equal(r[1].repetida, true);
});

test("el prompt lista las notas y los avisos recientes", () => {
  const p = av.buildScorePrompt([{ tipo: "caliente", titulo: "Corte de ruta 14", fuentes: ["El Once", "UNO Entre Ríos", "Análisis"] }], ["Incendio en Pellegrini"]);
  assert.match(p, /N0: Corte de ruta 14 \(El Once, UNO Entre Ríos, Análisis\) \[tema caliente: 3 medios\]/);
  assert.match(p, /- Incendio en Pellegrini/);
});

function corrida(t, { alertaPublicada, puntaje }) {
  process.env.SUPABASE_URL = "https://x.supabase.co";
  process.env.SUPABASE_SERVICE_KEY = "k";
  process.env.VAPID_PUBLIC_KEY = "pub";
  process.env.VAPID_PRIVATE_KEY = "priv";
  process.env.ANTHROPIC_API_KEY = "k";
  t.after(() => { for (const k of ["VAPID_PUBLIC_KEY", "VAPID_PRIVATE_KEY", "ANTHROPIC_API_KEY"]) delete process.env[k]; });
  const ll = [];
  t.mock.method(globalThis, "fetch", async (url, opts = {}) => {
    const metodo = opts.method || "GET";
    ll.push({ url, metodo, body: opts.body });
    if (url.startsWith("https://api.anthropic.com")) return new Response(JSON.stringify({ content: [{ type: "tool_use", input: { notas: [{ n: 0, puntaje, repetida: false, motivo: "m" }] } }] }));
    if (!url.includes("supabase")) return new Response(`<rss><channel><item><title>Corte de agua en Concordia</title><link>https://m.com/1</link><pubDate>${new Date(alertaPublicada).toUTCString()}</pubDate></item></channel></rss>`);
    if (url.includes("/keywords")) return new Response(JSON.stringify([{ palabra: "Concordia" }]));
    if (metodo === "POST" && url.includes("/alertas")) return new Response(JSON.stringify([{ id: 5, titulo: "Corte de agua en Concordia", fuente: "El Heraldo", keyword: "Concordia", publicado: alertaPublicada }]));
    if (metodo !== "GET") return new Response("");
    if (url.includes("/push_suscripciones")) return new Response(JSON.stringify([{ id: 1, endpoint: "https://push.example/1", p256dh: "a", auth: "b" }]));
    return new Response("[]");
  });
  return ll;
}

test("la corrida avisa una alerta nueva que pasa el umbral y la registra", async (t) => {
  const ahora = Date.now();
  const ll = corrida(t, { alertaPublicada: new Date(ahora - 5 * 60e3).toISOString(), puntaje: 8 });
  const { runRecolector } = require("../netlify/lib/agenda-run");
  const r = await runRecolector(ahora, { ig: false, clasificar: false });
  assert.equal(r.alertas, 1);
  assert.equal(r.push.enviados, 1);
  const fila = JSON.parse(ll.find(l => l.metodo === "POST" && l.url.includes("/avisos")).body)[0];
  assert.equal(fila.clave, "alerta:5");
  assert.equal(fila.enviado, true);
  assert.equal(fila.puntaje, 9);
});

test("la corrida no consulta a la IA ni avisa una alerta vieja", async (t) => {
  const ahora = Date.now();
  const ll = corrida(t, { alertaPublicada: new Date(ahora - 3 * 3600e3).toISOString(), puntaje: 10 });
  const { runRecolector } = require("../netlify/lib/agenda-run");
  const r = await runRecolector(ahora, { ig: false, clasificar: false });
  assert.equal(r.alertas, 1);
  assert.equal(r.push.enviados, 0);
  assert.equal(ll.filter(l => l.url.startsWith("https://api.anthropic.com")).length, 0);
  assert.equal(ll.filter(l => l.url.includes("/avisos")).length, 1); // solo la lectura del registro
});

test("con puntaje bajo registra la alerta como no enviada", async (t) => {
  const ahora = Date.now();
  const ll = corrida(t, { alertaPublicada: new Date(ahora - 5 * 60e3).toISOString(), puntaje: 4 });
  const { runRecolector } = require("../netlify/lib/agenda-run");
  const r = await runRecolector(ahora, { ig: false, clasificar: false });
  assert.equal(r.push.enviados, 0);
  const fila = JSON.parse(ll.find(l => l.metodo === "POST" && l.url.includes("/avisos")).body)[0];
  assert.equal(fila.enviado, false);
});
