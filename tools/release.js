'use strict';
// 배포본 만들기: 버전을 올리고, 문법을 확인하고, 서명해서 release 폴더에 넣는다.
// 사용: node tools/release.js "바뀐 점"   |   node tools/release.js --keys (서명 키만 준비)
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const vm = require('node:vm');
const ROOT = path.join(__dirname, '..');
const APP = path.join(ROOT, 'app');
const OUT = path.join(ROOT, 'release');
const KEY = path.join(ROOT, '.release-key.pem');
const J = (f) => JSON.parse(fs.readFileSync(f, 'utf8'));
const W = (f, v) => fs.writeFileSync(f, JSON.stringify(v, null, 2) + '\n');
const stop = (m) => {
  console.error('배포를 멈췄습니다: ' + m);
  process.exit(1);
};

const ch = J(path.join(APP, 'channel.json'));
if (!fs.existsSync(KEY)) {
  if (ch.publicKey) stop('.release-key.pem 파일이 없습니다. 이 파일이 있어야 설치된 앱이 업데이트를 받아들입니다.');
  const k = crypto.generateKeyPairSync('ed25519');
  fs.writeFileSync(KEY, k.privateKey.export({ type: 'pkcs8', format: 'pem' }), { mode: 0o600 });
  ch.publicKey = k.publicKey.export({ type: 'spki', format: 'pem' });
  W(path.join(APP, 'channel.json'), ch);
}
if (process.argv[2] === '--keys') process.exit(0);

// GitHub에 연결돼 있으면 그 주소를 앱에 알려 준다
try {
  const cfg = fs.readFileSync(path.join(ROOT, '.git', 'config'), 'utf8');
  const m = cfg.match(/\[remote "origin"\][^[]*?url\s*=\s*\S*github\.com[:/]([\w.-]+\/[\w.-]+?)(?:\.git)?\s/);
  const head = fs.readFileSync(path.join(ROOT, '.git', 'HEAD'), 'utf8').match(/refs\/heads\/(\S+)/);
  if (m && (ch.github !== m[1] || ch.branch !== (head?.[1] || 'main'))) {
    ch.github = m[1];
    ch.branch = head?.[1] || 'main';
    W(path.join(APP, 'channel.json'), ch);
  }
} catch {}

const files = [];
const walk = (d, p = '') => {
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    if (e.name.startsWith('.') || (p === '' && e.name === 'fonts')) continue;
    if (e.isDirectory()) walk(path.join(d, e.name), p + e.name + '/');
    else files.push(p + e.name);
  }
};
walk(APP);
for (const n of files) {
  if (!/^[\w.\/-]+$/.test(n)) stop(`파일 이름에는 영문, 숫자, - _ . 만 쓸 수 있습니다: ${n}`);
  const text = fs.readFileSync(path.join(APP, n), 'utf8');
  try {
    if (n.endsWith('.js')) new vm.Script(text, { filename: n });
    if (n.endsWith('.json')) JSON.parse(text);
  } catch (e) {
    stop(`${n}에 오류가 있습니다.\n${String(e.stack).split('\n').slice(0, 5).join('\n')}`);
  }
}
for (const n of ['main.js', 'preload.js', 'index.html', 'app.js', 'api.js', 'sync.js', 'qr.js', 'style.css', 'package.json'])
  if (!files.includes(n)) stop(`app/${n} 파일이 없습니다.`);

const pj = path.join(APP, 'package.json');
const pkg = J(pj);
const last = fs.existsSync(path.join(OUT, 'latest.json')) ? J(path.join(OUT, 'latest.json')).version : null;
const num = (v) =>
  v
    .split('.')
    .map(Number)
    .reduce((a, b) => a * 1e5 + b, 0);
if (!/^\d+\.\d+\.\d+$/.test(pkg.version)) stop('app/package.json의 version은 1.2.3 모양이어야 합니다.');
// 버전을 직접 올려 두지 않았다면 마지막 숫자를 하나 올린다
const base = last || J(path.join(ROOT, 'base', 'package.json')).version;
if (num(pkg.version) <= num(base)) {
  const v = base.split('.').map(Number);
  v[2]++;
  pkg.version = v.join('.');
  W(pj, pkg);
}

const raw = JSON.stringify({
  version: pkg.version,
  files: Object.fromEntries(files.sort().map((n) => [n, fs.readFileSync(path.join(APP, n)).toString('base64')])),
});
const m = {
  version: pkg.version,
  file: `app-${pkg.version}.json`,
  sha256: crypto.createHash('sha256').update(raw).digest('hex'),
};
const priv = crypto.createPrivateKey(fs.readFileSync(KEY));
m.sig = crypto.sign(null, Buffer.from(`${m.version}\n${m.file}\n${m.sha256}`), priv).toString('base64');
if (
  !crypto.verify(null, Buffer.from(`${m.version}\n${m.file}\n${m.sha256}`), ch.publicKey, Buffer.from(m.sig, 'base64'))
)
  stop('.release-key.pem이 app/channel.json의 공개 키와 맞지 않습니다.');
m.notes = process.argv.slice(2).join(' ').trim();
m.date = new Date().toISOString();
fs.mkdirSync(OUT, { recursive: true });
fs.writeFileSync(path.join(OUT, m.file), raw);
W(path.join(OUT, 'latest.json'), m); // 이 파일이 바뀌는 순간 앱이 새 버전을 알아본다
const old = fs
  .readdirSync(OUT)
  .filter((n) => /^app-\d+\.\d+\.\d+\.json$/.test(n))
  .sort((a, b) => num(a.slice(4, -5)) - num(b.slice(4, -5)));
for (const n of old.slice(0, -5)) {
  try {
    fs.unlinkSync(path.join(OUT, n));
  } catch {}
}
console.log(`버전 ${m.version} 배포본을 만들었습니다.`);
