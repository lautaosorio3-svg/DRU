const test = require("node:test");
const assert = require("node:assert/strict");
const core = require("../netlify/lib/agenda-core");

const NOW = Date.parse("2026-12-12T15:00:00Z");
const hace = (min) => new Date(NOW - min * 60e3).toISOString();
const tema = (x) => ({ id: 1, titulo: "Incendio en el barrio La Bianca", alcance: "local", urgente: true, caliente: false, cubierto_dru: false, aviso_enviado: false, primer_visto: hace(10), primera_fuente: "Concordia 24 Noticias (IG)", ...x });

test("primera señal: tema local urgente de un solo medio, reciente y sin DRU", () => {
  assert.deepEqual(core.temasPrimeraSenal([tema()], NOW).map(t => t.id), [1]);
});

test("primera señal: no avisa lo que no es local, urgente, reciente o ya avisado", () => {
  const casos = [
    tema({ alcance: "provincial" }), tema({ alcance: "nacional" }), tema({ urgente: false }),
    tema({ cubierto_dru: true }), tema({ aviso_enviado: true }), tema({ caliente: true }),
    tema({ primer_visto: hace(core.SENAL_MIN + 5) })
  ];
  assert.deepEqual(core.temasPrimeraSenal(casos, NOW), []);
});

test("primera señal: como mucho 3 por corrida, los más nuevos primero", () => {
  const varios = [5, 40, 15, 25, 60].map((m, i) => tema({ id: i + 1, primer_visto: hace(m) }));
  assert.deepEqual(core.temasPrimeraSenal(varios, NOW).map(t => t.id), [1, 3, 4]);
});

test("la clasificación marca urgente en temas nuevos y en activos", () => {
  const r = core.parseClassification({ grupos: [
    { tema_id: null, titulo: "Corte de agua en el centro", categoria: "clima y servicios", alcance: "local", urgente: true, titulares: ["T0"] },
    { tema_id: 7, titulo: "Temporal en Entre Ríos", categoria: "clima y servicios", alcance: "provincial", urgente: true, titulares: ["T1"] },
    { tema_id: null, titulo: "Acto escolar", categoria: "educación", alcance: "local", urgente: false, titulares: ["T2"] }
  ] }, 3, [{ id: 7, titulo: "Temporal en Entre Ríos" }]);
  assert.deepEqual(r.nuevos.map(n => n.urgente), [true, false]);
  assert.deepEqual(r.urgentes, [7]);
  assert.ok(core.CLASSIFY_TOOL.input_schema.properties.grupos.items.required.includes("urgente"));
  assert.match(core.buildClassifyPrompt([], []), /Urgente/);
});

test("computeAgenda pasa la marca urgente del tema", () => {
  const ag = core.computeAgenda(
    [{ tema_id: 1, titulo: "x", fuente: "El Heraldo", publicado: hace(5), es_dru: false }],
    [{ id: 1, titulo: "Incendio", categoria: "policiales", alcance: "local", urgente: true }], NOW, 2);
  assert.equal(ag[0].urgente, true);
});

const GN_XML = `<rss><channel>
<item><title>Choque en la ruta 14 cerca de Concordia - Página Política</title><link>https://news.google.com/rss/articles/abc?oc=5</link><pubDate>Sat, 12 Dec 2026 14:40:00 GMT</pubDate><source url="https://www.paginapolitica.com.ar">Página Política</source></item>
<item><title>Nota de un medio que ya leemos - El Heraldo</title><link>https://news.google.com/rss/articles/def</link><pubDate>Sat, 12 Dec 2026 14:30:00 GMT</pubDate><source url="https://www.elheraldo.com.ar">El Heraldo</source></item>
<item><title>Otra de un medio leído por dominio - Diario Junio</title><link>https://news.google.com/rss/articles/ghi</link><pubDate>Sat, 12 Dec 2026 14:20:00 GMT</pubDate><source url="https://www.diariojunio.com.ar">Diario JUNIO</source></item>
<item><title>Sin fecha - Otro</title><link>https://news.google.com/rss/articles/jkl</link><source url="https://otro.com">Otro</source></item>
</channel></rss>`;

test("Google Noticias: saca el medio del título y descarta los que ya leemos", () => {
  const items = core.parseGoogleNews(GN_XML, { city: "Concordia" }, { dominios: ["diariojunio.com.ar"], nombres: ["El Heraldo"] });
  assert.deepEqual(items, [{ source: "Página Política", city: "Concordia", title: "Choque en la ruta 14 cerca de Concordia", link: "https://news.google.com/rss/articles/abc?oc=5", date: "2026-12-12T14:40:00.000Z" }]);
});

test("planCorrida: Instagram y la IA cada 15 minutos, lo demás cada 5", () => {
  const { planCorrida } = require("../netlify/lib/agenda-run");
  const en = (min) => planCorrida(Date.parse(`2026-12-12T15:${String(min).padStart(2, "0")}:10Z`));
  assert.deepEqual(en(0), { ig: true, clasificar: true });
  assert.deepEqual(en(5), { ig: false, clasificar: false });
  assert.deepEqual(en(10), { ig: false, clasificar: false });
  assert.deepEqual(en(30), { ig: true, clasificar: true });
});

test("checkAlertas con titulares dados no vuelve a leer las fuentes", async (t) => {
  process.env.SUPABASE_URL = "https://x.supabase.co";
  process.env.SUPABASE_SERVICE_KEY = "k";
  const urls = [];
  let insertadas = [];
  t.mock.method(globalThis, "fetch", async (url, opts = {}) => {
    urls.push(url);
    if (url.includes("/keywords")) return new Response(JSON.stringify([{ palabra: "Salto Grande" }]));
    if (url.includes("/alertas")) { insertadas = JSON.parse(opts.body); return new Response("[]"); }
    throw new Error("no debería leer " + url);
  });
  const { checkAlertas } = require("../netlify/functions/rss-trends");
  await checkAlertas(24, [
    { source: "Salto Grande (IG)", city: "Concordia", title: "Salto Grande abre compuertas", link: "https://www.instagram.com/p/1/", date: new Date().toISOString() },
    { source: "X", city: "Y", title: "Salto Grande vieja", link: "https://m.com/viejo", date: new Date(Date.now() - 30 * 3600e3).toISOString() }
  ]);
  assert.equal(urls.length, 2);
  assert.deepEqual(insertadas.map(a => a.fuente), ["Salto Grande (IG)"]);
});

function simularCorrida(t, { temas, titulares }) {
  process.env.SUPABASE_URL = "https://x.supabase.co";
  process.env.SUPABASE_SERVICE_KEY = "k";
  process.env.VAPID_PUBLIC_KEY = "pub";
  process.env.VAPID_PRIVATE_KEY = "priv";
  process.env.ANTHROPIC_API_KEY = "k";
  t.after(() => { delete process.env.VAPID_PUBLIC_KEY; delete process.env.VAPID_PRIVATE_KEY; delete process.env.ANTHROPIC_API_KEY; });
  const ll = [];
  t.mock.method(globalThis, "fetch", async (url, opts = {}) => {
    const metodo = opts.method || "GET";
    ll.push({ url, metodo, body: opts.body });
    if (url.startsWith("https://api.anthropic.com")) {
      return new Response(JSON.stringify({ content: [{ type: "tool_use", name: "puntuar_avisos", input: { notas: [{ n: 0, puntaje: 8, repetida: false, motivo: "incendio en curso" }] } }] }));
    }
    if (!url.includes("supabase")) return new Response("<rss></rss>");
    if (metodo !== "GET") return new Response("");
    if (url.includes("/push_suscripciones")) return new Response(JSON.stringify([{ endpoint: "https://push.example/1", p256dh: "a", auth: "b" }]));
    if (url.includes("/agenda_titulares?select=tema_id")) return new Response(JSON.stringify(titulares));
    if (url.includes("/agenda_titulares?select=link,texto")) return new Response(JSON.stringify(titulares.map(x => ({ link: x.link, texto: "Una vivienda de calle Pellegrini se incendió esta tarde y los bomberos trabajan en el lugar para controlar el fuego." }))));
    if (url.includes("/agenda_temas?select=id,titulo,categoria,alcance,urgente,aviso_enviado")) return new Response(JSON.stringify(temas));
    return new Response("[]");
  });
  return ll;
}

test("la corrida manda la primera señal y marca el tema como avisado", async (t) => {
  const ahora = Date.now();
  const ll = simularCorrida(t, {
    temas: [{ id: 9, titulo: "Incendio en una vivienda de calle Pellegrini", categoria: "policiales", alcance: "local", urgente: true, aviso_enviado: false }],
    titulares: [{ tema_id: 9, titulo: "Se incendia una casa en Pellegrini", fuente: "Concordia 24 Noticias (IG)", ciudad: "Concordia", link: "https://www.instagram.com/p/9/", publicado: new Date(ahora - 8 * 60e3).toISOString(), es_dru: false }]
  });
  const { runRecolector } = require("../netlify/lib/agenda-run");
  const r = await runRecolector(ahora, { ig: false, clasificar: false });
  assert.equal(r.senales, 1);
  const marca = ll.find(l => l.metodo === "PATCH" && l.url.includes("/agenda_temas?id=in.(9)"));
  assert.ok(marca);
  assert.deepEqual(JSON.parse(marca.body), { aviso_enviado: true });
  const registro = JSON.parse(ll.find(l => l.metodo === "POST" && l.url.includes("/avisos")).body);
  assert.equal(registro[0].clave, "senal:9");
  assert.equal(registro[0].enviado, true);
  assert.equal(ll.filter(l => l.url.startsWith("https://graph.facebook.com")).length, 0);
});

test("Google Noticias no duplica El Heraldo (feed en otro dominio)", () => {
  const xml = `<rss><channel><item><title>Corte de agua - El Heraldo</title><link>https://news.google.com/x</link><pubDate>${new Date().toUTCString()}</pubDate><source url="https://www.elheraldo.com.ar">elheraldo.com.ar</source></item></channel></rss>`;
  const core = require("../netlify/lib/agenda-core");
  assert.strictEqual(core.parseGoogleNews(xml, { source: "Google Noticias", city: "Concordia" }, { dominios: ["elheraldo.com.ar"], nombres: [] }).length, 0);
});

test("la corrida con IA llama a la clasificación y crea el tema", async (t) => {
  const ahora = Date.now();
  process.env.ANTHROPIC_API_KEY = "k";
  t.after(() => { delete process.env.ANTHROPIC_API_KEY; });
  const pendiente = { id: 41, titulo: "Corte de luz en barrio La Bianca", fuente: "Concordia Hoy", publicado: new Date(ahora - 5 * 60e3).toISOString() };
  const ll = [];
  t.mock.method(globalThis, "fetch", async (url, opts = {}) => {
    const metodo = opts.method || "GET";
    ll.push({ url, metodo, body: opts.body });
    if (url.startsWith("https://api.anthropic.com")) {
      return new Response(JSON.stringify({ content: [{ type: "tool_use", name: "agrupar_titulares", input: { grupos: [{ titulares: ["T0"], titulo: "Corte de luz en La Bianca", categoria: "sociedad", alcance: "local", urgente: true }] } }] }));
    }
    if (!url.includes("supabase")) return new Response("<rss></rss>");
    if (metodo === "POST" && url.includes("/agenda_temas")) return new Response(JSON.stringify([{ id: 77 }]));
    if (metodo !== "GET") return new Response("");
    if (url.includes("/agenda_titulares?select=id,titulo,fuente,ciudad,publicado&tema_id=is.null")) return new Response(JSON.stringify([pendiente]));
    return new Response("[]");
  });
  const { runRecolector } = require("../netlify/lib/agenda-run");
  const r = await runRecolector(ahora, { ig: false, clasificar: true });
  assert.equal(r.errorIA, null);
  assert.equal(r.clasificados, 1);
  const creado = ll.find(l => l.metodo === "POST" && l.url.includes("/agenda_temas"));
  assert.ok(creado);
  assert.equal(JSON.parse(creado.body)[0].urgente, true);
  assert.ok(ll.find(l => l.metodo === "PATCH" && l.url.includes("/agenda_titulares?id=in.(41)")));
});
