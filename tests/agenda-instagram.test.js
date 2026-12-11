const test = require("node:test");
const assert = require("node:assert/strict");
const core = require("../netlify/lib/agenda-core");

test("parseIGCuentas lee usuario, fuente y ciudad", () => {
  assert.deepEqual(core.parseIGCuentas("@elonce:El Once:Paraná; uno_er:UNO Entre Ríos ;  ; solo"), [
    { usuario: "elonce", source: "El Once", city: "Paraná" },
    { usuario: "uno_er", source: "UNO Entre Ríos", city: "Entre Ríos" },
    { usuario: "solo", source: "@solo", city: "Entre Ríos" }
  ]);
  assert.deepEqual(core.parseIGCuentas(undefined), []);
});

test("parseIGMedia usa la primera línea con texto como título", () => {
  const json = { business_discovery: { media: { data: [
    { caption: "🔴\nCorte total de la ruta 14 a la altura de Concordia\n#Concordia", permalink: "https://www.instagram.com/p/abc/", timestamp: "2026-12-11T12:00:00+0000" },
    { caption: "Sin link", permalink: "https://evil.example/p", timestamp: "2026-12-11T12:00:00+0000" },
    { caption: "corto", permalink: "https://www.instagram.com/p/def/", timestamp: "2026-12-11T12:00:00+0000" },
    { permalink: "https://www.instagram.com/p/ghi/", timestamp: "2026-12-11T12:00:00+0000" }
  ] } } };
  assert.deepEqual(core.parseIGMedia(json, { source: "El Once", city: "Paraná" }), [
    { source: "El Once", city: "Paraná", title: "Corte total de la ruta 14 a la altura de Concordia", link: "https://www.instagram.com/p/abc/", date: "2026-12-11T12:00:00.000Z" }
  ]);
  assert.deepEqual(core.parseIGMedia({ error: { message: "x" } }, {}), []);
});
