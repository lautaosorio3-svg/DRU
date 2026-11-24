const test = require("node:test");
const assert = require("node:assert/strict");
const D = require("../desgrabar-core");

test("tramos de 2 minutos por defecto", () => {
  assert.equal(D.LARGO_TRAMO, 120);
  assert.deepEqual(D.tramos(300), [{ inicio: 0, fin: 120 }, { inicio: 120, fin: 240 }, { inicio: 240, fin: 300 }]);
});

test("tramos que cubren todo el audio sin huecos", () => {
  const t = D.tramos(600, 180);
  assert.deepEqual(t, [{ inicio: 0, fin: 180 }, { inicio: 180, fin: 360 }, { inicio: 360, fin: 540 }, { inicio: 540, fin: 600 }]);
});

test("un resto menor a 30 s se suma al tramo anterior", () => {
  assert.deepEqual(D.tramos(370, 180), [{ inicio: 0, fin: 180 }, { inicio: 180, fin: 370 }]);
  assert.deepEqual(D.tramos(90), [{ inicio: 0, fin: 90 }]);
  assert.deepEqual(D.tramos(5), [{ inicio: 0, fin: 5 }]);
});

test("audio de una hora: 30 tramos", () => {
  const t = D.tramos(3600);
  assert.equal(t.length, 30);
  assert.equal(t[29].fin, 3600);
});

test("tramos rechaza duraciones inválidas", () => {
  assert.throws(() => D.tramos(0), /duración/);
  assert.throws(() => D.tramos(NaN), /duración/);
});

test("unir transcripciones: en orden, sin espacios de más y saltando tramos vacíos", () => {
  assert.equal(D.unirTranscripciones([" Hola, ¿cómo andás?", "", "  Bien, gracias.  ", "Chau."]), "Hola, ¿cómo andás? Bien, gracias. Chau.");
});

test("límites: hasta 1 GB y 3 horas", () => {
  assert.equal(D.LIMITE_BYTES, 1024 ** 3);
  assert.equal(D.LIMITE_SEGUNDOS, 3 * 3600);
});

test("formato de duración", () => {
  assert.equal(D.formatoDuracion(59), "59 s");
  assert.equal(D.formatoDuracion(600), "10 min");
  assert.equal(D.formatoDuracion(5400), "1 h 30 min");
});
