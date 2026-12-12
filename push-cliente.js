// Avisos en el teléfono (web push). Registra el service worker y guarda la suscripción
// del dispositivo en Supabase a través de /.netlify/functions/push-suscripcion.
(function () {
  const FN = "/.netlify/functions/push-suscripcion";

  function soportado() {
    return "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
  }
  function esIOS() {
    return /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  }
  function instalada() {
    return window.matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
  }
  function claveABytes(b64) {
    const pad = "=".repeat((4 - (b64.length % 4)) % 4);
    const raw = atob((b64 + pad).replace(/-/g, "+").replace(/_/g, "/"));
    return Uint8Array.from(raw, c => c.charCodeAt(0));
  }
  function estado(txt) {
    const el = document.getElementById("push-status");
    if (el) el.textContent = txt;
  }
  function boton(activo) {
    const b = document.getElementById("push-btn");
    if (!b) return;
    b.dataset.activo = activo ? "1" : "";
    b.textContent = activo ? "Desactivar avisos en este teléfono" : "Activar avisos en este teléfono";
  }

  async function registro() {
    return navigator.serviceWorker.register("/sw.js");
  }

  async function refrescar() {
    if (!document.getElementById("push-btn")) return;
    if (!soportado()) {
      boton(false);
      estado(esIOS() && !instalada()
        ? "En iPhone: abrí la app en Safari, tocá Compartir y después \"Agregar a inicio\". Entrá desde ese ícono y volvé acá."
        : "Este navegador no permite avisos. Probá con Chrome en Android o con la app agregada a inicio en iPhone.");
      return;
    }
    const reg = await registro();
    const sub = await reg.pushManager.getSubscription();
    boton(!!sub);
    if (Notification.permission === "denied") estado("Los avisos están bloqueados para esta página. Habilitalos en los ajustes del teléfono.");
    else estado(sub ? "Este teléfono recibe los avisos de alertas y de Agenda ahora." : "Este teléfono todavía no recibe avisos.");
  }

  async function activar() {
    const cfg = await fetch(FN).then(r => r.json()).catch(() => ({}));
    if (!cfg.configured || !cfg.publicKey) { estado("Los avisos todavía no están configurados en el servidor."); return; }
    const permiso = await Notification.requestPermission();
    if (permiso !== "granted") { estado("No se dio permiso para avisos. Podés habilitarlo en los ajustes del teléfono."); return; }
    const reg = await registro();
    await navigator.serviceWorker.ready;
    const sub = (await reg.pushManager.getSubscription()) ||
      await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: claveABytes(cfg.publicKey) });
    const r = await fetch(FN, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "alta", subscription: sub.toJSON(), autor: (typeof currentUser !== "undefined" && currentUser && currentUser.name) || "", agente: navigator.userAgent.slice(0, 200) })
    });
    if (!r.ok) { estado("No se pudo guardar este teléfono. Probá de nuevo en un rato."); return; }
    boton(true);
    estado("Listo. Este teléfono va a recibir los avisos.");
  }

  async function desactivar() {
    const reg = await registro();
    const sub = await reg.pushManager.getSubscription();
    if (sub) {
      await fetch(FN, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "baja", subscription: sub.toJSON() }) }).catch(() => {});
      await sub.unsubscribe();
    }
    boton(false);
    estado("Este teléfono ya no recibe avisos.");
  }

  window.togglePush = async function () {
    const b = document.getElementById("push-btn");
    if (b) b.disabled = true;
    try {
      if (!soportado()) return refrescar();
      if (b && b.dataset.activo) await desactivar(); else await activar();
    } catch (e) {
      estado("No se pudo completar: " + (e && e.message ? e.message : e));
    } finally {
      if (b) b.disabled = false;
    }
  };
  window.refrescarPush = function () { refrescar().catch(() => {}); };

  if (soportado()) registro().catch(() => {});

  // Al tocar un aviso: abre la sección y la alerta o el tema que lo disparó (?pagina=alertas&alerta=12,13 o ?pagina=agenda&tema=5).
  // Si todavía no hay sesión, espera al login (initApp llama a abrirDestinoAviso).
  let destino = null;
  function leerDestino(url) {
    const p = new URL(url, location.href).searchParams;
    const pagina = p.get("pagina");
    if (!pagina || !document.getElementById("page-" + pagina)) return null;
    const alertas = (p.get("alerta") || "").split(",").map(Number).filter(n => n > 0);
    const tema = Number(p.get("tema")) || null;
    return { pagina, alertas, tema };
  }
  window.abrirDestinoAviso = function () {
    if (!destino || typeof currentUser === "undefined" || !currentUser || typeof showPage !== "function") return;
    const d = destino;
    destino = null;
    if (d.alertas.length) window.alertasFoco = d.alertas;
    if (d.tema) window.temaFoco = d.tema;
    const nav = Array.from(document.querySelectorAll(".sb-item")).find(n => (n.getAttribute("onclick") || "").includes("'" + d.pagina + "'"));
    showPage(d.pagina, nav);
  };
  destino = leerDestino(location.href);
  if (destino) history.replaceState(null, "", location.pathname);
  if ("serviceWorker" in navigator) navigator.serviceWorker.addEventListener("message", e => {
    if (!e.data || e.data.tipo !== "dru-abrir") return;
    destino = leerDestino(e.data.url);
    window.abrirDestinoAviso();
  });
})();
