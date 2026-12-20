'use strict';
// 아이폰 앱을 인터넷 없이도 열리게 하고, 새 버전을 미리 받아 두는 부분. 아래 세 줄은 tools/web.js가 채운다.
const VERSION = '1.0.28';
const NOTES = '자동 생성이 숙어·구동사로 몰리던 것 고침 — 품사를 고루 섞은 낱말 위주로 뽑고, 숙어는 자연스레 끼울 때만 드물게 넣게 함. 문제 풀이에 \'이전 문제로\' 단추를 넣어 바로 전 문제로 되돌아가 다시 풀 수 있게 하고, 되돌릴 때 채점과 틀린 단어 목록도 함께 되살림';
const FILES = {
  "index.html": "6f119afef2047982ab9c63d372eb713a2e31288430b3fb636649f938ec7bcb12",
  "native.js": "87a1b1b74ff4860942923b263f875d5338bfaa65276adb42add323f2562ce11b",
  "manifest.webmanifest": "dd9a9c89be429ea60ec55b5ffdfe2071ef38edd426f9daedbd1f705fa63ae553",
  "fonts/fonts.css": "2a2fa14fc32a880f2c992fa7de878f76a652b38aace2116f91417fceaed1fc90",
  "app.js": "6066a7a2c746c5ce9792df1533c211b2323c2145e715090a5eb04331a7c28b9f",
  "api.js": "1e34207329a1d27a1d57c92f36da7b1edf28a60ed945628fe8146f8e370e493b",
  "sync.js": "4e3935b15f8a351b06a7101717fd4f092d913b64ed04c22e4e6315596cf6e747",
  "qr.js": "ce683675d553b9548cb470ba7991054cf8b6b2bfd48d837236482f0ad88d1501",
  "style.css": "19f4659582bd47cd0c1089b1df6b75c6ee99d30b705f784032bb3a97aca7c934",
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
