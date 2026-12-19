'use strict';
// 아이폰 앱 미리보기용 개발 서버: app과 web 폴더를 요청마다 바로 합쳐서 내려 준다.
// 사용: node tools/web-dev.js   (./dev-web.sh가 부른다)
// 파일을 저장하면 다음 새로 고침에 반영된다. 서비스 워커는 쓰지 않는다(sw.js를 404로 둔다).
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const PORT = Number(process.env.PORT) || 8723;

const read = (f) => fs.readFileSync(path.join(ROOT, f));
const stop = (m) => {
  console.error('개발 서버 오류: ' + m);
  process.exit(1);
};
const swap = (t, a, b, f) => (t.split(a).length === 2 ? t.replace(a, () => b) : stop(`${f}에서 "${a}"를 찾지 못했습니다.`));

/* index.html을 tools/web.js와 같은 방식으로 바꾼다. 요청마다 다시 읽어서 수정 즉시 반영한다. */
const buildHtml = () => {
  let html = read('app/index.html').toString('utf8');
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
  return html;
};

/* native.js의 __VERSION__에 개발 표식을 넣는다 */
const buildNative = () => {
  const v = 'dev-' + Date.now();
  return swap(read('web/native.js').toString('utf8'), '__VERSION__', v, 'native.js');
};

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.woff2': 'font/woff2',
  '.png': 'image/png',
  '.json': 'application/json; charset=utf-8',
};

/* 요청 경로를 app 또는 web 폴더의 실제 파일로 옮긴다. 범위 밖이면 null. */
const resolve = (url) => {
  const p = decodeURIComponent(url.split('?')[0]).replace(/\/+$/, '') || '/';
  if (p === '/' || p === '/index.html') return { kind: 'html' };
  if (p === '/native.js') return { kind: 'native' };
  if (p === '/sw.js') return { kind: '404' }; // 개발에서는 서비스 워커를 쓰지 않는다
  const name = p.slice(1);
  const inApp = new Set(['app.js', 'api.js', 'sync.js', 'qr.js', 'style.css']);
  if (inApp.has(name)) return { kind: 'file', abs: path.join(ROOT, 'app', name) };
  if (name === 'manifest.webmanifest') return { kind: 'file', abs: path.join(ROOT, 'web', name) };
  if (/^icon-\d+\.png$/.test(name)) return { kind: 'file', abs: path.join(ROOT, 'web', name) };
  if (name.startsWith('fonts/') && !name.includes('..')) return { kind: 'file', abs: path.join(ROOT, 'app', name) };
  return null;
};

const noCache = { 'cache-control': 'no-store, must-revalidate', pragma: 'no-cache', expires: '0' };

const serve = (req, res) => {
  const r = resolve(req.url);
  const log = (code) => console.log(`${code}  ${req.method}  ${req.url}`);
  const send = (code, body, type) => {
    res.writeHead(code, { 'content-type': type || 'text/plain; charset=utf-8', ...noCache });
    res.end(body);
    log(code);
  };
  if (!r) return send(404, 'not found');
  try {
    if (r.kind === 'html') return send(200, buildHtml(), TYPES['.html']);
    if (r.kind === 'native') return send(200, buildNative(), TYPES['.js']);
    if (r.kind === '404') return send(404, 'no sw in dev');
    const ext = path.extname(r.abs).toLowerCase();
    const body = fs.readFileSync(r.abs);
    return send(200, body, TYPES[ext] || 'application/octet-stream');
  } catch (e) {
    if (e.code === 'ENOENT') return send(404, 'not found');
    console.error(e);
    return send(500, '서버 오류');
  }
};

/* 같은 네트워크의 아이폰에서도 접속할 수 있도록 랜 주소를 함께 보여 준다 */
const lanIps = () => {
  const out = [];
  for (const list of Object.values(os.networkInterfaces())) {
    for (const n of list || []) if (n.family === 'IPv4' && !n.internal) out.push(n.address);
  }
  return out;
};

http
  .createServer(serve)
  .on('error', (e) => stop(e.code === 'EADDRINUSE' ? `포트 ${PORT}이 쓰이고 있습니다. PORT=다른번호로 다시 실행하세요.` : String(e)))
  .listen(PORT, () => {
    console.log(`아이폰 미리보기 서버가 열렸습니다. 끝내려면 Ctrl+C.`);
    console.log(`  맥 브라우저: http://localhost:${PORT}/`);
    for (const ip of lanIps()) console.log(`  같은 와이파이에서: http://${ip}:${PORT}/`);
    console.log(`  크롬에서 개발자 도구를 열고 기기 모드(iPhone)로 보면 비슷하게 보입니다.`);
  });
