'use strict';
// 앱을 켜는 부분. 설치할 때 한 번 들어가고, 업데이트로는 바뀌지 않는다.
// 배포된 새 버전을 찾아 서명을 확인한 뒤 내려받고, 다음에 켤 때 가장 새 버전으로 연다.
// 새 버전이 화면을 띄우지 못하면 다음 실행 때 이전 버전으로 돌아간다.
const { app, net } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

app.setName('RedSheet');
const TEST = process.defaultApp && process.env.REDSHEET_TEST ? JSON.parse(process.env.REDSHEET_TEST) : null;
const DEV = process.env.REDSHEET_DEV || null; // dev.sh가 넣어 주는 작업 폴더
const HOME = TEST?.dir || path.join(app.getPath('appData'), 'RedSheet');
const DIR = DEV ? HOME + '-dev' : HOME;
fs.mkdirSync(DIR, { recursive: true });
app.setPath('userData', DIR);
const only = app.requestSingleInstanceLock(); // 이미 열려 있으면 그 창을 앞으로 부르고 끝낸다
if (!only) app.quit();

const BUILTIN = path.join(__dirname, 'app');
const VERSIONS = path.join(DIR, 'versions');
const STATE = path.join(DIR, 'update.json');
const read = (f) => {
  try {
    return JSON.parse(fs.readFileSync(f, 'utf8'));
  } catch {
    return null;
  }
};
const okVer = (v) => /^\d{1,5}\.\d{1,5}\.\d{1,5}$/.test(String(v));
const cmp = (a, b) => {
  const x = a.split('.').map(Number);
  const y = b.split('.').map(Number);
  return x[0] - y[0] || x[1] - y[1] || x[2] - y[2];
};
const state = () => {
  const s = read(STATE) || {};
  return { trying: okVer(s.trying) ? s.trying : null, bad: Array.isArray(s.bad) ? s.bad : [] };
};
const setState = (s) => fs.writeFileSync(STATE, JSON.stringify(s));

const builtin = read(path.join(BUILTIN, 'package.json')).version;
const channel = read(path.join(BUILTIN, 'channel.json')) || {}; // 서명 확인용 공개 키는 설치된 것만 믿는다

function installed() {
  let l = [];
  try {
    l = fs.readdirSync(VERSIONS);
  } catch {}
  const bad = state().bad;
  return l
    .filter((v) => okVer(v) && !bad.includes(v) && cmp(v, builtin) > 0)
    .filter((v) => read(path.join(VERSIONS, v, 'package.json'))?.version === v)
    .sort(cmp);
}

function choose() {
  if (DEV) return { dir: DEV, version: read(path.join(DEV, 'package.json')).version + ' (개발)' };
  const s = state();
  if (s.trying) {
    if (!s.bad.includes(s.trying)) s.bad.push(s.trying);
    s.trying = null;
    setState(s);
  }
  const v = installed().at(-1);
  if (!v) return { dir: BUILTIN, version: builtin };
  setState({ ...state(), trying: v });
  return { dir: path.join(VERSIONS, v), version: v };
}
const now = only ? choose() : { dir: BUILTIN, version: builtin };
// 새 버전이 잘못됐으면 기록을 남겨 둔 채 다시 켠다. 다음 실행의 choose()가 이전 버전을 고른다.
const goBack = () => {
  app.relaunch();
  app.exit(0);
};

/* 업데이트 */
const say = [];
let ready = null;
let busy = null;
const verify = (m) => {
  try {
    const text = `${m.version}\n${m.file}\n${m.sha256}`;
    return crypto.verify(null, Buffer.from(text), channel.publicKey, Buffer.from(m.sig, 'base64'));
  } catch {
    return false;
  }
};
async function get(u) {
  const r = await net.fetch(u, { cache: 'no-store', signal: AbortSignal.timeout(30000) });
  if (!r.ok) throw new Error('HTTP ' + r.status);
  const b = Buffer.from(await r.arrayBuffer());
  if (b.length > 2e7) throw new Error('too big');
  return b;
}
// 배포본을 찾는 곳: 이 맥의 프로젝트 폴더, 그리고 연결했다면 GitHub
function sources() {
  const l = [];
  const local = read(path.join(HOME, 'source.json'))?.release;
  if (local) l.push(async (f) => fs.promises.readFile(path.join(local, f)));
  const c = read(path.join(now.dir, 'channel.json')) || channel;
  const base =
    TEST?.github ||
    (/^[\w.-]+\/[\w.-]+$/.test(c.github || '')
      ? `https://raw.githubusercontent.com/${c.github}/${encodeURIComponent(c.branch || 'main')}/release/`
      : null);
  if (base) l.push((f) => get(base + f));
  return l;
}
async function look() {
  const have = ready || (okVer(now.version) ? now.version : builtin);
  let found = null;
  let reached = false;
  for (const src of sources()) {
    let m;
    try {
      m = JSON.parse(await src('latest.json'));
      reached = true;
    } catch {
      continue;
    }
    if (!okVer(m.version) || cmp(m.version, have) <= 0 || state().bad.includes(m.version)) continue;
    if (m.file !== `app-${m.version}.json` || !verify(m)) continue;
    if (!found || cmp(m.version, found.m.version) > 0) found = { m, src };
  }
  if (!found) return { state: ready ? 'ready' : reached ? 'latest' : 'none', version: ready };
  const { m, src } = found;
  const raw = await src(m.file);
  if (crypto.createHash('sha256').update(raw).digest('hex') !== m.sha256) throw new Error('hash');
  const pack = JSON.parse(raw);
  const tmp = path.join(VERSIONS, m.version + '.tmp');
  const to = path.join(VERSIONS, m.version);
  fs.rmSync(tmp, { recursive: true, force: true });
  fs.mkdirSync(tmp, { recursive: true });
  for (const [n, b64] of Object.entries(pack.files)) {
    const f = path.join(tmp, n);
    if (!/^[\w.\/-]+$/.test(n) || !f.startsWith(tmp + path.sep) || n.split('/').includes('..')) throw new Error('name');
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, Buffer.from(b64, 'base64'));
  }
  if (!fs.existsSync(path.join(tmp, 'fonts')))
    fs.cpSync(path.join(BUILTIN, 'fonts'), path.join(tmp, 'fonts'), { recursive: true });
  if (read(path.join(tmp, 'package.json'))?.version !== m.version) throw new Error('version');
  fs.rmSync(to, { recursive: true, force: true });
  fs.renameSync(tmp, to);
  ready = m.version;
  const keep = new Set([now.version, ...installed().slice(-3)]);
  for (const v of fs.readdirSync(VERSIONS))
    if (!keep.has(v)) fs.rmSync(path.join(VERSIONS, v), { recursive: true, force: true });
  for (const f of say) f({ version: m.version, notes: String(m.notes || '').slice(0, 300) });
  return { state: 'ready', version: m.version };
}

global.redsheet = {
  dir: DIR,
  version: now.version,
  dev: !!DEV,
  test: TEST,
  onReady: (f) => say.push(f),
  ready: () => ready,
  check: () => (DEV ? Promise.resolve({ state: 'dev' }) : (busy ??= look().finally(() => (busy = null)))),
  // 화면이 제대로 떴다는 신호. 이 신호가 없던 버전은 다음에 쓰지 않는다.
  ok: () => {
    const s = state();
    if (s.trying && s.trying === now.version) setState({ ...s, trying: null });
  },
  apply: () => {
    app.relaunch();
    app.quit();
  },
};

if (!only) {
  // 아무것도 하지 않고 끝난다
} else if (DEV) {
  // 개발용 창은 실제 단어장과 따로 저장하되, 처음에 키와 단어를 복사해 온다.
  for (const f of ['keys.json', 'words.json']) {
    const a = path.join(HOME, f);
    const b = path.join(DIR, f);
    if (fs.existsSync(a) && !fs.existsSync(b)) fs.copyFileSync(a, b);
  }
} else {
  const quiet = () => global.redsheet.check().catch(() => {});
  app.whenReady().then(() => {
    setTimeout(quiet, TEST ? 300 : 3000);
    setTimeout(() => state().trying === now.version && goBack(), TEST ? 4000 : 15000);
    setInterval(quiet, 30 * 60 * 1000);
    let last = 0;
    app.on('browser-window-focus', () => {
      if (Date.now() - last > 20000) {
        last = Date.now();
        quiet();
      }
    });
  });
}
if (only) {
  try {
    require(path.join(now.dir, 'main.js'));
  } catch (e) {
    if (now.dir === BUILTIN || DEV) throw e;
    goBack();
  }
}
