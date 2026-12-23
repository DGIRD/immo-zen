// Service worker Immo-Zen – généré au build.
// Stratégie : seuls les fichiers statiques de l'application sont mis en cache.
// Les appels à Supabase (données privées) ne sont JAMAIS mis en cache par le service worker.
const CACHE = 'immo-zen-__CACHE_VERSION__';
const FILES = __FILES__;
// « Partager » vers Immo-Zen (Android) : voir src/domain/sharedListing.ts
const SHARE_CACHE = 'immozen-partage';

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE && k !== SHARE_CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  const url = new URL(req.url);
  if (req.method === 'POST' && url.origin === self.location.origin && url.pathname === new URL('partage', self.registration.scope).pathname) {
    event.respondWith(receiveShare(req));
    return;
  }
  if (req.method !== 'GET') return;
  if (url.origin !== self.location.origin) return; // API Supabase, CDN… : pas de cache
  if (req.mode === 'navigate') {
    event.respondWith(fetch(req).catch(() => caches.match('index.html')));
    return;
  }
  event.respondWith(caches.match(req).then((hit) => hit || fetch(req)));
});

/** Annonce partagée (lien, texte, captures) : rangée pour la nouvelle fiche, qui la lit au démarrage. */
async function receiveShare(req) {
  const target = new URL('./#/bien/nouveau?depuis=partage', self.registration.scope).toString();
  try {
    const form = await req.formData();
    const str = (k) => String(form.get(k) ?? '').slice(0, 20000);
    const files = form.getAll('captures').filter((f) => typeof f === 'object' && f && /^image\//.test(f.type)).slice(0, 8);
    await caches.delete(SHARE_CACHE);
    const cache = await caches.open(SHARE_CACHE);
    await Promise.all(files.map((f, i) => cache.put(`partage/capture-${i}`, new Response(f, { headers: { 'content-type': f.type } }))));
    await cache.put('partage/infos', new Response(JSON.stringify({ title: str('title'), text: str('text'), url: str('url'), count: files.length, at: Date.now() }), { headers: { 'content-type': 'application/json' } }));
  } catch (e) {
    // envoi illisible : la fiche s'ouvre quand même, vide
  }
  return Response.redirect(target, 303);
}

self.addEventListener('message', (event) => {
  if (event.data === 'purge-private-cache') {
    // Rien de privé n'est stocké ici ; message conservé pour la symétrie avec la déconnexion.
    event.ports?.[0]?.postMessage('ok');
  }
});
