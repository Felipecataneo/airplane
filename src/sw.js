// Modelo do service worker; tools/pwa.ts preenche os três valores abaixo no build.
const SHELL = 'app-__VERSION__', FILES = __SHELL__, SCENES = __SCENES__, LAND = 'cenarios';

self.addEventListener('install', e => {
  e.waitUntil(caches.open(SHELL).then(c => c.addAll(FILES.map(f => new Request(f, { cache: 'reload' })))).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) if (k.startsWith('app-') && k !== SHELL) await caches.delete(k);
    // cenário refeito ganha outro hash: descarta só os arquivos que mudaram
    const c = await caches.open(LAND);
    for (const r of await c.keys()) { const u = new URL(r.url); if (SCENES[u.pathname] !== u.searchParams.get('v')) await c.delete(r); }
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin) return;
  if (e.request.mode === 'navigate') return e.respondWith(page(e));
  if (SCENES[u.pathname]) return e.respondWith(land(u.pathname, e));
  e.respondWith(caches.match(e.request, { ignoreSearch: true, ignoreVary: true }).then(r => r ?? fetch(e.request)));
});

/** Página: rede primeiro, para a versão nova entrar logo; sem rede em 3 s, a guardada. */
async function page(e) {
  const saved = () => caches.match('/', { ignoreVary: true });
  const net = fetch(e.request).then(r => (r.ok || r.type === 'opaqueredirect' ? r : saved().then(s => s ?? r)));
  const late = new Promise(ok => setTimeout(ok, 3000)).then(saved).then(r => r ?? net);
  return Promise.race([net, late]).catch(async () => (await saved()) ?? Response.error());
}

/** Cenário: guardado primeiro. O que for baixado para voar já fica para usar sem internet. */
async function land(path, e) {
  const key = `${path}?v=${SCENES[path]}`, c = await caches.open(LAND), hit = await c.match(key, { ignoreVary: true });
  if (hit) return hit;
  const r = await fetch(key);
  if (r.ok) e.waitUntil(c.put(key, r.clone()).catch(() => { /* sem espaço: segue sem guardar */ }));
  return r;
}
