'use strict';
// 아이폰, 아이패드 앱에서 main.js와 preload.js를 대신하는 부분: 저장, API 키, API 호출, 기기 연동, 업데이트.
// 이 기기의 IndexedDB에 저장하고, 키와 토큰은 이 기기에서만 쓸 수 있는 암호 열쇠로 잠가 둔다.
{
  const VERSION = '__VERSION__'; // tools/web.js가 넣는다
  const root = document.documentElement;
  root.classList.add('web');

  /* ── 저장 ── */
  const DB = new Promise((res, rej) => {
    const r = indexedDB.open('redsheet', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('kv');
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
  const run = async (mode, f) => {
    const t = (await DB).transaction('kv', mode),
      q = f(t.objectStore('kv'));
    return new Promise((res, rej) => {
      t.oncomplete = () => res(q.result);
      t.onerror = t.onabort = () => rej(t.error);
    });
  };
  const get = (k) => run('readonly', (s) => s.get(k));
  const set = (k, v) => run('readwrite', (s) => (v == null ? s.delete(k) : s.put(v, k)));
  const okData = (d) => !!d && typeof d === 'object' && Array.isArray(d.sets);
  /* 앱을 나가는 순간에는 IndexedDB가 못 끝낼 수 있어 localStorage에도 한 번 적어 둔다 */
  const late = (d) => {
    try {
      localStorage.setItem('late', JSON.stringify({ t: Date.now(), d }));
    } catch {}
  };
  const readLate = () => {
    try {
      return JSON.parse(localStorage.getItem('late'));
    } catch {
      return null;
    }
  };
  const save = async (d) => {
    if (!okData(d)) return false;
    const t = Date.now();
    await set('data', { t, d });
    if (readLate()?.t <= t) localStorage.removeItem('late'); // 저장하는 사이에 새로 적어 둔 것은 남긴다
    return true;
  };
  const load = async () => {
    const a = await get('data'),
      b = readLate();
    if (okData(b?.d) && b.t > (a?.t || 0)) {
      await save(b.d);
      return b.d;
    }
    return okData(a?.d) ? a.d : { v: 1, sets: [], cfg: {}, days: {}, covered: [] };
  };

  /* ── 암호: 꺼내 볼 수 없는 열쇠를 만들어 두고 그것으로만 잠그고 푼다 ── */
  const { fail, ring } = Api((...a) => fetch(...a), true);
  const lock = (async () => {
    const had = await get('lock');
    if (had) return had;
    const k = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
    await set('lock', k);
    return k;
  })();
  lock.catch(() => {});
  const seal = async (t) => {
    try {
      const iv = crypto.getRandomValues(new Uint8Array(12));
      return { iv, x: await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await lock, new TextEncoder().encode(t)) };
    } catch {
      throw fail('keychain');
    }
  };
  const unseal = async (s) => {
    try {
      return new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: s.iv }, await lock, s.x));
    } catch {
      throw fail('keychain');
    }
  };
  const id = () => crypto.randomUUID();
  const keys = ring({ read: () => get('keys'), write: (v) => set('keys', v), seal, unseal, id });
  const sync = Sync.make({ fetch: (...a) => fetch(...a), read: () => get('sync'), write: (v) => set('sync', v), seal, unseal, id });

  /* ── 업데이트: 새 버전이 올라오면 sw.js가 미리 받아 두고, 화면이 때를 봐서 바꾼다 ── */
  let reg = null,
    tell = () => {},
    ready = null;
  const ask1 = (w) =>
    new Promise((res) => {
      const c = new MessageChannel();
      c.port1.onmessage = (e) => res(e.data);
      w.postMessage('version', [c.port2]);
      setTimeout(() => res(null), 2000);
    });
  const found = async () => {
    const w = reg?.waiting;
    if (!w || !navigator.serviceWorker.controller) return;
    const v = await ask1(w);
    if (v && v.version !== VERSION) tell((ready = v));
  };
  const look = async () => {
    if (!reg) return;
    await reg.update();
    const w = reg.installing;
    if (w) await new Promise((res) => w.addEventListener('statechange', () => /installed|redundant/.test(w.state) && res()));
    await found();
  };
  if ('serviceWorker' in navigator) {
    let had = !!navigator.serviceWorker.controller;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (had) location.reload();
      had = true;
    });
    navigator.serviceWorker
      .register('sw.js')
      .then((r) => {
        reg = r;
        found();
        r.addEventListener('updatefound', () => r.installing?.addEventListener('statechange', found));
      })
      .catch(() => {});
    const see = () => !document.hidden && look().catch(() => {});
    document.addEventListener('visibilitychange', see);
    setInterval(see, 10 * 60 * 1000);
  }

  /* ── 화면과 잇기 ── */
  const wrap = (f) => async (...a) => {
    try {
      return { ok: true, v: await f(...a) };
    } catch (x) {
      return { ok: false, code: typeof x?.code === 'string' ? x.code : 'server', detail: x?.detail || '' };
    }
  };
  /* 브라우저는 막힌 주소와 끊긴 인터넷을 똑같이 알려 준다. 인터넷이 되는데 직접 넣은 주소가 안 되면 막힌 것으로 본다 */
  const reach = (f, own) =>
    wrap(async (...a) => {
      try {
        return await f(...a);
      } catch (x) {
        if (x?.code === 'network' && navigator.onLine && (await own(...a))) x.code = 'blocked';
        throw x;
      }
    });
  const custom = async (x) => {
    const k = await keys.list();
    return k.list.find((y) => y.id === (x || k.active))?.provider === 'custom';
  };
  const day = () => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  };
  const LINKS = {
    gemini: 'https://aistudio.google.com/apikey',
    openai: 'https://platform.openai.com/api-keys',
    claude: 'https://platform.claude.com/settings/keys',
    ...Sync.LINKS,
  };
  let was = null;
  try {
    was = JSON.parse(sessionStorage.getItem('resume'));
    sessionStorage.removeItem('resume');
  } catch {}
  const running = new Map();
  let onText = () => {};
  const apple = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  window.native = {
    web: true,
    mac: false,
    tab: apple && !navigator.standalone && !matchMedia('(display-mode: standalone)').matches, // 홈 화면에 넣기 전, Safari에서 연 것
    load: wrap(load),
    save: wrap(save),
    saveNow: (d) => {
      late(d);
      save(d).catch(() => {});
      return true;
    },
    keys: wrap(keys.list),
    addKey: reach(keys.add, (o) => o?.provider === 'custom'),
    setKey: wrap(keys.set),
    models: reach(keys.models, custom),
    dropKey: wrap(keys.drop),
    ask: reach(
      async (n, prompt) => {
        const c = new AbortController();
        running.set(n, c);
        try {
          return await keys.ask(prompt, c.signal, (d) => onText(n, d));
        } finally {
          running.delete(n);
        }
      },
      () => custom(),
    ),
    cancel: (n) => running.get(n)?.abort(),
    exportFile: wrap(async (kind, text) => {
      const csv = kind === 'csv',
        f = new File([(csv ? '﻿' : '') + text], `단어장 ${day()}.${csv ? 'csv' : 'json'}`, { type: csv ? 'text/csv' : 'application/json' });
      if (apple && navigator.canShare?.({ files: [f] })) {
        try {
          await navigator.share({ files: [f] });
          return true;
        } catch (e) {
          if (e.name === 'AbortError') return false;
          throw e;
        }
      }
      const a = document.createElement('a');
      a.href = URL.createObjectURL(f);
      a.download = f.name;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 60000);
      return true;
    }),
    importFile: wrap(
      () =>
        new Promise((res, rej) => {
          const i = document.createElement('input');
          i.type = 'file';
          i.accept = '.json,application/json';
          i.oncancel = () => res(null);
          i.onchange = async () => {
            try {
              const d = JSON.parse(await i.files[0].text());
              if (!okData(d)) throw 0;
              res(d);
            } catch {
              rej(fail('bad_file'));
            }
          };
          i.click();
        }),
    ),
    link: async (k) => {
      if (Object.hasOwn(LINKS, k)) window.open(LINKS[k], '_blank', 'noopener');
      return { ok: true };
    },
    syncInfo: wrap(sync.info),
    syncOn: wrap(sync.on),
    syncOff: wrap(sync.off),
    sync: wrap(async (d) => {
      await save(d); // 올리기 전에 이 기기에 먼저 저장한다
      const r = await sync.run(d);
      return structuredClone(r);
    }),
    syncCode: wrap(async () => navigator.clipboard.writeText(await sync.code())),
    copy: wrap((t) => navigator.clipboard.writeText(t)),
    clip: wrap(async () => ''), // 아이폰은 읽을 때마다 붙여넣기 확인이 떠서 쓰지 않는다
    onText: (f) => (onText = f),
    onTab: () => {},
    onFull: () => {},
    look: wrap(async () => {}), // 맥 창에만 필요하다
    version: wrap(async () => ({ version: VERSION, ready: ready?.version || null, notes: ready?.notes || '', resume: was })),
    checkUpdate: wrap(async () => {
      if (!reg) return { state: 'none' };
      await look();
      return { state: ready ? 'ready' : 'latest', version: ready?.version };
    }),
    applyUpdate: async (at) => {
      try {
        sessionStorage.setItem('resume', JSON.stringify(at)); // 새로 고친 뒤 보던 자리로 돌아온다
      } catch {}
      if (reg?.waiting) reg.waiting.postMessage('apply');
      else location.reload();
      return { ok: true };
    },
    onUpdate: (f) => {
      tell = f;
      if (ready) f(ready);
    },
  };
  navigator.storage?.persist?.().catch(() => {});

  /* ── 화면 맞추기 ── */
  // 글자판이 올라오면 보이는 높이에 맞춘다
  const vv = window.visualViewport;
  // 글자를 넣는 칸인지. 체크·라디오·단추 같은 것은 뺀다
  const typing = (el) => {
    if (!el) return false;
    if (el.isContentEditable) return true;
    if (el.tagName === 'TEXTAREA') return true;
    if (el.tagName !== 'INPUT') return false;
    return !/^(checkbox|radio|range|button|submit|reset|file|color|image|hidden)$/i.test(el.type);
  };
  const fit = () => {
    if (vv?.scale > 1.01) return; // 손가락으로 확대한 때
    // 아이폰 PWA에서는 자판이 올라올 때 innerHeight도 같이 줄어 뷰포트 차이로는 가릴 수 없다. 포커스로 본다
    const up = typing(document.activeElement);
    root.classList.toggle('typing', up);
    if (up && vv) root.style.setProperty('--vh', vv.height + 'px');
    else root.style.removeProperty('--vh');
    if (up) {
      scrollTo(0, 0);
      const a = document.activeElement;
      // 문제 풀기(.q)는 레이아웃이 자판 위 높이에 꼭 맞춰져 있다. 맨 위에서 시작하고 입력칸을 맞춘다
      if (a?.closest?.('.q')) {
        document.getElementById('main').scrollTop = 0;
        a?.scrollIntoView?.({ block: 'nearest' });
      }
      // 그 밖의 입력칸은 아이폰이 저절로 자리를 맞춰 준다. 우리가 또 scrollIntoView를 부르면
      // nearest가 입력칸을 뷰포트 '아래 끝'에 붙이면서 메인이 끝까지 내려가는 일이 생긴다
    }
  };
  document.addEventListener('focusin', fit);
  // 포커스가 빠지는 순간에는 activeElement가 아직 그 입력칸일 수 있어 다음 프레임에 본다
  document.addEventListener('focusout', () => requestAnimationFrame(fit));
  vv?.addEventListener('resize', fit);
  // 위쪽 상태 막대의 색을 배경색과 같게 한다
  const bar = () => {
    let m = document.querySelector('meta[name=theme-color]');
    if (!m) {
      m = document.createElement('meta');
      m.name = 'theme-color';
      document.head.append(m);
    }
    m.content = getComputedStyle(document.body).backgroundColor;
  };
  new MutationObserver(bar).observe(root, { attributes: true, attributeFilter: ['style', 'data-color', 'data-theme'] });
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', bar);
  addEventListener('load', bar);
  // 내용만큼 늘어나는 글 칸을 모르는 브라우저에서는 높이를 직접 맞춘다
  if (!CSS.supports('field-sizing', 'content')) {
    const grow = (t) => {
      t.style.height = 'auto';
      t.style.height = t.scrollHeight + t.offsetHeight - t.clientHeight + 'px';
    };
    document.addEventListener('input', (e) => e.target.matches?.('.wf textarea') && grow(e.target));
    new MutationObserver(() => document.querySelectorAll('.wf textarea').forEach((t) => t.style.height || grow(t))).observe(document.getElementById('dlg'), { childList: true, subtree: true });
  }
  if (!CSS.supports('color', 'light-dark(#000, #fff)')) {
    window.native.load = () => new Promise(() => {});
    document.getElementById('main').innerHTML =
      '<section class="load" style="background:#fff;color:#1b1416"><h1>업데이트가 필요해요</h1><p>설정 > 일반 > 소프트웨어 업데이트에서 iOS 17.5 이상으로 올려 주세요.</p></section>';
  }
}
