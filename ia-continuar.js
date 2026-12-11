// Evita que las respuestas largas de la IA se corten en silencio.
// ai.js limita cada pedido a 1200 tokens (Netlify corta la función a ~26 s),
// así que una nota de 600+ palabras puede quedar a mitad de frase. Este envoltorio
// de fetch detecta el corte (stop_reason "max_tokens") y pide la continuación;
// si después de varios intentos sigue cortada, lo avisa al final del texto.
(function (root) {
  const RUTAS = ["/.netlify/functions/ai", "/.netlify/functions/openai"];
  const MAX_CONTINUACIONES = 3;
  const PEDIDO_SEGUIR = "Seguí exactamente desde donde cortaste, sin repetir nada ni agregar introducción.";
  const AVISO_CORTE = "\n\n⚠️ La respuesta se cortó por largo. Pedila más corta o en partes.";

  const textoDe = (data) => (data.content || []).map(b => (b.type === "text" ? b.text : "")).join("");

  function esRutaIA(input) {
    const url = typeof input === "string" ? input : (input && input.url) || "";
    return RUTAS.some(r => url.split("?")[0].endsWith(r));
  }

  function conContinuacion(fetchOriginal) {
    return async function (input, init) {
      if (!esRutaIA(input) || !init || typeof init.body !== "string") return fetchOriginal(input, init);
      let pedido;
      try { pedido = JSON.parse(init.body); } catch (e) { return fetchOriginal(input, init); }
      const res = await fetchOriginal(input, init);
      // Con herramientas (búsqueda web) la respuesta tiene bloques que no se pueden continuar así.
      if (!res.ok || (pedido.tools && pedido.tools.length)) return res;
      let data;
      try { data = await res.clone().json(); } catch (e) { return res; }
      if (!data || data.error || data.stop_reason !== "max_tokens") return res;

      let texto = textoDe(data), stop = data.stop_reason;
      const base = pedido.messages || [];
      for (let i = 0; i < MAX_CONTINUACIONES && stop === "max_tokens"; i++) {
        const cuerpo = Object.assign({}, pedido, {
          messages: base.concat([
            { role: "assistant", content: texto.trimEnd() },
            { role: "user", content: PEDIDO_SEGUIR }
          ])
        });
        let extra;
        try {
          const r = await fetchOriginal(input, Object.assign({}, init, { body: JSON.stringify(cuerpo) }));
          extra = await r.json();
        } catch (e) { break; }
        if (!extra || extra.error) break;
        const nuevo = textoDe(extra);
        if (!nuevo) break;
        texto += nuevo;
        stop = extra.stop_reason;
      }
      if (stop === "max_tokens") texto += AVISO_CORTE;
      const salida = Object.assign({}, data, { content: [{ type: "text", text: texto }], stop_reason: stop });
      return new Response(JSON.stringify(salida), { status: 200, headers: { "Content-Type": "application/json" } });
    };
  }

  const api = { conContinuacion, AVISO_CORTE, MAX_CONTINUACIONES };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else {
    root.IAContinuar = api;
    if (typeof root.fetch === "function") root.fetch = conContinuacion(root.fetch.bind(root));
  }
})(typeof window !== "undefined" ? window : globalThis);
