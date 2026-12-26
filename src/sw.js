// The build puts FILES and VERSION on top

const PREFIX = `chromastack ${new URL(self.registration.scope).pathname} `;
const CACHE = PREFIX + VERSION;
const PATIENCE_MS = 4000;

self.addEventListener('install', (e) => {
  // the HTTP cache may hold the last index.html for ten minutes
  const files = FILES.map((f) => new Request(f, { cache: 'reload' }));
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(files)));
});

async function takeOver() {
  const names = await caches.keys();
  await Promise.all(names.filter((n) => n.startsWith(PREFIX) && n !== CACHE).map((n) => caches.delete(n)));
  await self.clients.claim();
}

self.addEventListener('activate', (e) => e.waitUntil(takeOver()));

async function page(request) {
  const kept = (await caches.match(request)) ?? (await caches.match('./'));
  const live = fetch(request, { cache: 'no-cache' });
  if (!kept) return live;
  const slow = new Promise((resolve) => setTimeout(resolve, PATIENCE_MS, kept));
  return Promise.race([live.then((r) => (r.ok ? r : kept)).catch(() => kept), slow]);
}

self.addEventListener('fetch', (e) => {
  const { request } = e;
  if (request.method !== 'GET' || !request.url.startsWith(self.registration.scope)) return;
  e.respondWith(
    request.mode === 'navigate' ? page(request) : caches.match(request).then((hit) => hit ?? fetch(request)),
  );
});
