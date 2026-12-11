const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const { avisosDeAlertas } = require("../netlify/functions/rss-trends");

const alerta = (id) => ({ id, keyword: "Concordia", titulo: "Titular " + id, fuente: "Medio" });

test("hasta 3 alertas: un aviso por alerta que abre esa alerta", () => {
  const avisos = avisosDeAlertas([alerta(7), alerta(9)]);
  assert.equal(avisos.length, 2);
  assert.equal(avisos[0].url, "/?pagina=alertas&alerta=7");
  assert.equal(avisos[1].tag, "dru-alerta-9");
});

test("más de 3 alertas: un aviso que abre Alertas con todas marcadas", () => {
  const avisos = avisosDeAlertas([1, 2, 3, 4].map(alerta));
  assert.equal(avisos.length, 1);
  assert.equal(avisos[0].titulo, "4 alertas nuevas");
  assert.equal(avisos[0].url, "/?pagina=alertas&alerta=1,2,3,4");
});

function swConClientes(lista) {
  const handlers = {}, abiertas = [];
  const self = { location: { origin: "https://dru.test" }, addEventListener: (n, f) => (handlers[n] = f), skipWaiting() {}, clients: { claim() {} } };
  const clients = { matchAll: async () => lista, openWindow: async (u) => abiertas.push(u) };
  vm.runInNewContext(fs.readFileSync("sw.js", "utf8"), { self, clients, URL });
  return { handlers, abiertas };
}
async function tocar(handlers) {
  let espera;
  handlers.notificationclick({ notification: { close() {}, data: { url: "/?pagina=alertas&alerta=7" } }, waitUntil: (p) => (espera = p) });
  await espera;
}

test("app abierta: le dice a la app qué alerta abrir y la trae al frente", async () => {
  const msgs = [];
  let enfocada = false;
  const c = { url: "https://dru.test/", postMessage: (m) => msgs.push(m), focus: async () => (enfocada = true) };
  const { handlers, abiertas } = swConClientes([c]);
  await tocar(handlers);
  assert.deepEqual(JSON.parse(JSON.stringify(msgs)), [{ tipo: "dru-abrir", url: "https://dru.test/?pagina=alertas&alerta=7" }]);
  assert.equal(enfocada, true);
  assert.equal(abiertas.length, 0);
});

test("app cerrada: abre directo en la alerta", async () => {
  const { handlers, abiertas } = swConClientes([]);
  await tocar(handlers);
  assert.deepEqual(abiertas, ["https://dru.test/?pagina=alertas&alerta=7"]);
});

test("la app abre Alertas y marca la alerta, también si el login viene después", () => {
  const paginas = new Set(["page-alertas"]);
  let escuchaMsg, reemplazada;
  const ctx = {
    URL, Array,
    location: { href: "https://dru.test/?pagina=alertas&alerta=7,8", pathname: "/" },
    history: { replaceState: (a, b, u) => (reemplazada = u) },
    navigator: { serviceWorker: { addEventListener: (n, f) => (escuchaMsg = f), register: async () => ({}) } },
    document: {
      getElementById: (id) => (paginas.has(id) ? {} : null),
      querySelectorAll: () => [{ getAttribute: () => "showPage('alertas',this)" }]
    },
    llamadas: []
  };
  ctx.window = ctx;
  ctx.showPage = (id, nav) => ctx.llamadas.push([id, !!nav]);
  vm.runInNewContext(fs.readFileSync("push-cliente.js", "utf8") + "\nvar currentUser = null;", ctx);
  assert.equal(reemplazada, "/");
  ctx.abrirDestinoAviso();
  assert.equal(ctx.llamadas.length, 0); // sin sesión todavía
  ctx.currentUser = { name: "Lautaro" };
  ctx.abrirDestinoAviso();
  assert.deepEqual(JSON.parse(JSON.stringify(ctx.llamadas)), [["alertas", true]]);
  assert.deepEqual([...ctx.alertasFoco], [7, 8]);
  // Aviso tocado con la app ya abierta
  escuchaMsg({ data: { tipo: "dru-abrir", url: "https://dru.test/?pagina=alertas&alerta=9" } });
  assert.deepEqual([...ctx.alertasFoco], [9]);
  assert.equal(ctx.llamadas.length, 2);
});
