// Alta y baja de dispositivos para las notificaciones del panel.
// GET devuelve la clave pública VAPID; POST {action: "alta"|"baja", subscription}.
const CORS_ORIGIN = process.env.URL || "https://dru-plataforma.netlify.app";
const HEADERS = {
  "Content-Type": "application/json",
  "Access-Control-Allow-Origin": CORS_ORIGIN,
  "Access-Control-Allow-Headers": "Content-Type",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS"
};
const json = (statusCode, body) => ({ statusCode, headers: HEADERS, body: JSON.stringify(body) });

function supa() {
  const url = process.env.SUPABASE_URL, key = process.env.SUPABASE_SERVICE_KEY;
  if (!url || !key) return null;
  const base = url.trim().replace(/\/+$/, "").replace(/\/rest\/v1$/, "") + "/rest/v1";
  return { base, headers: { "Content-Type": "application/json", apikey: key, Authorization: `Bearer ${key}` } };
}

// Solo endpoints https de los servicios push de los navegadores (Chrome, Firefox, Safari, Edge).
const HOSTS_PUSH = /(^|\.)(fcm\.googleapis\.com|push\.services\.mozilla\.com|push\.apple\.com|notify\.windows\.com)$/;
function endpointValido(endpoint) {
  if (endpoint.length > 1000) return false;
  try {
    const u = new URL(endpoint);
    return u.protocol === "https:" && HOSTS_PUSH.test(u.hostname);
  } catch { return false; }
}

exports.endpointValido = endpointValido;
exports.handler = async (event) => {
  if (event.httpMethod === "OPTIONS") return { statusCode: 200, headers: HEADERS, body: "" };
  const publica = process.env.VAPID_PUBLIC_KEY || "";
  if (event.httpMethod === "GET") return json(200, { configured: !!publica, publicKey: publica });
  if (event.httpMethod !== "POST") return json(405, { error: "Method not allowed" });

  const s = supa();
  if (!s || !publica) return json(200, { configured: false });
  try {
    const body = JSON.parse(event.body || "{}");
    const sub = body.subscription || {};
    const endpoint = String(sub.endpoint || "");
    if (!endpointValido(endpoint)) return json(400, { error: "Suscripción inválida" });

    if (body.action === "baja") {
      const r = await fetch(`${s.base}/push_suscripciones?endpoint=eq.${encodeURIComponent(endpoint)}`, { method: "DELETE", headers: s.headers });
      return json(200, { configured: true, ok: r.ok });
    }
    if (body.action !== "alta") return json(400, { error: "Acción no válida" });
    const keys = sub.keys || {};
    if (!keys.p256dh || !keys.auth) return json(400, { error: "Suscripción inválida" });
    const fila = {
      endpoint, p256dh: String(keys.p256dh).slice(0, 200), auth: String(keys.auth).slice(0, 100),
      autor: String(body.autor || "").slice(0, 80), agente: String(body.agente || "").slice(0, 120)
    };
    const r = await fetch(`${s.base}/push_suscripciones?on_conflict=endpoint`, {
      method: "POST",
      headers: { ...s.headers, Prefer: "resolution=merge-duplicates" },
      body: JSON.stringify(fila)
    });
    if (!r.ok) return json(400, { error: (await r.text()).slice(0, 200) });
    return json(200, { configured: true, ok: true });
  } catch (err) {
    return json(500, { error: err.message });
  }
};
