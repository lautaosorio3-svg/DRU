// Lógica pura del Desgrabador: división del audio en tramos y unión de las transcripciones.
// Whisper acepta hasta 25 MB por archivo; comprimido y en tramos de 2 minutos no hay tope práctico.
(function (root) {
  const LARGO_TRAMO = 120;            // s: ~470 KB en Opus 32 kbps; Whisper tarda ~10 s (Netlify corta a ~26 s)
  const RESTO_MINIMO = 30;            // s: un resto más corto se suma al tramo anterior
  const LIMITE_BYTES = 1024 ** 3;     // 1 GB
  const LIMITE_SEGUNDOS = 3 * 3600;   // 3 horas

  function tramos(duracion, largo = LARGO_TRAMO) {
    if (!(duracion > 0)) throw new Error("La duración del audio no es válida.");
    const out = [];
    for (let inicio = 0; inicio < duracion; inicio += largo) out.push({ inicio, fin: Math.min(inicio + largo, duracion) });
    const ultimo = out[out.length - 1];
    if (out.length > 1 && ultimo.fin - ultimo.inicio < RESTO_MINIMO) { out.pop(); out[out.length - 1].fin = duracion; }
    return out;
  }

  const unirTranscripciones = (textos) => textos.map((t) => String(t || "").trim()).filter(Boolean).join(" ");

  function formatoDuracion(s) {
    if (s < 60) return Math.round(s) + " s";
    const min = Math.round(s / 60), h = Math.floor(min / 60), m = min % 60;
    return h ? `${h} h${m ? " " + m + " min" : ""}` : `${min} min`;
  }

  const api = { LARGO_TRAMO, LIMITE_BYTES, LIMITE_SEGUNDOS, tramos, unirTranscripciones, formatoDuracion };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.DesgrabarCore = api;
})(this);
