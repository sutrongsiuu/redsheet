'use strict';
// 아이폰 앱을 인터넷 없이도 열리게 하고, 새 버전을 미리 받아 두는 부분. 아래 세 줄은 tools/web.js가 채운다.
const VERSION = '1.0.22';
const NOTES = '휴대폰 카드 화면에서 메인을 아예 잠궈 아이폰이 메인을 밀어 카드가 위로 올라가는 일을 뿌리까지 막고, 뜻 위의 여백도 없애 시트가 영단어 묶음 바로 아래에서 시작';
const FILES = {
  "index.html": "6f119afef2047982ab9c63d372eb713a2e31288430b3fb636649f938ec7bcb12",
  "native.js": "684070bca59f538b010d3cea09e44e354f7abd42506d124a492b62cd75782113",
  "manifest.webmanifest": "dd9a9c89be429ea60ec55b5ffdfe2071ef38edd426f9daedbd1f705fa63ae553",
  "fonts/fonts.css": "2a2fa14fc32a880f2c992fa7de878f76a652b38aace2116f91417fceaed1fc90",
  "app.js": "89b5862ec48c1d0dfb6c31324d5abfebfd0ba8f4c88929e1a8e969e1aae68db1",
  "api.js": "1e34207329a1d27a1d57c92f36da7b1edf28a60ed945628fe8146f8e370e493b",
  "sync.js": "4e3935b15f8a351b06a7101717fd4f092d913b64ed04c22e4e6315596cf6e747",
  "qr.js": "ce683675d553b9548cb470ba7991054cf8b6b2bfd48d837236482f0ad88d1501",
  "style.css": "0cfe77f0a5ab895ec08385dcc7a0e206bf2205a4513befb01acdf0fdf9da2cd0",
  "icon-180.png": "549aa60f12f2432b902f2427a2f85ac9eebc3f35f37f9b6b89a4b76106eb027a",
  "icon-192.png": "f7bca98e7f6cfb7a3c000a262315a1ebad6ffcc092dde29850a2f9fb59200b1a",
  "icon-512.png": "e5a29870f72780db42962c6d68ca643e4cb9905861b886639a505a45832fc2a1"
};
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
