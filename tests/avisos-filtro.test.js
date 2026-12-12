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
    { clave: "alerta:1", tipo: "alerta", fuentes: ["El Heraldo"], texto: "t" },       // 6 + 1 = 7 → sí
    { clave: "alerta:2", tipo: "alerta", fuentes: ["Flipr.news"], texto: "t" },       // 7 − 1 = 6 → no
    { clave: "caliente:3", tipo: "caliente", fuentes: ["El Once", "UNO Entre Ríos", "Análisis"], texto: "t" }, // 7 + 0 + 1 = 8 → sí, primero
    { clave: "alerta:4", tipo: "alerta", fuentes: ["El Heraldo"], texto: "t" }        // repetida → no
  ];
  const { enviar, filas } = av.decidir(c, [s(6), s(7), s(7), s(9, true)], NOW, null);
  assert.deepEqual(enviar.map(x => x.clave), ["caliente:3", "alerta:1"]);
  assert.deepEqual(filas.map(f => f.puntaje), [7, 6, 8, 10]);
  assert.match(filas[1].motivo, /puntaje bajo/);
  assert.match(filas[3].motivo, /repetida/);
});

test("decidir: como máximo un aviso cada 30 minutos, salvo lo muy urgente", () => {
  const c = [{ clave: "alerta:1", tipo: "alerta", fuentes: ["El Once"], texto: "t" }];
  assert.equal(av.decidir(c, [s(8)], NOW, hace(10)).enviar.length, 0);
  assert.match(av.decidir(c, [s(8)], NOW, hace(10)).filas[0].motivo, /espera/);
  assert.equal(av.decidir(c, [s(9)], NOW, hace(10)).enviar.length, 1);
  assert.equal(av.decidir(c, [s(8)], NOW, hace(40)).enviar.length, 1);
});

test("decidir: de noche solo avisa desde 9", () => {
  const noche = Date.parse("2026-12-12T06:00:00Z"); // 3 h local
  const c = [{ clave: "alerta:1", tipo: "alerta", fuentes: ["El Once"], texto: "t" }];
  assert.ok(av.esNoche(noche));
  assert.equal(av.decidir(c, [s(8)], noche, null).enviar.length, 0);
  assert.match(av.decidir(c, [s(8)], noche, null).filas[0].motivo, /de noche/);
  assert.equal(av.decidir(c, [s(9)], noche, null).enviar.length, 1);
});

test("decidir: sin el texto de la nota no avisa, aunque el puntaje sea alto", () => {
  const c = [{ clave: "senal:1", tipo: "senal", fuentes: ["El Heraldo"], texto: "" }];
  const r = av.decidir(c, [null], NOW, null);
  assert.equal(r.enviar.length, 0);
  assert.match(r.filas[0].motivo, /sin nota para leer/);
});

test("candidatos de temas usan el titular original y la nota que se puede leer", () => {
  const [c] = av.armarCandidatos({ senales: [{ id: 8, titulo: "Choque en el Hospital de Concordia", primera_fuente: "El Pueblo", primer_visto: hace(5),
    titulares: [{ titulo: "Choque en el Hospital", fuente: "El Pueblo", ciudad: "Salto (UY)", link: "https://elpueblodigital.uy/choque/", publicado: hace(5) }] }] }, NOW);
  assert.equal(c.titulo, "Choque en el Hospital");
  assert.deepEqual(c.nota, { titulo: "Choque en el Hospital", fuente: "El Pueblo", ciudad: "Salto (UY)", link: "https://elpueblodigital.uy/choque/" });
  const aviso = av.armarAviso([c]);
  assert.equal(aviso.url, "/?pagina=agenda&tema=8");
  assert.equal(aviso.texto, "Choque en el Hospital (El Pueblo, Salto (UY))");
  assert.equal(av.esLeible("https://news.google.com/rss/articles/CBMi?oc=5"), false);
  assert.equal(av.esLeible("https://elonce.com/nota"), true);
});

test("extraerTexto toma los párrafos de la nota y deja afuera menús y scripts", () => {
  const html = `<html><head><meta property="og:description" content="Resumen corto"><script>var p="<p>no</p>";</script></head><body>
    <nav><p>Inicio · Policiales · Deportes · Contacto · Seguinos en redes sociales ahora</p></nav>
    <p>Dos jóvenes resultaron heridas este mediodía en un choque frente al hospital, según informó la policía local.</p>
    <p>Además, una médica fue agredida en la guardia por un familiar de una de las heridas &amp; fue asistida.</p></body></html>`;
  const t = av.extraerTexto(html);
  assert.match(t, /^Dos jóvenes resultaron heridas/);
  assert.match(t, /heridas & fue asistida/);
  assert.doesNotMatch(t, /Inicio|var p/);
  assert.equal(av.extraerTexto(`<meta name="description" content="${"Texto de la descripción de la nota del medio. ".repeat(3)}">`).startsWith("Texto de la descripción"), true);
  assert.equal(av.extraerTexto("<p>corto</p>"), "");
});

test("parseScores: ignora números fuera de la lista y acota el puntaje", () => {
  const r = av.parseScores({ notas: [{ n: 0, puntaje: 14, repetida: false, motivo: "x" }, { n: 5, puntaje: 9 }, { n: 1, puntaje: -2, repetida: true, motivo: "y" }] }, 3);
  assert.deepEqual(r.map(x => x && x.puntaje), [10, 0, null]);
  assert.equal(r[1].repetida, true);
});

test("el prompt lista las notas y los avisos recientes", () => {
  const p = av.buildScorePrompt([
    { tipo: "caliente", titulo: "Corte de ruta 14", fuentes: ["El Once", "UNO Entre Ríos", "Análisis"], nota: { titulo: "Cortan la ruta 14", fuente: "El Once", ciudad: "Paraná" }, texto: "Vecinos cortan la ruta 14 en el acceso a Concordia." },
    { tipo: "alerta", titulo: "Algo", fuentes: ["X"], texto: "" }
  ], ["Incendio en Pellegrini"]);
  assert.match(p, /N0: \[tema caliente: 3 medios\] Titular de El Once, Paraná: "Cortan la ruta 14"\n    Texto de la nota: Vecinos cortan la ruta 14/);
  assert.match(p, /N1: Titular de X: "Algo"\n    Texto de la nota: \(no se pudo leer\)/);
  assert.match(p, /No supongas el lugar/);
  assert.match(p, /- Incendio en Pellegrini/);
});

function corrida(t, { alertaPublicada, puntaje, link = "https://m.com/1" }) {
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
    if (url === "https://m.com/1") return new Response("<p>Aguas de Concordia anunció un corte de agua por una rotura en el acueducto principal que afecta a toda la ciudad.</p>");
    if (!url.includes("supabase")) return new Response(`<rss><channel><item><title>Corte de agua en Concordia</title><link>https://m.com/1</link><pubDate>${new Date(alertaPublicada).toUTCString()}</pubDate></item></channel></rss>`);
    if (url.includes("/keywords")) return new Response(JSON.stringify([{ palabra: "Concordia" }]));
    if (metodo === "POST" && url.includes("/alertas")) return new Response(JSON.stringify([{ id: 5, titulo: "Corte de agua en Concordia", fuente: "El Heraldo", link, keyword: "Concordia", publicado: alertaPublicada }]));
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

test("una alerta de Google Noticias sin nota para leer no va a la IA ni avisa", async (t) => {
  const ahora = Date.now();
  const ll = corrida(t, { alertaPublicada: new Date(ahora - 5 * 60e3).toISOString(), puntaje: 10, link: "https://news.google.com/rss/articles/CBMi?oc=5" });
  const { runRecolector } = require("../netlify/lib/agenda-run");
  const r = await runRecolector(ahora, { ig: false, clasificar: false });
  assert.equal(r.push.enviados, 0);
  assert.equal(ll.filter(l => l.url.startsWith("https://api.anthropic.com")).length, 0);
  const fila = JSON.parse(ll.find(l => l.metodo === "POST" && l.url.includes("/avisos")).body)[0];
  assert.equal(fila.enviado, false);
  assert.match(fila.motivo, /sin nota para leer/);
});
