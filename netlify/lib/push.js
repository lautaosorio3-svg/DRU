// Envío de notificaciones push a los dispositivos que las activaron en el panel.
// Sin VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY no se manda nada.
const webpush = require("web-push");

function supa() {
  const url = process.env.SUPABASE_URL, key = process.env.SUPABASE_SERVICE_KEY;
  if (!url || !key) return null;
  const base = url.trim().replace(/\/+$/, "").replace(/\/rest\/v1$/, "") + "/rest/v1";
  return { base, headers: { "Content-Type": "application/json", apikey: key, Authorization: `Bearer ${key}` } };
}

const pushConfigurado = () => !!(process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY && supa());

// Devuelve { sent, enviados, reason }. sent es true si llegó a al menos un dispositivo.
async function enviarPush({ titulo, texto, url = "/", tag }) {
  const s = supa();
  if (!pushConfigurado()) return { sent: false, enviados: 0, reason: "Falta VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY o Supabase" };
  try {
    const r = await fetch(`${s.base}/push_suscripciones?select=id,endpoint,p256dh,auth`, { headers: s.headers });
    const subs = r.ok ? await r.json() : [];
    if (!subs.length) return { sent: false, enviados: 0, reason: "Nadie activó las notificaciones" };
    webpush.setVapidDetails("mailto:" + (process.env.AVISOS_EMAIL || "no-reply@dru-plataforma.netlify.app").split(",")[0].trim(),
      process.env.VAPID_PUBLIC_KEY, process.env.VAPID_PRIVATE_KEY);
    const carga = JSON.stringify({ titulo, texto: String(texto).slice(0, 300), url, tag });
    let enviados = 0;
    const muertas = [];
    for (const sub of subs) {
      try {
        await webpush.sendNotification({ endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } }, carga);
        enviados++;
      } catch (e) {
        // 404/410: el dispositivo dio de baja la suscripción; se limpia sola.
        if (e.statusCode === 404 || e.statusCode === 410) muertas.push(sub.id);
      }
    }
    if (muertas.length) await fetch(`${s.base}/push_suscripciones?id=in.(${muertas.join(",")})`, { method: "DELETE", headers: s.headers });
    return { sent: enviados > 0, enviados, reason: enviados ? null : "No se pudo entregar a ningún dispositivo" };
  } catch (e) {
    return { sent: false, enviados: 0, reason: e.message };
  }
}

module.exports = { enviarPush, pushConfigurado };
