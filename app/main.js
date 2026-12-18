'use strict';
// Vocabuλary: 창, 저장, API 키, API 호출을 맡는 부분. API는 새 단어를 만들 때만 부른다.
const { app, BrowserWindow, Menu, ipcMain, clipboard, dialog, shell, safeStorage, net, nativeTheme } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');

const R = global.redsheet; // base/boot.js가 넘겨주는 버전, 저장 위치, 업데이트 기능
const TEST = R.test;
const DIR = R.dir;
const F = {
  data: path.join(DIR, 'words.json'),
  keys: path.join(DIR, 'keys.json'),
  sync: path.join(DIR, 'sync.json'),
  win: path.join(DIR, 'window.json'),
  back: path.join(DIR, 'resume.json'), // 업데이트하느라 다시 켤 때 잠깐 적어 두는 보던 자리
  bak: path.join(DIR, 'backups'),
};
let win = null;
let quitting = false;
let place = null; // 업데이트하느라 다시 켜진 것이면 보던 자리

/* 파일 */
const readJSON = (f) => {
  try {
    return JSON.parse(fs.readFileSync(f, 'utf8'));
  } catch {
    return null;
  }
};
const writeJSON = (f, v, mode = 0o600) => {
  const t = f + '.tmp';
  fs.writeFileSync(t, JSON.stringify(v), { mode });
  fs.renameSync(t, f);
};
const okData = (d) => !!d && typeof d === 'object' && Array.isArray(d.sets);
function backups() {
  try {
    return fs
      .readdirSync(F.bak)
      .filter((n) => /^\d{4}-\d\d-\d\d\.json$/.test(n))
      .sort();
  } catch {
    return [];
  }
}
function loadData() {
  const d = readJSON(F.data);
  if (okData(d)) return d;
  if (fs.existsSync(F.data)) {
    fs.copyFileSync(F.data, F.data + '.broken-' + Date.now());
    for (const n of backups().reverse()) {
      const b = readJSON(path.join(F.bak, n));
      if (okData(b)) return b;
    }
  }
  return readJSON(path.join(__dirname, 'seed.json'));
}
function saveData(d) {
  if (!okData(d)) return false;
  fs.mkdirSync(F.bak, { recursive: true });
  const n = new Date(),
    day = `${n.getFullYear()}-${String(n.getMonth() + 1).padStart(2, '0')}-${String(n.getDate()).padStart(2, '0')}.json`;
  if (fs.existsSync(F.data) && !fs.existsSync(path.join(F.bak, day))) {
    fs.copyFileSync(F.data, path.join(F.bak, day));
    for (const old of backups().slice(0, -10)) fs.rmSync(path.join(F.bak, old), { force: true });
  }
  writeJSON(F.data, d);
  return true;
}

/* API 키: macOS 키체인으로 암호화해서 이 맥에만 둔다. 키를 다루고 API를 부르는 부분은 api.js에 있다. */
const { fail, ring } = require('./api.js')((...a) => net.fetch(...a));
const seal = (t) => {
  if (!safeStorage.isEncryptionAvailable() && !TEST) throw fail('keychain');
  return safeStorage.encryptString(t).toString('base64');
};
const unseal = (t) => {
  try {
    return safeStorage.decryptString(Buffer.from(t, 'base64'));
  } catch {
    throw fail('keychain');
  }
};
const keys = ring({
  read: () => readJSON(F.keys),
  write: (v) => writeJSON(F.keys, v),
  seal,
  unseal,
  id: randomUUID,
  bases: TEST?.base,
});

/* 기기 연동: GitHub 토큰도 키체인으로 암호화해 이 맥에만 둔다. 합치고 올리는 부분은 sync.js에 있다. */
const sync = require('./sync.js').make({
  fetch: (...a) => net.fetch(...a),
  read: () => readJSON(F.sync),
  write: (v) => (v ? writeJSON(F.sync, v) : fs.rmSync(F.sync, { force: true })),
  seal,
  unseal,
  id: randomUUID,
  ...(TEST?.base?.github ? { api: TEST.base.github } : {}),
});
/* 아이폰 앱의 주소. GitHub Pages가 이 프로젝트의 docs 폴더를 보여 준다 */
const webUrl = () => {
  const m = String(readJSON(path.join(__dirname, 'channel.json'))?.github || '').match(/^([\w.-]+)\/([\w.-]+)$/);
  return m ? `https://${m[1].toLowerCase()}.github.io/${m[2]}/` : '';
};

/* 화면과 주고받기 */
const running = new Map();
const on = (name, f) =>
  ipcMain.handle(name, async (e, ...a) => {
    if (!win || e.sender !== win.webContents) return { ok: false, code: 'server' };
    try {
      return { ok: true, v: await f(...a) };
    } catch (x) {
      return { ok: false, code: x.code && typeof x.code === 'string' ? x.code : 'server', detail: x.detail || '' };
    }
  });
on('load', () => {
  const d = loadData();
  R.ok();
  return d;
});
on('version', () => ({ version: R.version, ready: R.ready(), resume: place }));
on('update-check', () => R.check());
// 앱에서 고른 밝기를 맥 창에도 알린다. 안 그러면 맥이 어두울 때 밝은 화면 위의 창 단추를 흰색으로 그려서 안 보인다
on('look', (mode) => {
  nativeTheme.themeSource = mode === 'light' || mode === 'dark' ? mode : 'system';
});
on('update-apply', (at) => {
  if (R.dev) return;
  writeJSON(F.back, { t: Date.now(), hidden: !win.isVisible() || win.isMinimized(), focus: win.isFocused(), at });
  R.apply();
});
R.onReady((u) => win?.webContents.send('update', u));
on('save', (d) => saveData(d));
ipcMain.on('save-now', (e, d) => {
  try {
    e.returnValue = saveData(d);
  } catch {
    e.returnValue = false;
  }
});
on('keys', () => keys.list());
on('key-add', (o) => keys.add(o));
on('key-set', (id, o) => keys.set(id, o));
on('key-models', (id) => keys.models(id));
on('key-drop', (id) => keys.drop(id));
on('ask', async (id, prompt) => {
  const ctl = new AbortController();
  running.set(id, ctl);
  try {
    return await keys.ask(prompt, ctl.signal, (d) => win?.webContents.send('text', id, d));
  } finally {
    running.delete(id);
  }
});
on('sync-info', async () => ({ ...(await sync.info()), url: webUrl() }));
on('sync-on', async (o) => ({ ...(await sync.on(o)), url: webUrl() }));
on('sync-off', () => sync.off());
on('sync', (d) => {
  if (!saveData(d)) throw fail('sync_bad'); // 올리기 전에 이 맥에 먼저 저장한다
  return sync.run(d);
});
// 연결 코드에는 토큰이 들어 있어 화면에 보내지 않고 바로 클립보드에 넣는다. 3분 뒤에 지운다
on('sync-code', async () => {
  const t = await sync.code();
  clipboard.writeText(t);
  setTimeout(() => clipboard.readText() === t && clipboard.clear(), 180000);
  return true;
});
on('copy', (t) => clipboard.writeText(String(t).slice(0, 500)));
/* 단어 추가 창을 열 때만 복사된 글자를 읽는다. 비밀번호 앱이 숨김 표시를 해 둔 것은 읽지 않는다 */
on('clip', async () => {
  for (const t of ['ConcealedType', 'TransientType'])
    if (await clipboard.has(`electron application/osclipboard;format="org.nspasteboard.${t}"`)) return '';
  const t = await clipboard.readText();
  return t.length > 2000 ? '' : t;
});
ipcMain.on('cancel', (_, id) => running.get(id)?.abort());
on('export', async (kind, text) => {
  const csv = kind === 'csv',
    d = new Date(),
    day = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const r = await dialog.showSaveDialog(win, {
    defaultPath: path.join(app.getPath('documents'), `단어장 ${day}.${csv ? 'csv' : 'json'}`),
    filters: [csv ? { name: 'CSV', extensions: ['csv'] } : { name: 'JSON', extensions: ['json'] }],
  });
  if (r.canceled || !r.filePath) return false;
  fs.writeFileSync(r.filePath, (csv ? '﻿' : '') + String(text));
  return true;
});
on('import', async () => {
  const r = await dialog.showOpenDialog(win, {
    properties: ['openFile'],
    filters: [{ name: 'JSON', extensions: ['json'] }],
  });
  if (r.canceled || !r.filePaths[0]) return null;
  const d = readJSON(r.filePaths[0]);
  if (!okData(d)) throw fail('bad_file');
  return d;
});
const LINKS = {
  gemini: 'https://aistudio.google.com/apikey',
  openai: 'https://platform.openai.com/api-keys',
  claude: 'https://platform.claude.com/settings/keys',
  ...require('./sync.js').LINKS,
};
on('link', (k) => {
  if (Object.hasOwn(LINKS, k)) return shell.openExternal(LINKS[k]);
});

/* 창과 메뉴 */
/* back은 업데이트하느라 다시 켤 때 적어 둔 것: {t, hidden 창을 닫아 둔 상태, focus 쓰던 앱인가, at 보던 자리} */
function open(back) {
  const b = readJSON(F.win) || {};
  win = new BrowserWindow({
    width: b.width || 1120,
    height: b.height || 780,
    x: b.x,
    y: b.y,
    minWidth: 400,
    minHeight: 600,
    show: false,
    paintWhenInitiallyHidden: !back?.hidden,
    title: 'Vocabuλary' + (R.dev ? ' (개발용)' : ''),
    titleBarStyle: process.platform === 'darwin' ? 'hiddenInset' : 'default',
    trafficLightPosition: { x: 20, y: 22 },
    backgroundColor: '#fbf9f2',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      spellcheck: false,
    },
  });
  // 업데이트하느라 다시 켜졌으면 전에 있던 모습으로 둔다. 다른 앱을 쓰는 중에 앞으로 나오지 않게 한다
  if (!back) win.once('ready-to-show', () => win.show());
  else if (!back.hidden)
    win.once('ready-to-show', () => {
      if (back.focus) return win.show();
      win.showInactive();
      win.blur();
    });
  win.on('close', (e) => {
    try {
      writeJSON(F.win, win.getNormalBounds());
    } catch {}
    // 맥에서 창을 닫으면 숨기기만 한다. 앱을 종료하지 않았다면 정한 시간에 새 단어를 받아야 하기 때문이다.
    if (process.platform !== 'darwin' || R.dev || quitting) return;
    e.preventDefault();
    if (win.isFullScreen()) {
      win.once('leave-full-screen', () => win?.hide());
      win.setFullScreen(false);
    } else win.hide();
  });
  win.on('closed', () => {
    for (const c of running.values()) c.abort();
    win = null;
  });
  const fs_ = (v) => win?.webContents.send('fullscreen', v);
  win.on('enter-full-screen', () => fs_(true));
  win.on('leave-full-screen', () => fs_(false));
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  win.webContents.session.setPermissionRequestHandler((_, __, cb) => cb(false));
  win.loadFile(path.join(__dirname, 'index.html'));
}
const go = (t) => {
  if (!win) {
    open();
    win.webContents.once('did-finish-load', () => setTimeout(() => win?.webContents.send('tab', t), 200));
  } else {
    win.show();
    win.webContents.send('tab', t);
  }
};
function menu() {
  const N = 'Vocabuλary',
    mac = process.platform === 'darwin';
  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      ...(mac
        ? [
            {
              label: N,
              submenu: [
                { role: 'about', label: N + ' 정보' },
                { type: 'separator' },
                { label: '업데이트 확인…', click: () => go('keys:ver') },
                { label: '설정…', accelerator: 'Cmd+,', click: () => go('keys') },
                { type: 'separator' },
                { role: 'hide', label: N + ' 가리기' },
                { role: 'hideOthers', label: '기타 가리기' },
                { role: 'unhide', label: '모두 보기' },
                { type: 'separator' },
                { role: 'quit', label: N + ' 종료' },
              ],
            },
          ]
        : []),
      {
        label: '편집',
        submenu: [
          { role: 'undo', label: '실행 취소' },
          { role: 'redo', label: '실행 복귀' },
          { type: 'separator' },
          { role: 'cut', label: '오려두기' },
          { role: 'copy', label: '복사하기' },
          { role: 'paste', label: '붙여넣기' },
          { role: 'selectAll', label: '전체 선택' },
        ],
      },
      {
        label: '보기',
        submenu: [
          { label: '오늘', accelerator: 'CmdOrCtrl+1', click: () => go('today') },
          { label: '문제', accelerator: 'CmdOrCtrl+2', click: () => go('quiz') },
          { label: '단어장', accelerator: 'CmdOrCtrl+3', click: () => go('words') },
          { type: 'separator' },
          { role: 'zoomIn', label: '확대' },
          { role: 'zoomOut', label: '축소' },
          { role: 'resetZoom', label: '실제 크기' },
          { role: 'togglefullscreen', label: '전체 화면' },
          ...(R.dev
            ? [
                { type: 'separator' },
                { role: 'reload', label: '새로 고침' },
                { role: 'toggleDevTools', label: '개발자 도구' },
              ]
            : []),
        ],
      },
      {
        label: '윈도우',
        submenu: [
          { role: 'minimize', label: '최소화' },
          { role: 'close', label: '닫기' },
        ],
      },
    ]),
  );
}
/* 배포를 바로 알아챈다: 이 맥의 프로젝트 폴더는 지켜보고, GitHub는 5분마다 본다 */
function watch() {
  const dir = readJSON(path.join(DIR, 'source.json'))?.release;
  let t = 0;
  const see = () => {
    clearTimeout(t);
    t = setTimeout(() => R.check().catch(() => {}), 500);
  };
  try {
    if (dir) fs.watch(dir, (_, f) => (!f || f === 'latest.json') && see()).on('error', () => {});
  } catch {}
  setInterval(see, 5 * 60 * 1000);
}
if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', () => {
    if (win) {
      if (win.isMinimized()) win.restore();
      win.show();
      win.focus();
    }
  });
  app.whenReady().then(() => {
    if (TEST) safeStorage.setUsePlainTextEncryption?.(true);
    app.setAboutPanelOptions({ applicationName: 'Vocabuλary', applicationVersion: R.version, copyright: '' });
    menu();
    let back = readJSON(F.back);
    if (back) fs.rmSync(F.back, { force: true });
    if (!(Date.now() - back?.t < 60000)) back = null;
    place = back?.at;
    open(back);
    if (!R.dev) watch();
    if (R.dev) {
      let t = 0;
      fs.watch(__dirname, (_, f) => {
        if (!/\.(html|css|js|json)$/.test(f || '')) return;
        if (/^(main|preload)\.js$/.test(f)) return console.log(f + '을 고쳤습니다. 개발용 창을 닫고 다시 여세요.');
        clearTimeout(t);
        t = setTimeout(() => win?.webContents.reload(), 150);
      });
    }
    app.on('activate', () => {
      if (!win) open();
      else if (!win.isVisible()) win.show();
    });
  });
  app.on('before-quit', () => (quitting = true));
  // 끄기 직전에 바뀐 것이 남아 있으면 올리고 끈다. 오래 걸리면 기다리지 않는다. 다음에 켤 때 이어서 맞춘다
  let done = false;
  app.on('will-quit', async (e) => {
    if (done) return;
    done = true;
    const d = fs.existsSync(F.sync) && readJSON(F.data);
    if (!okData(d)) return;
    e.preventDefault();
    const go = async () => (await sync.dirty(d)) && sync.run(d);
    await Promise.race([go().catch(() => {}), new Promise((r) => setTimeout(r, 4000))]);
    app.exit();
  });
  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin' || R.dev) app.quit();
  });
}
