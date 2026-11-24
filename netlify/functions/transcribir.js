// Transcribe un tramo de audio con Whisper. La API key de OpenAI queda en el servidor:
// el navegador comprime el audio y lo manda en tramos de ~2 minutos (< 1 MB cada uno),
// así entra en el límite de 6 MB de Netlify y en su tiempo máximo.
const CORS_ORIGIN = process.env.URL || "https://dru-plataforma.netlify.app";
const HEADERS = {
  "Content-Type": "application/json",
  "Access-Control-Allow-Origin": CORS_ORIGIN,
  "Access-Control-Allow-Headers": "Content-Type",
  "Access-Control-Allow-Methods": "POST, OPTIONS"
};
const MAX_BYTES = 5 * 1024 * 1024;
const EXTENSION = { "audio/ogg": "ogg", "audio/webm": "webm", "audio/mp4": "m4a", "audio/mpeg": "mp3", "audio/wav": "wav" };
const responder = (statusCode, body) => ({ statusCode, headers: HEADERS, body: JSON.stringify(body) });

exports.handler = async (event) => {
  if (event.httpMethod === "OPTIONS") return { statusCode: 200, headers: HEADERS, body: "" };
  if (event.httpMethod !== "POST") return responder(405, { error: "Usá POST con el audio del tramo." });

  const API_KEY = process.env.OPENAI_API_KEY;
  if (!API_KEY) return responder(500, { error: "Falta configurar OPENAI_API_KEY en Netlify." });

  const audio = Buffer.from(event.body || "", event.isBase64Encoded ? "base64" : "binary");
  if (!audio.length) return responder(400, { error: "El tramo llegó vacío." });
  if (audio.length > MAX_BYTES) return responder(413, { error: "El tramo supera 5 MB." });

  const tipo = String((event.headers && (event.headers["content-type"] || event.headers["Content-Type"])) || "audio/ogg").split(";")[0].trim();
  const form = new FormData();
  form.append("file", new Blob([audio], { type: tipo }), "tramo." + (EXTENSION[tipo] || "ogg"));
  form.append("model", "whisper-1");
  form.append("language", "es");
  form.append("response_format", "json");

  try {
    const res = await fetch("https://api.openai.com/v1/audio/transcriptions", {
      method: "POST",
      headers: { Authorization: `Bearer ${API_KEY}` },
      body: form
    });
    const data = await res.json();
    if (!res.ok || data.error) return responder(502, { error: "Whisper: " + ((data.error && data.error.message) || "HTTP " + res.status) });
    return responder(200, { texto: data.text || "" });
  } catch (err) {
    return responder(502, { error: "No se pudo conectar con Whisper: " + err.message });
  }
};
