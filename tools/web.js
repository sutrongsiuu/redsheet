'use strict';
// 아이폰, 아이패드 앱 만들기: app 폴더와 web 폴더를 합쳐 docs 폴더에 넣는다. GitHub Pages가 docs를 보여 준다.
// 사용: node tools/web.js "바뀐 점" (deploy.sh가 부른다)
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const vm = require('node:vm');
const ROOT = path.join(__dirname, '..');
const OUT = path.join(ROOT, 'docs');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const stop = (m) => {
  console.error('아이폰 앱을 만들지 못했습니다: ' + m);
  process.exit(1);
};
/* 글자 하나를 정확히 한 번 바꾼다. 원본이 바뀌어 못 찾으면 멈춘다 */
const swap = (t, a, b, f) => (t.split(a).length === 2 ? t.replace(a, () => b) : stop(`${f}에서 "${a}"를 찾지 못했습니다.`));

const version = JSON.parse(read('app/package.json')).version;
const notes = process.argv.slice(2).join(' ').trim();
const js = (v) => JSON.stringify(v).slice(1, -1).replace(/'/g, "\\'").replace(/\\"/g, '"');

let html = read('app/index.html');
html = swap(html, "default-src 'none';", "default-src 'none'; connect-src 'self' https:; manifest-src 'self'; worker-src 'self';", 'index.html');
html = swap(
  html,
  '<link rel="stylesheet" href="fonts/fonts.css" />',
  `<link rel="manifest" href="manifest.webmanifest" />
    <link rel="apple-touch-icon" href="icon-180.png" />
    <link rel="icon" href="icon-192.png" />
    <meta name="apple-mobile-web-app-capable" content="yes" />
    <meta name="mobile-web-app-capable" content="yes" />
    <meta name="apple-mobile-web-app-title" content="Vocabuλary" />
    <meta name="format-detection" content="telephone=no" />
    <meta name="robots" content="noindex" />
    <link rel="stylesheet" href="fonts/fonts.css" />`,
  'index.html',
);
html = swap(html, '<script src="sync.js"></script>', '<script src="api.js"></script>\n    <script src="sync.js"></script>\n    <script src="native.js"></script>', 'index.html');

const files = {
  'index.html': html,
  'native.js': swap(read('web/native.js'), '__VERSION__', version, 'native.js'),
  'manifest.webmanifest': read('web/manifest.webmanifest'),
  'fonts/fonts.css': read('app/fonts/fonts.css'),
};
for (const f of ['app.js', 'api.js', 'sync.js', 'qr.js', 'style.css']) files[f] = read('app/' + f);
for (const f of ['icon-180.png', 'icon-192.png', 'icon-512.png']) files[f] = fs.readFileSync(path.join(ROOT, 'web', f));

const sums = Object.fromEntries(Object.entries(files).map(([f, v]) => [f, crypto.createHash('sha256').update(v).digest('hex')]));
let sw = read('web/sw.js');
sw = swap(sw, '__VERSION__', version, 'sw.js');
sw = swap(sw, '__NOTES__', js(notes), 'sw.js');
sw = swap(sw, '{}; /* __FILES__ 파일 이름: 내용 확인 값 */', JSON.stringify(sums, null, 2) + ';', 'sw.js');

for (const [f, v] of [...Object.entries(files), ['sw.js', sw]]) {
  try {
    if (f.endsWith('.js')) new vm.Script(v, { filename: f });
    if (f.endsWith('.webmanifest')) JSON.parse(v);
  } catch (e) {
    stop(`${f}에 오류가 있습니다.\n${String(e.stack).split('\n').slice(0, 5).join('\n')}`);
  }
}

fs.mkdirSync(path.join(OUT, 'fonts'), { recursive: true });
for (const [f, v] of Object.entries(files)) fs.writeFileSync(path.join(OUT, f), v);
for (const f of fs.readdirSync(path.join(ROOT, 'app/fonts'))) if (f.endsWith('.woff2')) fs.copyFileSync(path.join(ROOT, 'app/fonts', f), path.join(OUT, 'fonts', f));
fs.writeFileSync(path.join(OUT, '.nojekyll'), '');
fs.writeFileSync(path.join(OUT, 'sw.js'), sw); // 이 파일이 바뀌는 순간 아이폰 앱이 새 버전을 알아본다
console.log(`아이폰 앱 ${version}을 docs 폴더에 만들었습니다.`);
