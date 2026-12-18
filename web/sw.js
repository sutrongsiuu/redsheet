'use strict';
// 아이폰 앱을 인터넷 없이도 열리게 하고, 새 버전을 미리 받아 두는 부분. 아래 세 줄은 tools/web.js가 채운다.
const VERSION = '__VERSION__';
const NOTES = '__NOTES__';
const FILES = {}; /* __FILES__ 파일 이름: 내용 확인 값 */
const APP = 'app-' + VERSION;
const FONT = 'fonts';
const here = (p) => new URL(p, self.registration.scope).href;

const hash = async (b) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', b))].map((x) => x.toString(16).padStart(2, '0')).join('');
/* 올라간 직후에는 옛 파일이 섞여 올 수 있다. 하나라도 다르면 이번에는 바꾸지 않고 다음에 다시 받는다 */
self.addEventListener('install', (e) =>
  e.waitUntil(
    (async () => {
      const c = await caches.open(APP);
      await Promise.all(
        Object.entries(FILES).map(async ([p, sum]) => {
          const r = await fetch(here(p), { cache: 'reload' });
          const b = await r.arrayBuffer();
          if (!r.ok || (await hash(b)) !== sum) throw new Error('바뀐 파일: ' + p);
          await c.put(here(p), new Response(b, { headers: { 'content-type': r.headers.get('content-type') || '' } }));
        }),
      );
    })(),
  ),
);
self.addEventListener('activate', (e) =>
  e.waitUntil(
    (async () => {
      for (const k of await caches.keys()) if (k !== APP && k !== FONT) await caches.delete(k);
      await self.clients.claim();
    })(),
  ),
);
self.addEventListener('message', (e) => {
  if (e.data === 'version') e.ports[0].postMessage({ version: VERSION, notes: NOTES });
  if (e.data === 'apply') self.skipWaiting();
});
/* 앱 파일은 받아 둔 것을 쓰고, 글꼴은 처음 쓸 때 받아 둔다. GitHub와 API로 가는 요청은 건드리지 않는다 */
self.addEventListener('fetch', (e) => {
  const q = e.request,
    u = new URL(q.url);
  if (q.method !== 'GET' || u.origin !== location.origin || !q.url.startsWith(self.registration.scope)) return;
  e.respondWith(
    (async () => {
      if (q.mode === 'navigate') return (await caches.match(here('index.html'), { cacheName: APP })) || fetch(q);
      const key = u.origin + u.pathname,
        hit = await caches.match(key, { cacheName: /\.woff2$/.test(key) ? FONT : APP });
      if (hit) return hit;
      const r = await fetch(q);
      if (r.ok && /\.woff2$/.test(key)) {
        const copy = r.clone();
        e.waitUntil(caches.open(FONT).then((c) => c.put(key, copy)));
      }
      return r;
    })(),
  );
});
