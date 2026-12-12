// Filtro de avisos al celular: lógica pura (sin red ni base), testeable con `npm test`.
// Cada candidato (alerta por palabra, tema caliente o primera señal) recibe un puntaje de la IA
// de 0 a 10, se ajusta por el nivel del medio y solo se avisa lo que pasa el umbral.
// Lo que no se avisa sigue en la app (Alertas y Agenda).

// Ranking de medios. Nivel 1: medios y cuentas de Concordia y Salto Grande con información propia.
// Nivel 2: medios provinciales y regionales de referencia. Todo lo demás (Google Noticias,
// agregadores, nacionales) es nivel 3.
const NIVEL_1 = ["El Heraldo", "Diario Junio", "7Páginas", "Despertar Entrerriano", "Concordia 24", "Concordia 24 Noticias",
  "Concordia Hoy", "Municipalidad de Concordia", "Concejo Deliberante de Concordia", "Salto Grande", "Policía de Entre Ríos"];
const NIVEL_2 = ["El Once", "UNO Entre Ríos", "Análisis", "El Entre Ríos", "El Diario", "El Día", "Máxima Online", "El Argentino",
  "El Pueblo", "Gobierno de Entre Ríos", "La Calle", "03442", "Chajarí al Día", "Federación al Día", "Entre Ríos Ahora"];
const AJUSTE_NIVEL = { 1: 1, 2: 0, 3: -1 };

const UMBRAL = 7;          // puntaje final mínimo para avisar
const UMBRAL_NOCHE = 9;    // de 0 a 7 h solo lo muy urgente
const FRESCURA_MIN = 60;   // solo notas publicadas hace menos de 1 hora
const ESPACIO_MIN = 30;    // como máximo un aviso cada 30 minutos, salvo puntaje de noche

const sinIG = (f) => String(f || "").replace(/\s*\(IG\)$/, "");
function nivelMedio(fuente) {
  const f = sinIG(fuente);
  return NIVEL_1.includes(f) ? 1 : NIVEL_2.includes(f) ? 2 : 3;
}

// Argentina no tiene horario de verano: hora local = UTC − 3.
const horaLocal = (now) => (new Date(now).getUTCHours() + 21) % 24;
const esNoche = (now) => horaLocal(now) < 7;

const fresco = (fecha, now) => !!fecha && now - new Date(fecha).getTime() <= FRESCURA_MIN * 60e3;

// Arma los candidatos de esta corrida. Descarta lo viejo y lo que ya se evaluó (claves en `evaluadas`).
// Google Noticias guarda un enlace propio que no lleva a la nota del medio: no se puede leer.
function esLeible(link) {
  try { const u = new URL(link); return u.protocol === "https:" && !/(^|\.)news\.google\.com$/.test(u.hostname); } catch { return false; }
}
// El titular original del medio, no el título que la IA le puso al tema: de un tema se usa
// el primer titular ajeno a DRU que se pueda leer.
function notaDeTema(t) {
  const ajenos = (t.titulares || []).filter(x => !x.es_dru);
  const n = ajenos.find(x => esLeible(x.link)) || ajenos[0] || {};
  return { titulo: n.titulo || t.titulo, fuente: n.fuente || t.primera_fuente, ciudad: n.ciudad || "", link: n.link || "" };
}

function armarCandidatos({ alertas = [], calientes = [], senales = [] }, now, evaluadas = new Set()) {
  const out = [];
  for (const a of alertas) {
    if (!fresco(a.publicado, now)) continue;
    out.push({ clave: "alerta:" + a.id, tipo: "alerta", id: a.id, titulo: a.titulo, fuentes: [a.fuente], keyword: a.keyword, publicado: a.publicado,
      nota: { titulo: a.titulo, fuente: a.fuente, ciudad: a.ciudad || "", link: a.link || "" } });
  }
  for (const t of calientes) {
    if (!fresco(t.titulares[0] && t.titulares[0].publicado, now)) continue;
    const nota = notaDeTema(t);
    out.push({ clave: "caliente:" + t.id, tipo: "caliente", id: t.id, titulo: nota.titulo, fuentes: [...new Set(t.titulares.filter(x => !x.es_dru).map(x => x.fuente))], publicado: t.titulares[0].publicado, nota });
  }
  for (const t of senales) {
    if (!fresco(t.primer_visto, now)) continue;
    const nota = notaDeTema(t);
    out.push({ clave: "senal:" + t.id, tipo: "senal", id: t.id, titulo: nota.titulo, fuentes: [nota.fuente], publicado: t.primer_visto, nota });
  }
  return out.filter(c => !evaluadas.has(c.clave));
}

// Texto de la nota a partir de su HTML: los párrafos del cuerpo, o la descripción de la página.
const entidades = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
function limpiar(s) {
  return String(s).replace(/<[^>]+>/g, " ")
    .replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (m, e) => e[0] === "#" ? String.fromCodePoint(parseInt(e.slice(1).replace(/^x/i, ""), /^#x/i.test(e) ? 16 : 10) || 32) : entidades[e.toLowerCase()] ?? m)
    .replace(/\s+/g, " ").trim();
}
function extraerTexto(html, max = 1200) {
  const h = String(html || "").replace(/<(script|style|noscript|nav|header|footer|aside|form)\b[\s\S]*?<\/\1>/gi, " ");
  const parrafos = (h.match(/<p\b[^>]*>[\s\S]*?<\/p>/gi) || []).map(limpiar).filter(p => p.length >= 60);
  let texto = parrafos.join(" ");
  if (texto.length < 120) {
    const m = /<meta[^>]+(?:property|name)=["'](?:og:description|description)["'][^>]+content=["']([^"']*)["']/i.exec(h)
      || /<meta[^>]+content=["']([^"']*)["'][^>]+(?:property|name)=["'](?:og:description|description)["']/i.exec(h);
    const desc = m ? limpiar(m[1]) : "";
    if (desc.length > texto.length) texto = desc;
  }
  return texto.length >= 80 ? texto.slice(0, max) : "";
}

const SCORE_TOOL = {
  name: "puntuar_avisos",
  description: "Puntúa cada nota según si vale la pena avisar ya al celular de la redacción de Diario Río Uruguay (Concordia, Entre Ríos).",
  input_schema: {
    type: "object",
    properties: {
      notas: {
        type: "array",
        items: {
          type: "object",
          properties: {
            n: { type: "integer", description: "Número de la nota en la lista (N0, N1…), sin la N" },
            puntaje: { type: "integer", minimum: 0, maximum: 10 },
            repetida: { type: "boolean", description: "true si cuenta el mismo hecho que un aviso ya enviado o que una nota anterior de esta lista" },
            motivo: { type: "string", description: "Una frase corta" }
          },
          required: ["n", "puntaje", "repetida", "motivo"]
        }
      }
    },
    required: ["notas"]
  }
};

function buildScorePrompt(candidatos, recientes = []) {
  const lista = candidatos.map((c, i) => {
    const extra = c.tipo === "caliente" ? ` [tema caliente: ${c.fuentes.length} medios]` : c.tipo === "senal" ? " [primera señal, un solo medio]" : "";
    const n = c.nota || { titulo: c.titulo, fuente: c.fuentes[0] };
    const medio = n.ciudad ? `${n.fuente}, ${n.ciudad}` : n.fuente;
    return `N${i}:${extra} Titular de ${medio}: "${n.titulo}"\n    Texto de la nota: ${c.texto || "(no se pudo leer)"}`;
  }).join("\n");
  const avisados = recientes.length ? recientes.map(r => "- " + r).join("\n") : "(ninguno)";
  return `Sos editor de guardia de Diario Río Uruguay, en Concordia (Entre Ríos), sobre el lago de Salto Grande.
Decidí qué notas merecen un aviso inmediato al celular de la redacción. Cada aviso interrumpe: tiene que valer la pena.

Juzgá cada nota solo por su titular original y el texto de la nota. No supongas el lugar: si ni el titular ni el texto dicen que pasa en Concordia o la región, no la trates como local. Lo que pasa en Salto (Uruguay) vale menos, salvo que afecte a Concordia (puente, represa, lago, frontera). Si el texto no confirma lo que dice el titular, bajá el puntaje.

Puntaje de 0 a 10:
- 9-10: emergencia o riesgo para la gente ahora (incendio, temporal con alerta, evacuación, corte masivo de agua, luz o ruta, muerte o hecho grave) en Concordia, la región de Salto Grande o con impacto directo en Entre Ríos.
- 7-8: hecho nuevo e importante de Concordia o la región que la redacción querría cubrir ya (policial o judicial grave, anuncio fuerte del municipio o la provincia que cambia algo para los vecinos, conflicto que está pasando).
- 4-6: tema local de interés sin urgencia (obras, actos, política de rutina, declaraciones, estudios, deportes locales).
- 0-3: agenda y espectáculos, pronóstico de rutina, efemérides, notas de servicio sin novedad, nacionales o internacionales sin impacto local.

Marcá repetida=true si la nota cuenta el mismo hecho que un aviso ya enviado o que una nota anterior de esta lista.

Avisos enviados en las últimas horas:
${avisados}

Notas:
${lista}`;
}

function parseScores(input, total) {
  const out = new Array(total).fill(null);
  for (const x of (input && input.notas) || []) {
    const n = Number(x.n);
    if (!Number.isInteger(n) || n < 0 || n >= total || out[n]) continue;
    const p = Math.max(0, Math.min(10, Math.round(Number(x.puntaje) || 0)));
    out[n] = { puntaje: p, repetida: !!x.repetida, motivo: String(x.motivo || "").slice(0, 200) };
  }
  return out;
}

// Puntaje final = IA + ajuste por el mejor medio + 1 si ya es tema caliente.
function puntajeFinal(c, s) {
  if (!s) return 0;
  const nivel = Math.min(...c.fuentes.map(nivelMedio));
  return s.puntaje + AJUSTE_NIVEL[nivel] + (c.tipo === "caliente" ? 1 : 0);
}

// Devuelve { enviar: [candidatos que van en el aviso, el mejor primero], filas: registro de todos }.
// ultimoAviso: fecha del último aviso enviado (o null).
function decidir(candidatos, scores, now, ultimoAviso) {
  const umbral = esNoche(now) ? UMBRAL_NOCHE : UMBRAL;
  const evaluados = candidatos.map((c, i) => ({ c, s: scores[i], final: puntajeFinal(c, scores[i]) }));
  // Sin el texto de la nota no se avisa: un titular solo no alcanza.
  const pasan = evaluados.filter(e => e.c.texto && e.s && !e.s.repetida && e.final >= umbral).sort((a, b) => b.final - a.final);
  const espera = ultimoAviso && now - new Date(ultimoAviso).getTime() < ESPACIO_MIN * 60e3;
  const enviar = pasan.length && (!espera || pasan[0].final >= UMBRAL_NOCHE) ? pasan.map(e => e.c) : [];
  const motivoDe = (e) => !e.c.texto ? "sin nota para leer" : !e.s ? "sin puntaje" : e.s.repetida ? "repetida" : e.final < umbral ? (esNoche(now) && e.final >= UMBRAL ? "de noche" : "puntaje bajo")
    : enviar.length ? "" : "espera entre avisos";
  const filas = evaluados.map(e => ({
    clave: e.c.clave, tipo: e.c.tipo, titulo: String(e.c.titulo).slice(0, 300), fuente: e.c.fuentes.join(", ").slice(0, 300),
    puntaje: e.final, enviado: enviar.includes(e.c), motivo: [e.s && e.s.motivo, motivoDe(e)].filter(Boolean).join(" · ").slice(0, 300)
  }));
  return { enviar, filas };
}

// Un solo aviso por corrida: el mejor y, si hay más, cuántos.
function armarAviso(enviar) {
  const [c] = enviar;
  const mas = enviar.length - 1;
  const titulo = c.tipo === "alerta" ? `Alerta: ${c.keyword}` : c.tipo === "caliente" ? "Tema caliente sin cubrir" : `Primera señal: ${c.fuentes[0]}`;
  const url = c.tipo === "alerta" ? `/?pagina=alertas&alerta=${c.id}` : `/?pagina=agenda&tema=${c.id}`;
  const medio = c.nota && c.nota.ciudad ? `${c.nota.fuente}, ${c.nota.ciudad}` : c.fuentes.slice(0, 3).join(", ");
  const texto = `${c.titulo} (${medio})` + (mas ? ` · y ${mas} más` : "");
  return { titulo, texto, url, tag: "dru-" + c.clave.replace(":", "-") };
}

module.exports = { NIVEL_1, NIVEL_2, UMBRAL, UMBRAL_NOCHE, FRESCURA_MIN, ESPACIO_MIN, SCORE_TOOL, nivelMedio, esNoche, esLeible, extraerTexto, armarCandidatos, buildScorePrompt, parseScores, puntajeFinal, decidir, armarAviso };
