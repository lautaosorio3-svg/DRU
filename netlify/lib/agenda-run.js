// IO de "Agenda ahora": lee fuentes, guarda en Supabase y clasifica con Haiku.
// La lógica pura vive en agenda-core.js.
const core = require("./agenda-core");
const avisos = require("./avisos-core");
const { enviarPush } = require("./push");
const { FEEDS, parseFeed, checkAlertas } = require("../functions/rss-trends");

const MODELO = "claude-haiku-5-5";
const LOTE = 40;
const UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36";

// Verificados el 13/11/2026.
const EXTRA_RSS = [
  { source: "El Argentino", city: "Gualeguaychú", url: "https://www.elargentino.com.ar/feed/" },
  { source: "El Diario", city: "Paraná", url: "https://www.eldiario.com.ar/feed/" },
  { source: "Concordia Hoy", city: "Concordia", url: "https://www.concordiahoy.com/feed/" },
  // Sumados el 12/12/2026.
  { source: "El Pueblo", city: "Salto (UY)", url: "https://elpueblodigital.uy/feed/" }
];
// Google Noticias: lo que publican sobre la región otros medios que no leemos directo.
const GN = (q) => "https://news.google.com/rss/search?" + new URLSearchParams({ q: q + " when:1d", hl: "es-419", gl: "AR", ceid: "AR:es-419" });
const GOOGLE_NEWS = [
  { source: "Google Noticias", city: "Concordia", url: GN('Concordia "Entre Ríos"') },
  { source: "Google Noticias", city: "Salto Grande", url: GN('"Salto Grande" OR Chajarí OR "Los Charrúas" OR "Puerto Yeruá"') }
];
const SITEMAPS = [
  { source: "El Once", city: "Paraná", url: "https://elonce.com/sitemap-news.xml" },
  { source: "Análisis", city: "Paraná", url: "https://www.analisisdigital.com.ar/news-sitemap.xml" },
  { source: "UNO Entre Ríos", city: "Paraná", url: "https://www.unoentrerios.com.ar/sitemap-news.xml" },
  { source: "Máxima Online", city: "Entre Ríos", url: "https://www.maximaonline.com.ar/sitemap-news.xml" },
  { source: "El Entre Ríos", city: "Entre Ríos", url: "https://www.elentrerios.com/sitemap-news.xml" }
];
// Cuentas de Instagram de medios y organismos. AGENDA_IG_CUENTAS en Netlify, si está cargada, suma cuentas a esta lista.
const IG_CUENTAS_FIJAS = [
  "eloncecom:El Once:Paraná", "unoentrerios:UNO Entre Ríos:Paraná", "concordia24noticias:Concordia 24 Noticias:Concordia", "despertarentrerriano:Despertar Entrerriano:Concordia",
  // Sumadas el 12/12/2026.
  "heraldoonline:El Heraldo:Concordia", "elpueblodigital.uy:El Pueblo:Salto (UY)",
  "concordia.municipalidad:Municipalidad de Concordia:Concordia", "concejodeliberanteconcordia:Concejo Deliberante de Concordia:Concordia",
  "saltograndearg:Salto Grande:Concordia", "saltograndeuru:Salto Grande:Concordia",
  "policiadeentrerios:Policía de Entre Ríos:Entre Ríos", "gobiernoer:Gobierno de Entre Ríos:Paraná"
].join("; ");
const DRU = { source: "DRU", city: "Concordia", url: "https://www.diarioriouruguay.com/sitemap-news.xml" };

const enc = encodeURIComponent;
const isoAgo = (now, horas) => new Date(now - horas * 3600e3).toISOString();

async function fetchSource(meta, parser) {
  try {
    const ctrl = new AbortController();
    const to = setTimeout(() => ctrl.abort(), 8000);
    const res = await fetch(meta.url, { headers: { "User-Agent": UA }, signal: ctrl.signal });
    clearTimeout(to);
    if (!res.ok) throw new Error("HTTP " + res.status);
    return { ok: true, source: meta.source, items: parser(await res.text(), meta) };
  } catch (e) {
    return { ok: false, source: meta.source, error: e.message, items: [] };
  }
}

// Instagram de otros medios (Business Discovery con el token de Meta que ya usa meta-stats.js).
async function fetchIG(cuenta) {
  const token = process.env.META_ACCESS_TOKEN, igId = process.env.META_IG_USER_ID;
  const fuente = cuenta.source + " (IG)";
  try {
    const qs = new URLSearchParams({
      fields: `business_discovery.username(${cuenta.usuario}){media.limit(15){caption,permalink,timestamp}}`,
      access_token: token
    });
    const r = await fetch(`https://graph.facebook.com/v21.0/${igId}?${qs}`);
    const data = await r.json();
    if (!r.ok || data.error) throw new Error((data.error && data.error.message) || "HTTP " + r.status);
    return { ok: true, source: fuente, items: core.parseIGMedia(data, cuenta) };
  } catch (e) {
    return { ok: false, source: fuente, error: e.message, items: [] };
  }
}

function cuentasIG() {
  if (!process.env.META_ACCESS_TOKEN || !process.env.META_IG_USER_ID) return [];
  const vistas = new Set();
  return core.parseIGCuentas(IG_CUENTAS_FIJAS + ";" + (process.env.AGENDA_IG_CUENTAS || ""))
    .filter(c => !vistas.has(c.usuario.toLowerCase()) && vistas.add(c.usuario.toLowerCase()));
}

// Medios que ya leemos directo: Google Noticias los descarta para no contarlos dos veces.
function conocidos() {
  const directos = [...FEEDS, ...EXTRA_RSS, ...SITEMAPS, DRU];
  const host = (u) => new URL(u).hostname.replace(/^www\./, "");
  return {
    // El Heraldo publica su feed en otro dominio; Google Noticias lo lista como elheraldo.com.ar.
    dominios: [...directos.map(m => host(m.url)), "diarioriouruguay.com", "elheraldo.com.ar"],
    nombres: [...directos.map(m => m.source), ...core.parseIGCuentas(IG_CUENTAS_FIJAS).map(c => c.source), "Diario Río Uruguay"]
  };
}

// ig: false deja afuera Instagram (Meta limita las consultas por hora).
async function fetchAll({ ig = true } = {}) {
  const k = conocidos();
  const jobs = [
    ...FEEDS.map(m => [m, parseFeed]),
    ...EXTRA_RSS.map(m => [m, parseFeed]),
    ...SITEMAPS.map(m => [m, core.parseSitemapNews]),
    ...GOOGLE_NEWS.map(m => [m, (xml, meta) => core.parseGoogleNews(xml, meta, k)]),
    [DRU, core.parseSitemapNews]
  ];
  const cuentas = ig ? cuentasIG() : [];
  const res = await Promise.all([...jobs.map(([m, p]) => fetchSource(m, p)), ...cuentas.map(fetchIG)]);
  return {
    fuentes: jobs.length + cuentas.length,
    fallidas: res.filter(r => !r.ok).map(r => `${r.source} (${r.error})`),
    detalle: res.map(r => ({ fuente: r.source, ok: r.ok, titulares: r.items.length, error: r.error || null })),
    items: res.flatMap(r => r.items.map(i => ({ ...i, es_dru: i.source === DRU.source })))
  };
}

function supa() {
  const url = process.env.SUPABASE_URL, key = process.env.SUPABASE_SERVICE_KEY;
  if (!url || !key) return null;
  const base = url.trim().replace(/\/+$/, "").replace(/\/rest\/v1$/, "") + "/rest/v1";
  const headers = { "Content-Type": "application/json", apikey: key, Authorization: `Bearer ${key}` };
  return async function req(path, opts = {}) {
    const r = await fetch(base + path, { ...opts, headers: { ...headers, ...(opts.headers || {}) } });
    const txt = await r.text();
    const data = txt ? JSON.parse(txt) : null;
    if (!r.ok) throw new Error(`Supabase ${r.status}: ${(data && data.message) || txt.slice(0, 200)}`);
    return data;
  };
}

async function clasificar(titulares, temas) {
  const key = process.env.ANTHROPIC_API_KEY_drudigital || process.env.ANTHROPIC_API_KEY;
  if (!key) throw new Error("API key de Anthropic no configurada");
  const r = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-api-key": key, "anthropic-version": "2023-06-01" },
    body: JSON.stringify({
      model: MODELO,
      max_tokens: 4000,
      thinking: { type: "disabled" },
      tools: [core.CLASSIFY_TOOL],
      tool_choice: { type: "tool", name: core.CLASSIFY_TOOL.name },
      messages: [{ role: "user", content: core.buildClassifyPrompt(titulares, temas) }]
    })
  });
  const data = await r.json();
  if (!r.ok) throw new Error(`Anthropic ${r.status}: ${JSON.stringify(data.error || data).slice(0, 200)}`);
  const uso = (data.content || []).find(b => b.type === "tool_use");
  return core.parseClassification(uso && uso.input, titulares.length, temas);
}

// Puntaje de la IA para cada candidato a aviso (una sola llamada por corrida, solo si hay candidatos).
async function puntuar(candidatos, recientes) {
  const key = process.env.ANTHROPIC_API_KEY_drudigital || process.env.ANTHROPIC_API_KEY;
  if (!key) throw new Error("API key de Anthropic no configurada");
  const r = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-api-key": key, "anthropic-version": "2023-06-01" },
    body: JSON.stringify({
      model: MODELO,
      max_tokens: 1500,
      thinking: { type: "disabled" },
      tools: [avisos.SCORE_TOOL],
      tool_choice: { type: "tool", name: avisos.SCORE_TOOL.name },
      messages: [{ role: "user", content: avisos.buildScorePrompt(candidatos, recientes) }]
    })
  });
  const data = await r.json();
  if (!r.ok) throw new Error(`Anthropic ${r.status}: ${JSON.stringify(data.error || data).slice(0, 200)}`);
  const uso = (data.content || []).find(b => b.type === "tool_use");
  return avisos.parseScores(uso && uso.input, candidatos.length);
}

// Texto de cada candidato: el guardado (texto completo de un posteo de Instagram) o el de la nota
// en la web del medio. Lo que no se puede leer queda sin texto y no se avisa.
async function leerNota(link) {
  if (!avisos.esLeible(link) || /(^|\.)instagram\.com\//.test(link.replace(/^https:\/\//, ""))) return "";
  try {
    const r = await fetch(link, { headers: { "User-Agent": UA, "Accept-Language": "es-AR,es;q=0.9" }, redirect: "follow", signal: AbortSignal.timeout(8000) });
    return r.ok ? avisos.extraerTexto(await r.text()) : "";
  } catch { return ""; }
}
async function textosDe(req, candidatos) {
  const links = [...new Set(candidatos.map(c => c.nota.link).filter(Boolean))];
  const guardados = links.length
    ? await req(`/agenda_titulares?select=link,texto&texto=not.is.null&link=in.(${links.map(l => '"' + l.replace(/"/g, "") + '"').map(enc).join(",")})`).catch(() => [])
    : [];
  const porLink = new Map(guardados.map(g => [g.link, g.texto]));
  await Promise.all(candidatos.map(async c => {
    c.texto = (porLink.get(c.nota.link) || "").slice(0, 1200) || await leerNota(c.nota.link);
  }));
}

// Filtro de avisos al celular. Cada candidato se evalúa una sola vez y queda registrado en la
// tabla avisos (enviado o no, con su puntaje y motivo). Como mucho un aviso por corrida.
async function filtrarYAvisar(req, now, grupos) {
  const previos = await req(`/avisos?select=clave,titulo,enviado,creado&creado=gte.${enc(isoAgo(now, 12))}&order=creado.desc&limit=500`);
  const candidatos = avisos.armarCandidatos(grupos, now, new Set(previos.map(p => p.clave)));
  if (!candidatos.length) return { evaluados: 0, enviados: 0, senales: 0, error: null };
  const enviadosAntes = previos.filter(p => p.enviado);
  await textosDe(req, candidatos);
  // Solo se puntúa lo que tiene nota para leer; el resto queda registrado sin aviso.
  const conTexto = candidatos.filter(c => c.texto);
  const puntos = conTexto.length ? await puntuar(conTexto, enviadosAntes.slice(0, 20).map(p => p.titulo)) : [];
  const scores = candidatos.map(c => (c.texto ? puntos[conTexto.indexOf(c)] : null));
  const { enviar, filas } = avisos.decidir(candidatos, scores, now, enviadosAntes[0] && enviadosAntes[0].creado);
  let p = { sent: false, reason: null };
  if (enviar.length) {
    p = await enviarPush(avisos.armarAviso(enviar));
    if (!p.sent) for (const f of filas.filter(f => f.enviado)) Object.assign(f, { enviado: false, motivo: ("no se pudo enviar: " + p.reason).slice(0, 300) });
  }
  await req("/avisos?on_conflict=clave", { method: "POST", headers: { Prefer: "resolution=ignore-duplicates" }, body: JSON.stringify(filas) });
  const temas = p.sent ? enviar.filter(c => c.tipo !== "alerta").map(c => c.id) : [];
  if (temas.length) await req(`/agenda_temas?id=in.(${temas.join(",")})`, { method: "PATCH", body: JSON.stringify({ aviso_enviado: true }) });
  return { evaluados: filas.length, enviados: p.sent ? 1 : 0, senales: p.sent ? enviar.filter(c => c.tipo === "senal").length : 0, error: enviar.length && !p.sent ? p.reason : null };
}

async function aplicarClasificacion(req, pendientes, { asignaciones, nuevos, alcances = [], urgentes = [] }) {
  const grupos = new Map(); // "id:123" | "ref:N1" → titulares
  for (const a of asignaciones) {
    const key = a.temaId != null ? "id:" + a.temaId : "ref:" + a.ref;
    if (!grupos.has(key)) grupos.set(key, []);
    grupos.get(key).push(pendientes[a.t]);
  }
  const fechas = (ts) => ts.map(t => new Date(t.publicado).toISOString()).sort();
  const refToId = new Map();
  const usados = nuevos.filter(n => grupos.has("ref:" + n.ref));
  if (usados.length) {
    const filas = usados.map(n => {
      const f = fechas(grupos.get("ref:" + n.ref));
      return { titulo: n.titulo, categoria: n.categoria, alcance: n.alcance, urgente: !!n.urgente, primer_visto: f[0], ultimo_visto: f[f.length - 1] };
    });
    const creados = await req("/agenda_temas", { method: "POST", headers: { Prefer: "return=representation" }, body: JSON.stringify(filas) });
    usados.forEach((n, i) => refToId.set(n.ref, creados[i].id));
  }
  const ops = [];
  for (const [key, ts] of grupos) {
    const temaId = key.startsWith("id:") ? Number(key.slice(3)) : refToId.get(key.slice(4));
    if (temaId == null) continue;
    ops.push(req(`/agenda_titulares?id=in.(${ts.map(t => t.id).join(",")})`, { method: "PATCH", body: JSON.stringify({ tema_id: temaId }) }));
    if (key.startsWith("id:")) {
      const max = fechas(ts).pop();
      ops.push(req(`/agenda_temas?id=eq.${temaId}&ultimo_visto=lt.${enc(max)}`, { method: "PATCH", body: JSON.stringify({ ultimo_visto: max }) }));
    }
  }
  // Temas de antes del alcance: se completa la primera vez que reciben titulares nuevos.
  for (const { temaId, alcance } of alcances) {
    ops.push(req(`/agenda_temas?id=eq.${temaId}&alcance=is.null`, { method: "PATCH", body: JSON.stringify({ alcance }) }));
  }
  if (urgentes.length) {
    ops.push(req(`/agenda_temas?id=in.(${[...new Set(urgentes)].join(",")})&urgente=eq.false`, { method: "PATCH", body: JSON.stringify({ urgente: true }) }));
  }
  await Promise.all(ops);
  return asignaciones.length;
}

async function leerAgenda(req, now, horas) {
  const d24 = enc(isoAgo(now, 24));
  const [titulares, temas] = await Promise.all([
    req(`/agenda_titulares?select=tema_id,titulo,fuente,ciudad,link,publicado,es_dru&tema_id=not.is.null&publicado=gte.${d24}&order=publicado.desc&limit=1000`),
    req(`/agenda_temas?select=id,titulo,categoria,alcance,urgente,aviso_enviado&ultimo_visto=gte.${d24}&order=ultimo_visto.desc&limit=1000`)
  ]);
  return core.computeAgenda(titulares, temas, now, horas);
}

// Manda el aviso por mail (Resend). Sin RESEND_API_KEY o AVISOS_EMAIL no se envía por mail.
// El tema se marca como avisado si salió por mail o por notificación.
async function enviarAviso(temas) {
  const key = process.env.RESEND_API_KEY, to = process.env.AVISOS_EMAIL;
  if (!key || !to) return { sent: false, reason: "Falta RESEND_API_KEY o AVISOS_EMAIL" };
  const { subject, html } = core.armarAvisoEmail(temas);
  try {
    const r = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
      body: JSON.stringify({
        from: process.env.AVISOS_FROM || "DRU Editorial <onboarding@resend.dev>",
        to: to.split(",").map(s => s.trim()).filter(Boolean),
        subject, html
      })
    });
    if (!r.ok) return { sent: false, reason: `Resend ${r.status}: ${(await r.text()).slice(0, 200)}` };
    return { sent: true };
  } catch (e) {
    return { sent: false, reason: e.message };
  }
}

// Qué hace cada corrida programada (cada 5 min): medios y alertas siempre;
// Instagram y la clasificación con IA cada 15 min, como antes, así no sube el gasto.
function planCorrida(now) {
  const cada15 = new Date(now).getUTCMinutes() % 15 < 5;
  return { ig: cada15, clasificar: cada15 };
}

// La opción se llama conIA adentro para no tapar la función clasificar().
async function runRecolector(now = Date.now(), { ig = true, clasificar: conIA = true } = {}) {
  const req = supa();
  if (!req) return { configured: false };
  const t0 = Date.now();
  const d24 = enc(isoAgo(now, 24));

  const { fuentes, fallidas, items } = await fetchAll({ ig });
  // Alertas por palabra sobre todas las fuentes (antes eran solo 9 medios y una vez por hora).
  let alertas = 0, errorAlertas = null, nuevasAlertas = [];
  try {
    const r = await checkAlertas(24, items.filter(i => !i.es_dru));
    nuevasAlertas = r.alertas || [];
    alertas = nuevasAlertas.length;
  } catch (e) {
    errorAlertas = e.message;
  }
  const existentes = await req(`/agenda_titulares?select=link&publicado=gte.${d24}&order=publicado.desc&limit=1000`);
  const nuevos = core.selectNew(items, new Set(existentes.map(x => x.link)), now, 24);
  if (nuevos.length) {
    await req("/agenda_titulares?on_conflict=link", {
      method: "POST",
      headers: { Prefer: "resolution=ignore-duplicates" },
      body: JSON.stringify(nuevos.map(i => ({ link: i.link, titulo: i.title.slice(0, 300), fuente: i.source, ciudad: i.city, publicado: i.date, es_dru: !!i.es_dru, texto: i.texto || null })))
    });
  }

  let clasificados = 0, errorIA = null;
  const pendientes = conIA ? await req(`/agenda_titulares?select=id,titulo,fuente,ciudad,publicado&tema_id=is.null&publicado=gte.${d24}&order=publicado.desc&limit=${LOTE}`) : [];
  if (pendientes.length) {
    try {
      const temas = await req(`/agenda_temas?select=id,titulo,categoria&ultimo_visto=gte.${d24}&order=ultimo_visto.desc&limit=300`);
      clasificados = await aplicarClasificacion(req, pendientes, await clasificar(pendientes, temas));
    } catch (e) {
      errorIA = e.message; // quedan sin tema y se reintentan en la próxima corrida
    }
  }

  const agenda = await leerAgenda(req, now, core.VENTANA_CALIENTE_H);
  const avisoIds = core.temasParaAviso(agenda);
  const calientes = agenda.filter(t => avisoIds.includes(t.id));
  // Mail de temas calientes (solo si AVISOS_EMAIL está cargado). El aviso al celular va por el filtro de abajo.
  let avisos = 0, errorAviso = null;
  if (calientes.length) {
    const r = await enviarAviso(calientes);
    if (r.sent) {
      await req(`/agenda_temas?id=in.(${avisoIds.join(",")})`, { method: "PATCH", body: JSON.stringify({ aviso_enviado: true }) });
      avisos = avisoIds.length;
    } else {
      errorAviso = r.reason;
    }
  }

  // Aviso al celular: alertas nuevas, temas calientes y primeras señales pasan por el filtro con puntaje.
  let senales = 0, push = null;
  try {
    push = await filtrarYAvisar(req, now, { alertas: nuevasAlertas, calientes, senales: core.temasPrimeraSenal(agenda, now) });
    senales = push.senales;
  } catch (e) {
    push = { error: e.message }; // sin registrar: se reintenta en la próxima corrida mientras la nota siga fresca
  }

  const d7 = enc(isoAgo(now, 24 * 7));
  await req(`/agenda_titulares?publicado=lt.${d7}`, { method: "DELETE" });
  await req(`/agenda_temas?ultimo_visto=lt.${d7}`, { method: "DELETE" });

  return { configured: true, fuentes, fallidas, nuevos: nuevos.length, alertas, errorAlertas, pendientes: pendientes.length, clasificados, avisos, senales, push, errorAviso, errorIA, ms: Date.now() - t0 };
}

async function obtenerAgenda(horas) {
  const req = supa();
  if (!req) return { configured: false };
  return { configured: true, temas: await leerAgenda(req, Date.now(), horas) };
}

// Prueba de fuentes sin guardar nada: cuántos titulares trae cada una y cuáles fallan.
async function probarFuentes() {
  const { fuentes, detalle } = await fetchAll({ ig: true });
  return { fuentes, fallidas: detalle.filter(d => !d.ok || !d.titulares).length, detalle };
}

module.exports = { IG_CUENTAS_FIJAS, fetchAll, planCorrida, runRecolector, obtenerAgenda, probarFuentes };
