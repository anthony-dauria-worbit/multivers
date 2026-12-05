// Service worker minimal : rend l'application installable et affiche la dernière version
// connue si le réseau est coupé. Stratégie « réseau d'abord » pour toujours avoir les mises à jour.
// Chemins relatifs : fonctionne à la racine d'un domaine comme dans un sous-dossier (GitHub Pages).
const CACHE = "multivers-v1";

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll(["./", "./manifest.json", "./icon-192.png"])).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);
  // Les appels au serveur (autre domaine, ou /api) ne sont jamais mis en cache.
  if (event.request.method !== "GET" || url.origin !== location.origin || url.pathname.includes("/api/")) return;
  event.respondWith(
    fetch(event.request)
      .then((res) => {
        if (res.ok) {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(event.request, copy));
        }
        return res;
      })
      .catch(() => caches.match(event.request).then((r) => r || caches.match(self.registration.scope))),
  );
});
