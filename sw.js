// Service worker mínimo: solo recibe notificaciones push (no cachea nada,
// así cada deploy se ve al instante).
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", e => e.waitUntil(self.clients.claim()));

self.addEventListener("push", e => {
  let d = { titulo: "DRU Editorial", texto: "Hay una alerta nueva.", url: "/" };
  try { d = { ...d, ...e.data.json() }; } catch (err) { /* payload no-JSON: aviso genérico */ }
  e.waitUntil(self.registration.showNotification(d.titulo, {
    body: d.texto,
    icon: "/assets/icono/dru-192.png",
    data: { url: d.url },
    tag: d.tag || "dru-aviso"
  }));
});

self.addEventListener("notificationclick", e => {
  e.notification.close();
  const destino = new URL((e.notification.data && e.notification.data.url) || "/", self.location.origin).href;
  // App abierta (o recién lanzada por el aviso): se le dice adónde ir y se trae al frente.
  // App cerrada: se abre directo en la alerta.
  e.waitUntil(clients.matchAll({ type: "window", includeUncontrolled: true }).then(lista => {
    const c = lista.find(c => c.url.startsWith(self.location.origin));
    if (!c) return clients.openWindow(destino);
    c.postMessage({ tipo: "dru-abrir", url: destino });
    if ("focus" in c) return c.focus();
  }));
});
