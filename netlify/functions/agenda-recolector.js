// Función programada (cada 5 min, ver netlify.toml): recolecta titulares de los medios
// entrerrianos, revisa las alertas por palabra y agrupa en temas para "Agenda ahora".
const { runRecolector, planCorrida } = require("../lib/agenda-run");

exports.handler = async () => {
  try {
    const now = Date.now();
    const r = await runRecolector(now, planCorrida(now));
    console.log("agenda-recolector:", JSON.stringify(r));
    return { statusCode: 200, body: JSON.stringify(r) };
  } catch (err) {
    console.error("agenda-recolector error:", err.message);
    return { statusCode: 500, body: JSON.stringify({ error: err.message }) };
  }
};
