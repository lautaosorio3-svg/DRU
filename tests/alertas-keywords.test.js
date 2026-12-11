const test = require("node:test");
const assert = require("node:assert/strict");

test("checkAlertas: una keyword con coma exige todas sus partes", async (t) => {
  process.env.SUPABASE_URL = "https://x.supabase.co";
  process.env.SUPABASE_SERVICE_KEY = "k";
  const fecha = new Date().toUTCString();
  const rss = `<rss><channel>
    <item><title>Crece el río en Entre Ríos</title><link>https://m.com/1</link><pubDate>${fecha}</pubDate></item>
    <item><title>Concordia: tránsito cortado</title><link>https://m.com/4</link><pubDate>${fecha}</pubDate></item>
    <item><title>Concordia lidera el turismo en Entre Ríos</title><link>https://m.com/5</link><pubDate>${fecha}</pubDate></item>
    <item><title>Novedades de Salto Grande</title><link>https://m.com/2</link><pubDate>${fecha}</pubDate></item>
    <item><title>Fútbol local</title><link>https://m.com/3</link><pubDate>${fecha}</pubDate></item>
  </channel></rss>`;
  let insertadas = null;
  t.mock.method(globalThis, "fetch", async (url, opts = {}) => {
    if (url.includes("/keywords")) return new Response(JSON.stringify([{ palabra: "Concordia, Entre Ríos" }, { palabra: "Salto Grande," }]));
    if (url.includes("/alertas")) { insertadas = JSON.parse(opts.body); return new Response(JSON.stringify(insertadas)); }
    return new Response(rss);
  });
  const { checkAlertas } = require("../netlify/functions/rss-trends");
  const r = await checkAlertas(24);
  assert.equal(r.keywords, 2);
  assert.deepEqual([...new Set(insertadas.map(a => a.link))].sort(), ["https://m.com/2", "https://m.com/5"]);
  assert.deepEqual([...new Set(insertadas.map(a => a.keyword))].sort(), ["Concordia, Entre Ríos", "Salto Grande"]);
});
