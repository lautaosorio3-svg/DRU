const test = require("node:test");
const assert = require("node:assert/strict");

const NOW = Date.now();
const hace = (min) => new Date(NOW - min * 60e3).toISOString();
const titulares = ["El Once", "UNO", "Análisis"].map((fuente, i) => ({ tema_id: 7, titulo: "Corte de ruta " + i, fuente, ciudad: "Paraná", link: "https://m.com/" + i, publicado: hace(10 + i), es_dru: false }));
let temas;
const TEMA_PROVINCIAL = { id: 7, titulo: "Corte de ruta 14", categoria: "Política", alcance: "provincial", aviso_enviado: false };

function simular(t, { resendOk = true } = {}) {
  const llamadas = [];
  t.mock.method(globalThis, "fetch", async (url, opts = {}) => {
    const metodo = opts.method || "GET";
    llamadas.push({ url, metodo, body: opts.body });
    if (url.startsWith("https://api.resend.com")) return new Response(resendOk ? "{}" : "{\"message\":\"no\"}", { status: resendOk ? 200 : 403 });
    if (!url.includes("supabase")) return new Response("<rss></rss>");
    if (metodo !== "GET") return new Response("");
    if (url.includes("/agenda_titulares?select=tema_id")) return new Response(JSON.stringify(titulares));
    if (url.includes("/agenda_temas?select=id,titulo,categoria,alcance,urgente,aviso_enviado")) return new Response(JSON.stringify(temas));
    return new Response("[]");
  });
  return llamadas;
}
const marcadas = (ll) => ll.filter(l => l.metodo === "PATCH" && l.url.includes("/agenda_temas?id=in."));

test.beforeEach(() => {
  temas = [TEMA_PROVINCIAL];
  process.env.SUPABASE_URL = "https://x.supabase.co";
  process.env.SUPABASE_SERVICE_KEY = "k";
  process.env.RESEND_API_KEY = "r";
  delete process.env.AVISOS_EMAIL;
});
const { runRecolector } = require("../netlify/lib/agenda-run");

test("sin AVISOS_EMAIL no manda ni marca el aviso", async (t) => {
  const ll = simular(t);
  const r = await runRecolector(NOW);
  assert.equal(r.avisos, 0);
  assert.match(r.errorAviso, /AVISOS_EMAIL/);
  assert.equal(marcadas(ll).length, 0);
});

test("con AVISOS_EMAIL manda el mail y recién ahí marca el tema", async (t) => {
  process.env.AVISOS_EMAIL = "a@x.com, b@x.com";
  const ll = simular(t);
  const r = await runRecolector(NOW);
  assert.equal(r.avisos, 1);
  const mail = JSON.parse(ll.find(l => l.url.startsWith("https://api.resend.com")).body);
  assert.deepEqual(mail.to, ["a@x.com", "b@x.com"]);
  assert.match(mail.subject, /Corte de ruta 14/);
  assert.equal(marcadas(ll).length, 1);
  assert.match(marcadas(ll)[0].url, /id=in\.\(7\)/);
});

test("un tema caliente nacional no manda aviso ni se marca", async (t) => {
  process.env.AVISOS_EMAIL = "a@x.com";
  temas = [{ ...TEMA_PROVINCIAL, titulo: "Murió un exarquero de Boca", alcance: "nacional" }];
  const ll = simular(t);
  const r = await runRecolector(NOW);
  assert.equal(r.avisos, 0);
  assert.equal(ll.filter(l => l.url.startsWith("https://api.resend.com")).length, 0);
  assert.equal(marcadas(ll).length, 0);
});

test("si Resend falla no marca el tema, para reintentar", async (t) => {
  process.env.AVISOS_EMAIL = "a@x.com";
  const ll = simular(t, { resendOk: false });
  const r = await runRecolector(NOW);
  assert.equal(r.avisos, 0);
  assert.match(r.errorAviso, /Resend 403/);
  assert.equal(marcadas(ll).length, 0);
});

test("suma posts de Instagram de las cuentas configuradas", async (t) => {
  process.env.META_ACCESS_TOKEN = "tok";
  process.env.META_IG_USER_ID = "123";
  process.env.AGENDA_IG_CUENTAS = "elonce:El Once:Paraná";
  t.after(() => { delete process.env.META_ACCESS_TOKEN; delete process.env.META_IG_USER_ID; delete process.env.AGENDA_IG_CUENTAS; });
  const ll = simular(t);
  const ig = { business_discovery: { media: { data: [{ caption: "Corte de la ruta 14 en Concordia por una protesta", permalink: "https://www.instagram.com/p/xyz/", timestamp: new Date(NOW - 5 * 60e3).toISOString() }] } } };
  const orig = globalThis.fetch;
  t.mock.method(globalThis, "fetch", async (url, opts) => url.startsWith("https://graph.facebook.com") ? new Response(JSON.stringify(ig)) : orig(url, opts));
  const r = await runRecolector(NOW);
  assert.equal(r.nuevos, 1);
  assert.match(ll.find(l => l.metodo === "POST" && l.url.includes("/agenda_titulares")).body, /instagram\.com\/p\/xyz.*"fuente":"El Once"/);
});
