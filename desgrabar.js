// Desgrabador: comprime el audio (o el audio de un video) en el navegador a mono Opus 32 kbps
// —Whisper trabaja internamente en mono 16 kHz, así que no pierde nada para transcribir—,
// lo corta en tramos de 3 minutos y los transcribe de a tres en paralelo vía
// /.netlify/functions/transcribir (la API key queda en el servidor).
import * as MB from "./vendor/mediabunny-1.65.1.min.mjs";

const D = window.DesgrabarCore;
const EN_PARALELO = 3;

async function abrir(file) {
  const input = new MB.Input({ formats: MB.ALL_FORMATS, source: new MB.BlobSource(file) });
  const pista = await input.getPrimaryAudioTrack();
  if (!pista) throw new Error("El archivo no tiene audio.");
  if (!(await pista.canDecode())) throw new Error("Este navegador no puede leer el audio de este archivo. Probá con MP3, WAV o M4A.");
  return input;
}

async function analizar(file) {
  const input = await abrir(file);
  return { duracion: await input.computeDuration() };
}

let formatoSalida = null;   // Opus en Ogg si el navegador lo codifica; si no, AAC en M4A
async function formato() {
  if (!formatoSalida) {
    formatoSalida = (await MB.canEncodeAudio("opus", { numberOfChannels: 1 }))
      ? { codec: "opus", crear: () => new MB.OggOutputFormat(), tipo: "audio/ogg" }
      : { codec: "aac", crear: () => new MB.Mp4OutputFormat(), tipo: "audio/mp4" };
  }
  return formatoSalida;
}

async function comprimirTramo(file, tramo) {
  const f = await formato();
  const input = await abrir(file);
  const output = new MB.Output({ format: f.crear(), target: new MB.BufferTarget() });
  const conv = await MB.Conversion.init({
    input, output,
    trim: { start: tramo.inicio, end: tramo.fin },
    video: { discard: true },
    audio: { codec: f.codec, numberOfChannels: 1, bitrate: 32000, forceTranscode: true }
  });
  if (!conv.isValid) throw new Error("No se pudo preparar el audio del tramo.");
  await conv.execute();
  return new Blob([output.target.buffer], { type: f.tipo });
}

async function transcribirTramo(blob) {
  for (let intento = 1; ; intento++) {
    try {
      const res = await fetch("/.netlify/functions/transcribir", { method: "POST", headers: { "Content-Type": blob.type }, body: blob });
      const data = await res.json();
      if (!res.ok || data.error) throw new Error(data.error || "HTTP " + res.status);
      return data.texto;
    } catch (e) {
      if (intento >= 2) throw e;             // un reintento por tramo ante cortes de red
      await new Promise((r) => setTimeout(r, 1500));
    }
  }
}

// alAvanzar({ hechos, total, etapa }) — etapa: "comprimiendo" | "transcribiendo"
async function transcribirArchivo(file, { alAvanzar } = {}) {
  if (file.size > D.LIMITE_BYTES) throw new Error("El archivo supera 1 GB.");
  const { duracion } = await analizar(file);
  if (duracion > D.LIMITE_SEGUNDOS) throw new Error("El audio dura más de 3 horas.");
  const partes = D.tramos(duracion);
  const textos = new Array(partes.length);
  let hechos = 0;
  const avisar = (etapa) => alAvanzar && alAvanzar({ hechos, total: partes.length, etapa });
  const enCurso = new Set();
  for (let i = 0; i < partes.length; i++) {
    avisar("comprimiendo");
    const blob = await comprimirTramo(file, partes[i]);
    const p = transcribirTramo(blob).then((t) => { textos[i] = t; hechos++; avisar("transcribiendo"); });
    enCurso.add(p); p.finally(() => enCurso.delete(p));
    if (enCurso.size >= EN_PARALELO) await Promise.race(enCurso);
  }
  await Promise.all(enCurso);
  return { texto: D.unirTranscripciones(textos), duracion, tramos: partes.length };
}

window.Desgrabar = { analizar, transcribirArchivo, _comprimirTramo: comprimirTramo };
