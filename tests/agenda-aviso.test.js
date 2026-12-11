const test = require("node:test");
const assert = require("node:assert/strict");
const core = require("../netlify/lib/agenda-core");

test("armarAvisoEmail lista los temas y escapa el HTML", () => {
  const temas = [{
    id: 1, titulo: "Corte <b>total</b> & más", categoria: "Servicios", medios_ventana: 3,
    titulares: [
      { titulo: "Sin luz", fuente: "El Once", link: "https://elonce.com/a" },
      { titulo: "Malo", fuente: "X", link: "javascript:alert(1)" },
      { titulo: "Apagón", fuente: "UNO", link: "https://uno.com/b" }
    ]
  }];
  const { subject, html } = core.armarAvisoEmail(temas);
  assert.match(subject, /Tema sin cubrir: Corte <b>total<\/b> & más/);
  assert.match(html, /Corte &lt;b&gt;total&lt;\/b&gt; &amp; más/);
  assert.match(html, /href="https:\/\/elonce.com\/a"/);
  assert.doesNotMatch(html, /javascript:/);
  assert.match(html, /El Once, X, UNO/);
});

test("armarAvisoEmail resume varios temas en el asunto", () => {
  const t = (id) => ({ id, titulo: "T" + id, categoria: "c", medios_ventana: 3, titulares: [] });
  assert.equal(core.armarAvisoEmail([t(1), t(2)]).subject, "[DRU Agenda] 2 temas calientes sin cubrir");
});
