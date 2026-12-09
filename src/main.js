// NyanGIF — processo principal (Electron)
const { app, BrowserWindow, dialog, ipcMain, protocol, net, shell, Menu, session, clipboard, ClipboardItem, nativeImage } = require('electron');
const path = require('path');
const fs = require('fs');
const fsp = fs.promises;
const crypto = require('crypto');
const os = require('os');
const { pathToFileURL } = require('url');
const { spawn } = require('child_process');
const { isInside, safeName } = require('./main/util');
const ff = require('./main/ffmpeg');
const locale = require('./main/locale');

if (process.env.GIFLIB_USERDATA) app.setPath('userData', process.env.GIFLIB_USERDATA);

const SCHEME = 'gifapp';
protocol.registerSchemesAsPrivileged([
  { scheme: SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, corsEnabled: true } },
]);

const ABOUT_LINKS = {
  site: 'https://www.bugzinho.com/',
  repo: 'https://github.com/cleitinhodev/nyangif',
  donate: 'https://www.bugzinho.com/donate',
};
const ALLOWED_URLS = new Set(Object.values(ABOUT_LINKS));
const MEDIA_EXT = /\.(gif|webp|png)$/i;
const OPEN_EXT = /\.(gif|webp)$/i; // "Abrir com o NyanGIF"
const IMAGE_EXT = /\.(gif|webp|png|jpe?g|bmp)$/i;

let win = null;
let libraryRoot = null;
// Arquivos fora da biblioteca que o usuário escolheu num diálogo (criar animação a partir de imagens, abrir com…).
const extraReadable = new Set();
// Pastas de destino permitidas (escolhidas pelo usuário em diálogo, ou a biblioteca atual).
const allowedDests = new Set();
function canRead(p) { const f = path.resolve(String(p || '')); return insideLibrary(f) || extraReadable.has(f); }
function isAllowedDest(d) {
  const r = path.resolve(String(d || ''));
  if (libraryRoot && isInside(libraryRoot, r)) return true;
  for (const a of allowedDests) if (isInside(a, r)) return true;
  return false;
}

// ---------- log de diagnóstico (userData/nyangif.log) ----------
const LOG_MAX = 2 * 1024 * 1024;
const logFile = () => path.join(app.getPath('userData'), 'nyangif.log');
function stamp() {
  const d = new Date(), p2 = (n) => String(n).padStart(2, '0');
  const off = -d.getTimezoneOffset(), sign = off >= 0 ? '+' : '-';
  return `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())} ${p2(d.getHours())}:${p2(d.getMinutes())}:${p2(d.getSeconds())}.${String(d.getMilliseconds()).padStart(3, '0')} ${sign}${p2(Math.floor(Math.abs(off) / 60))}${p2(Math.abs(off) % 60)}`;
}
function writeLog(level, msg, extra) {
  try {
    const f = logFile();
    fs.mkdirSync(path.dirname(f), { recursive: true });
    try { if (fs.statSync(f).size > LOG_MAX) fs.renameSync(f, f + '.old'); } catch {}
    const lines = String(extra || '').trim();
    fs.appendFileSync(f, `[${stamp()}] [${String(level).toUpperCase()}] ${String(msg).slice(0, 4000)}${lines ? '\n    ' + lines.slice(0, 8000).replace(/\n/g, '\n    ') : ''}\n`);
  } catch {}
}
process.on('uncaughtException', (e) => { writeLog('error', 'main: exceção não tratada: ' + (e && e.message), e && e.stack); console.error(e); });
process.on('unhandledRejection', (e) => writeLog('error', 'main: promessa rejeitada sem tratamento: ' + (e && e.message ? e.message : String(e)), e && e.stack));

const MAX_READ = 1024 * 1024 * 1024;

const settingsFile = () => path.join(app.getPath('userData'), 'config.json');
const metaCacheFile = () => path.join(app.getPath('userData'), 'meta-cache.json');
const DEFAULTS = {
  lastFolder: null, recent: [], rowHeight: 220, sort: 'name-asc', recursive: false,
  theme: 'dark', lang: 'auto', hoverOnly: false, sidebarCollapsed: false, settingsVersion: 2,
  favorites: [], collections: [], shortcuts: [], tags: {},
  ratings: {}, watched: [], autoUpdate: false, slideshow: { interval: 4, shuffle: false, fit: true }, webImport: {}, editOptions: {},
};
function readSettings() {
  let raw = null;
  try { raw = JSON.parse(fs.readFileSync(settingsFile(), 'utf8')); } catch {}
  if (!raw || typeof raw !== 'object') return { ...DEFAULTS };
  // 1.0.0: até a 0.3.x o idioma era sempre gravado como 'pt-BR' (padrão). Agora o padrão é seguir o sistema.
  if (!raw.settingsVersion || raw.settingsVersion < 2) {
    raw = { ...raw, lang: 'auto', settingsVersion: 2 };
    try { fs.writeFileSync(settingsFile(), JSON.stringify({ ...DEFAULTS, ...raw }, null, 2)); } catch {} // grava a migração uma vez
  }
  return { ...DEFAULTS, ...raw };
}
// idioma efetivo da interface (preferência 'auto' = idioma do sistema; sem tradução = inglês)
const uiLang = (s = readSettings()) => locale.resolveLang(s.lang, locale.systemLanguages(app));
const L = (key) => locale.mainText(uiLang(), key);
function writeSettings(patch) {
  const s = { ...readSettings(), ...patch };
  try { fs.mkdirSync(path.dirname(settingsFile()), { recursive: true }); fs.writeFileSync(settingsFile(), JSON.stringify(s, null, 2)); } catch (e) { console.error('config:', e.message); }
  return s;
}

const MENU = {
  'pt-BR': { file: 'Arquivo', openFolder: 'Abrir pasta…', webImport: 'Importar da Web…', create: 'Criar animação…', trash: 'Lixeira do NyanGIF…', exit: 'Sair', view: 'Exibir', fullscreen: 'Tela cheia', slideshow: 'Apresentação de slides', themeDark: 'Tema escuro', themeLight: 'Tema claro', tools: 'Ferramentas', ai: 'Melhorar…', help: 'Ajuda', about: 'Sobre o NyanGIF', updates: 'Verificar atualizações', site: 'Site', repo: 'Repositório', donate: 'Donate' },
  en: { file: 'File', openFolder: 'Open folder…', webImport: 'Import from the web…', create: 'Create animation…', trash: 'NyanGIF trash…', exit: 'Quit', view: 'View', fullscreen: 'Full screen', slideshow: 'Slideshow', themeDark: 'Dark theme', themeLight: 'Light theme', tools: 'Tools', ai: 'Enhance…', help: 'Help', about: 'About NyanGIF', updates: 'Check for updates', site: 'Website', repo: 'Repository', donate: 'Donate' },
  es: { file: 'Archivo', openFolder: 'Abrir carpeta…', webImport: 'Importar de la web…', create: 'Crear animación…', trash: 'Papelera de NyanGIF…', exit: 'Salir', view: 'Ver', fullscreen: 'Pantalla completa', slideshow: 'Presentación', themeDark: 'Tema oscuro', themeLight: 'Tema claro', tools: 'Herramientas', ai: 'Mejorar…', help: 'Ayuda', about: 'Acerca de NyanGIF', updates: 'Buscar actualizaciones', site: 'Sitio', repo: 'Repositorio', donate: 'Donar' },
  ja: { file: 'ファイル', openFolder: 'フォルダーを開く…', webImport: 'Web から取り込む…', create: 'アニメーションを作成…', trash: 'NyanGIF のごみ箱…', exit: '終了', view: '表示', fullscreen: '全画面', slideshow: 'スライドショー', themeDark: 'ダークテーマ', themeLight: 'ライトテーマ', tools: 'ツール', ai: '高画質化…', help: 'ヘルプ', about: 'NyanGIF について', updates: 'アップデートを確認', site: 'サイト', repo: 'リポジトリ', donate: '寄付' },
};
const UPDATE_MSG = {
  'pt-BR': { title: 'Atualizações', private: 'A atualização automática está desativada nesta versão.\n\nO repositório do NyanGIF ainda é privado, então o app não consegue consultar novas versões sozinho. Quando houver uma versão nova, baixe o instalador pelo site ou pelo repositório.', dev: 'Verificação disponível apenas no app instalado.', none: 'Você já está na versão mais recente.', available: 'Nova versão disponível: ', error: 'Não foi possível verificar agora: ' },
  en: { title: 'Updates', private: 'Automatic updates are disabled in this version.\n\nThe NyanGIF repository is still private, so the app cannot look up new versions by itself. When a new version is out, download the installer from the website or the repository.', dev: 'Checking is only available in the installed app.', none: 'You already have the latest version.', available: 'New version available: ', error: 'Could not check right now: ' },
  es: { title: 'Actualizaciones', private: 'La actualización automática está desactivada en esta versión.\n\nEl repositorio de NyanGIF todavía es privado, así que la app no puede consultar nuevas versiones por sí sola. Cuando haya una versión nueva, descarga el instalador desde el sitio o el repositorio.', dev: 'Solo disponible en la app instalada.', none: 'Ya tienes la versión más reciente.', available: 'Nueva versión disponible: ', error: 'No se pudo comprobar ahora: ' },
  ja: { title: 'アップデート', private: 'このバージョンでは自動アップデートは無効です。\n\nNyanGIF のリポジトリはまだ非公開のため、アプリが新しいバージョンを自分で確認できません。新しいバージョンが出たら、サイトまたはリポジトリからインストーラーをダウンロードしてください。', dev: 'インストール版でのみ利用できます。', none: '最新バージョンです。', available: '新しいバージョンがあります: ', error: '今は確認できませんでした: ' },
};
async function menuCheckUpdates() {
  const m = UPDATE_MSG[uiLang()] || UPDATE_MSG.en;
  const r = await updater.check();
  let msg = r.reason === 'PRIVATE' ? m.private : r.reason === 'DEV' ? m.dev : r.ok ? (r.available ? m.available + r.latest : m.none) : m.error + (r.error || '');
  if (win && !win.isDestroyed()) win.webContents.send('menu:update-result', { ...r, message: msg });
  if (!process.env.GIFLIB_NO_DIALOGS) dialog.showMessageBox(win, { type: 'info', title: m.title, message: `NyanGIF ${app.getVersion()}`, detail: msg }).catch(() => {});
  return { ...r, message: msg };
}

function buildMenu(lang) {
  const t = MENU[lang] || MENU.en;
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    { label: t.file, submenu: [
      { label: t.openFolder, accelerator: 'CmdOrCtrl+O', click: () => win && win.webContents.send('menu:open-folder') },
      { label: t.webImport, accelerator: 'CmdOrCtrl+Shift+W', click: () => win && win.webContents.send('menu:web-import') },
      { label: t.create, click: () => win && win.webContents.send('menu:create') },
      { label: t.trash, click: () => win && win.webContents.send('menu:trash') },
      { type: 'separator' }, { role: 'quit', label: t.exit },
    ]},
    { label: t.view, submenu: [
      { label: t.fullscreen, click: () => { if (win) win.setFullScreen(!win.isFullScreen()); } },
      { label: t.slideshow, accelerator: 'F5', click: () => win && win.webContents.send('menu:slideshow') },
      { type: 'separator' },
      { label: t.themeDark, click: () => win && win.webContents.send('menu:theme', 'dark') },
      { label: t.themeLight, click: () => win && win.webContents.send('menu:theme', 'light') },
    ]},
    { label: t.tools, submenu: [
      { label: t.ai, click: () => win && win.webContents.send('menu:ai') },
      { label: t.webImport, click: () => win && win.webContents.send('menu:web-import') },
    ]},
    { label: t.help, submenu: [
      { label: t.about, click: () => win && win.webContents.send('menu:about') },
      { label: t.updates, click: () => menuCheckUpdates() },
      { type: 'separator' },
      { label: t.site, click: () => shell.openExternal(ABOUT_LINKS.site) },
      { label: t.repo, click: () => shell.openExternal(ABOUT_LINKS.repo) },
      { label: t.donate, click: () => shell.openExternal(ABOUT_LINKS.donate) },
    ]},
  ]));
}

function insideLibrary(p) {
  const full = path.resolve(String(p));
  const rel = libraryRoot ? path.relative(libraryRoot, full) : '..';
  return !!(libraryRoot && !rel.startsWith('..') && !path.isAbsolute(rel));
}
function mimeOf(p) {
  const ext = path.extname(p).toLowerCase();
  if (ext === '.webp') return 'image/webp';
  if (ext === '.png') return 'image/png';
  return 'image/gif';
}

const { readGifHeader, parseGifDuration, parseWebp, parsePng } = require('./main/mediainfo');

async function inspectFile(full) {
  const ext = path.extname(full).toLowerCase();
  const fh = await fsp.open(full, 'r');
  try {
    const stat = await fh.stat();
    if (ext === '.gif') {
      const hd = await readGifHeader(fh);
      return { stat, w: hd ? hd.w : 0, h: hd ? hd.h : 0, valid: !!hd, kind: 'gif' };
    }
    const n = Math.min(stat.size, 256 * 1024);
    const buf = Buffer.alloc(n);
    const { bytesRead } = await fh.read(buf, 0, n, 0);
    const slice = buf.subarray(0, bytesRead);
    if (ext === '.webp') {
      const info = parseWebp(slice);
      if (!info) return { stat, w: 0, h: 0, valid: false, kind: 'webp' };
      return { stat, w: info.w, h: info.h, valid: true, kind: 'webp', duration: info.duration, frames: info.frames };
    }
    if (ext === '.png') {
      const info = parsePng(slice);
      if (!info || info.skip) return null;
      return { stat, w: info.w, h: info.h, valid: true, kind: 'apng', duration: info.duration, frames: info.frames };
    }
    return null;
  } finally { await fh.close(); }
}

async function parseMediaMeta(full, kind) {
  const fh = await fsp.open(full, 'r');
  try {
    const st = await fh.stat();
    const n = Math.min(st.size, 8 * 1024 * 1024);
    const buf = Buffer.alloc(n);
    const { bytesRead } = await fh.read(buf, 0, n, 0);
    const slice = buf.subarray(0, bytesRead);
    if (kind === 'gif') return parseGifDuration(slice);
    if (kind === 'webp') { const info = parseWebp(slice); return info ? { duration: info.duration, frames: info.frames } : null; }
    if (kind === 'apng') { const info = parsePng(slice); return info && !info.skip ? { duration: info.duration, frames: info.frames } : null; }
    return null;
  } finally { await fh.close(); }
}

function readMetaCache() { try { return JSON.parse(fs.readFileSync(metaCacheFile(), 'utf8')); } catch { return {}; } }
function writeMetaCache(cache) { try { fs.writeFileSync(metaCacheFile(), JSON.stringify(cache)); } catch {} }

async function* walk(dir, recursive) {
  let entries;
  try { entries = await fsp.readdir(dir, { withFileTypes: true }); } catch { return; }
  for (const e of entries) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) { if (recursive && !e.name.startsWith('.')) yield* walk(full, true); }
    else if (e.isFile() && MEDIA_EXT.test(e.name)) yield full;
  }
}

async function scanFolder(folder, recursive) {
  const st = await fsp.stat(folder);
  if (!st.isDirectory()) throw new Error('NAO_PASTA');
  libraryRoot = path.resolve(folder);
  const files = [];
  for await (const f of walk(libraryRoot, recursive)) files.push(f);
  const items = new Array(files.length);
  let next = 0, invalid = 0;
  async function worker() {
    while (true) {
      const i = next++;
      if (i >= files.length) return;
      const full = files[i];
      try {
        const info = await inspectFile(full);
        if (!info) { items[i] = null; continue; }
        if (!info.valid) invalid++;
        items[i] = {
          path: full, name: path.basename(full), rel: path.relative(libraryRoot, full),
          w: info.w, h: info.h, valid: info.valid, size: info.stat.size, mtime: info.stat.mtimeMs,
          duration: info.duration || 0, frames: info.frames || 0, kind: info.kind || 'gif',
        };
      } catch { items[i] = null; }
    }
  }
  await Promise.all(Array.from({ length: 48 }, worker));
  return { folder: libraryRoot, items: items.filter(Boolean), invalid };
}

async function enrichMetas(items) {
  const cache = readMetaCache();
  const updates = [];
  const flush = () => {
    if (updates.length && win && !win.isDestroyed()) win.webContents.send('library:meta', updates.splice(0, updates.length));
  };
  for (const it of items) {
    if (!it || !it.valid) continue;
    if (it.duration && it.frames) continue;
    const key = `${it.path}|${it.mtime}|${it.size}`;
    if (cache[key]) {
      updates.push({ path: it.path, duration: cache[key].duration, frames: cache[key].frames });
      if (updates.length >= 80) flush();
      continue;
    }
    try {
      const meta = await parseMediaMeta(it.path, it.kind);
      if (meta) { cache[key] = meta; updates.push({ path: it.path, duration: meta.duration, frames: meta.frames }); }
    } catch {}
    if (updates.length >= 80) flush();
  }
  writeMetaCache(cache);
  flush();
}

const findFfmpeg = () => ff.findFfmpeg();

// ---------- módulos ----------
const getWin = () => win;
const getLibraryRoot = () => libraryRoot;
let webImport = null, updater = null, watcher = null;
let pendingOpen = null; // arquivo recebido por "Abrir com" antes de a interface estar pronta
function setupModules() {
  require('./main/trash')({ app, ipcMain, shell, insideLibrary, getLibraryRoot, writeLog });
  require('./main/clipboard')({ ipcMain, clipboard, ClipboardItem, nativeImage, canRead, writeLog });
  webImport = require('./main/webimport')({ app, ipcMain, BrowserWindow, session, shell, getWin, getLibraryRoot, isAllowedDest, addAllowedDest: (d) => allowedDests.add(path.resolve(d)), writeLog });
  const scripts = require('./main/scripts').setup({ app, ipcMain, shell, dialog, getWin, writeLog, readSettings, writeSettings, uiLang, L, examplesDir: path.join(__dirname, '..', 'examples', 'scripts') });
  const ai = require('./main/aitools')({ app, ipcMain, getWin, writeLog, findFfmpeg, shell, scripts });
  for (const tl of Object.values(ai.TOOLS)) ALLOWED_URLS.add(tl.home);
  ALLOWED_URLS.add('https://ffmpeg.org/download.html');
  updater = require('./main/updater')({ app, ipcMain, readSettings, writeLog });
  watcher = require('./main/watch')({ getWin, writeLog });
  ipcMain.handle('update:menu-check', () => menuCheckUpdates());
}
function syncWatch() {
  if (!watcher) return;
  const s = readSettings();
  const on = libraryRoot && (s.watched || []).some((w) => path.resolve(w) === libraryRoot);
  if (on) { if (watcher.folder !== libraryRoot) watcher.start(libraryRoot, !!s.recursive); }
  else watcher.stop();
}
// "Abrir com o NyanGIF": pega o primeiro .gif/.webp existente nos argumentos
function fileFromArgv(argv, cwd) {
  for (const a of (argv || []).slice(1)) {
    if (!a || a.startsWith('-')) continue;
    const f = path.resolve(cwd || process.cwd(), a);
    if (!OPEN_EXT.test(f)) continue;
    try { if (fs.statSync(f).isFile()) return f; } catch {}
  }
  return null;
}
function deliverOpenFile(f) {
  if (!f) return;
  extraReadable.add(f);
  if (win && !win.isDestroyed() && !win.webContents.isLoading()) win.webContents.send('app:open-file', f);
  else pendingOpen = f;
}

function registerProtocol() {
  protocol.handle(SCHEME, async (request) => {
    try {
      const u = new URL(request.url);
      let filePath, mime;
      if (u.hostname === 'web') { // prévia da importação pela web: gifapp://web/<job>/<id>
        const [, job, id] = u.pathname.split('/');
        const pv = webImport && /^[a-f0-9]+$/.test(job || '') && /^[a-z0-9]+$/.test(id || '') ? webImport.previewFile(job, id) : null;
        if (!pv) return new Response('Proibido', { status: 403 });
        filePath = pv.file; mime = 'image/' + pv.type;
      } else {
        filePath = path.resolve(decodeURIComponent(u.pathname.slice(1)));
        if (!canRead(filePath) || !MEDIA_EXT.test(filePath)) return new Response('Proibido', { status: 403 });
        mime = mimeOf(filePath);
      }
      const res = await net.fetch(pathToFileURL(filePath).toString(), { bypassCustomProtocolHandlers: true });
      const headers = new Headers(res.headers);
      headers.set('Access-Control-Allow-Origin', '*');
      headers.set('Cache-Control', 'no-store');
      headers.set('Content-Type', mime);
      return new Response(res.body, { status: res.status, headers });
    } catch { return new Response('Não encontrado', { status: 404 }); }
  });
}

const SETTING_KEYS = ['sidebarCollapsed', 'rowHeight', 'sort', 'recursive', 'theme', 'lang', 'hoverOnly', 'favorites', 'collections', 'shortcuts', 'tags', 'ratings', 'watched', 'autoUpdate', 'slideshow', 'webImport', 'editOptions', 'enhance'];

function registerIpc() {
  ipcMain.handle('settings:get', async () => {
    const s = readSettings();
    const exists = async (p0) => { try { return (await fsp.stat(p0)).isDirectory(); } catch { return false; } };
    s.recent = (await Promise.all((s.recent || []).map(async (p0) => ((await exists(p0)) ? p0 : null)))).filter(Boolean);
    s.shortcuts = (await Promise.all((s.shortcuts || []).map(async (p0) => ((await exists(p0)) ? p0 : null)))).filter(Boolean);
    if (s.lastFolder && !(await exists(s.lastFolder))) s.lastFolder = null;
    // pasta de destino da importação web escolhida antes (só vale se ainda existir)
    if (s.webImport && s.webImport.dest) { if (await exists(s.webImport.dest)) allowedDests.add(path.resolve(s.webImport.dest)); else s.webImport = { ...s.webImport, dest: null }; }
    s.about = { ...ABOUT_LINKS, version: app.getVersion(), name: 'NyanGIF' };
    s.ffmpeg = !!findFfmpeg();
    s.langResolved = uiLang(s); s.systemLangs = locale.systemLanguages(app);
    return s;
  });
  ipcMain.handle('settings:set', (_e, patch) => {
    const allowed = {};
    for (const k of SETTING_KEYS) if (k in patch) allowed[k] = patch[k];
    // o destino da importação web só pode ser uma pasta já autorizada (escolhida no diálogo ou a biblioteca)
    if (allowed.webImport && allowed.webImport.dest && !isAllowedDest(path.resolve(String(allowed.webImport.dest)))) allowed.webImport = { ...allowed.webImport, dest: null };
    if ('lang' in allowed && allowed.lang !== 'auto' && !locale.SUPPORTED.includes(allowed.lang)) allowed.lang = 'auto';
    const s = writeSettings(allowed);
    s.langResolved = uiLang(s);
    if ('lang' in allowed) buildMenu(s.langResolved);
    if ('watched' in allowed) syncWatch();
    return s;
  });
  ipcMain.handle('dialog:selectFolder', async () => {
    const r = await dialog.showOpenDialog(win, { title: 'NyanGIF', properties: ['openDirectory'] });
    return r.canceled || !r.filePaths[0] ? null : r.filePaths[0];
  });
  ipcMain.handle('library:scan', async (_e, folder, recursive) => {
    try {
      const res = await scanFolder(folder, !!recursive);
      const s = readSettings();
      writeSettings({ lastFolder: res.folder, recent: [res.folder, ...(s.recent || []).filter((p0) => p0 !== res.folder)].slice(0, 8), recursive: !!recursive });
      setImmediate(() => enrichMetas(res.items).catch(() => {}));
      syncWatch();
      return { ok: true, ffmpeg: !!findFfmpeg(), ...res };
    } catch (e) {
      return { ok: false, error: e.message === 'NAO_PASTA' ? 'NAO_PASTA' : String(e.message) };
    }
  });
  ipcMain.handle('file:read', async (_e, p0) => {
    const full = path.resolve(String(p0 || ''));
    if (!canRead(full) || !IMAGE_EXT.test(full)) return { ok: false, error: 'FORA_DA_BIBLIOTECA' };
    try {
      const st = await fsp.stat(full);
      if (!st.isFile()) return { ok: false, error: 'NAO_ARQUIVO' };
      if (st.size > MAX_READ) return { ok: false, error: 'ARQUIVO_GRANDE_DEMAIS' };
      const buf = await fsp.readFile(full);
      return { ok: true, data: new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength) };
    } catch (e) {
      writeLog('error', `file:read falhou em "${full}": ${e.message}`, e.stack);
      return { ok: false, error: e.code || e.message };
    }
  });
  ipcMain.handle('log:write', (_e, { level, msg, stack } = {}) => {
    const lv = ['info', 'warn', 'error'].includes(level) ? level : 'info';
    writeLog(lv, 'renderer: ' + String(msg || ''), stack);
    return true;
  });
  ipcMain.handle('log:path', () => logFile());
  // arquivos do próprio app que o renderer precisa como bytes (fetch em file:// é bloqueado)
  const APP_ASSETS = { 'webp-wasm': path.join(__dirname, 'renderer', 'vendor', 'webp', 'webp-wasm.wasm') };
  ipcMain.handle('app:asset', async (_e, name) => {
    const f = APP_ASSETS[String(name)];
    if (!f) return { ok: false, error: 'desconhecido' };
    try { const b = await fsp.readFile(f); return { ok: true, data: new Uint8Array(b.buffer, b.byteOffset, b.byteLength) }; }
    catch (e) { writeLog('error', `app:asset ${name}: ${e.message}`); return { ok: false, error: e.message }; }
  });
  ipcMain.handle('window:setFullscreen', (_e, on) => { setWindowFullscreen(!!on); return windowIsFullscreen(); });
  ipcMain.handle('window:isFullscreen', () => windowIsFullscreen());
  ipcMain.handle('file:savePng', async (_e, { defaultName, data }) => {
    const base = (defaultName || 'quadro.png').replace(/[\\/:*?"<>|]/g, '_');
    const r = await dialog.showSaveDialog(win, {
      title: 'PNG', defaultPath: path.join(libraryRoot || app.getPath('pictures'), base),
      filters: [{ name: 'PNG', extensions: ['png'] }],
    });
    if (r.canceled || !r.filePath) return { ok: false, canceled: true };
    try { await fsp.writeFile(r.filePath, Buffer.from(data)); return { ok: true, path: r.filePath }; }
    catch (e) { return { ok: false, error: e.message }; }
  });
  ipcMain.handle('file:saveAs', async (_e, { defaultName, filters, data }) => {
    const base = String(defaultName || 'export').replace(/[\\/:*?"<>|]/g, '_');
    const r = await dialog.showSaveDialog(win, {
      defaultPath: path.join(libraryRoot || app.getPath('pictures'), base),
      filters: filters || [{ name: L('allFiles'), extensions: ['*'] }],
    });
    if (r.canceled || !r.filePath) return { ok: false, canceled: true };
    try { if (data) await fsp.writeFile(r.filePath, Buffer.from(data)); return { ok: true, path: r.filePath }; }
    catch (e) { return { ok: false, error: e.message }; }
  });
  ipcMain.handle('file:pickDir', async (_e, title) => {
    const r = await dialog.showOpenDialog(win, { title: title || 'NyanGIF', properties: ['openDirectory', 'createDirectory'] });
    if (r.canceled || !r.filePaths[0]) return null;
    allowedDests.add(path.resolve(r.filePaths[0]));
    return r.filePaths[0];
  });
  ipcMain.handle('file:pickImages', async () => {
    const r = await dialog.showOpenDialog(win, { properties: ['openFile', 'multiSelections'], filters: [{ name: L('images'), extensions: ['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp'] }] });
    if (r.canceled) return [];
    const list = r.filePaths.map((p0) => path.resolve(p0));
    for (const p0 of list) extraReadable.add(p0);
    return list;
  });
  ipcMain.handle('file:writeOut', async (_e, { dest, data }) => { // grava numa pasta permitida (resultado de criar/juntar/IA)
    const d = path.resolve(String(dest || ''));
    if (!isAllowedDest(path.dirname(d)) || !MEDIA_EXT.test(d)) return { ok: false, error: 'path' };
    try { await fsp.writeFile(d, Buffer.from(data)); return { ok: true, path: d }; } catch (e) { return { ok: false, error: e.message }; }
  });
  // Metadados extras: cor dominante (preguiçosa, calculada no renderer) guardada por caminho|mtime|tamanho.
  const colorFile = () => path.join(app.getPath('userData'), 'color-cache.json');
  let colorCache = null; let colorTimer = 0;
  const loadColors = () => { if (!colorCache) { try { colorCache = JSON.parse(fs.readFileSync(colorFile(), 'utf8')); } catch { colorCache = {}; } } return colorCache; };
  ipcMain.handle('meta:colors-get', (_e, items) => {
    const c = loadColors(); const out = {};
    for (const it of items || []) { const v = c[`${it.path}|${it.mtime}|${it.size}`]; if (v) out[it.path] = v; }
    return out;
  });
  ipcMain.handle('meta:colors-set', (_e, list) => {
    const c = loadColors();
    for (const it of list || []) if (it && it.path && it.bucket) c[`${it.path}|${it.mtime}|${it.size}`] = { bucket: String(it.bucket).slice(0, 12), hex: String(it.hex || '').slice(0, 7) };
    clearTimeout(colorTimer); colorTimer = setTimeout(() => { try { fs.writeFileSync(colorFile(), JSON.stringify(c)); } catch {} }, 800);
    return true;
  });
  // Vídeo -> GIF/WebP (precisa de ffmpeg)
  let videoJob = null;
  ipcMain.handle('video:pick', async () => {
    const r = await dialog.showOpenDialog(win, { properties: ['openFile'], filters: [{ name: L('video'), extensions: ['mp4', 'webm', 'mkv', 'mov', 'avi', 'm4v', 'gif'] }] });
    if (r.canceled || !r.filePaths[0]) return null;
    const f = path.resolve(r.filePaths[0]); extraReadable.add(f); return f;
  });
  ipcMain.handle('video:probe', async (_e, f) => {
    const ffm = findFfmpeg(); if (!ffm) return { ok: false, error: 'NO_FFMPEG' };
    if (!extraReadable.has(path.resolve(String(f))) && !insideLibrary(f)) return { ok: false, error: 'path' };
    return ff.probe(ffm, path.resolve(String(f)));
  });
  ipcMain.handle('video:convert', async (_e, o = {}) => {
    const ffm = findFfmpeg(); if (!ffm) return { ok: false, error: 'NO_FFMPEG' };
    const src = path.resolve(String(o.src || '')), dest = path.resolve(String(o.dest || ''));
    if (!extraReadable.has(src) && !insideLibrary(src)) return { ok: false, error: 'path' };
    if (!isAllowedDest(path.dirname(dest)) || !/\.(gif|webp)$/i.test(dest)) return { ok: false, error: 'dest' };
    if (videoJob) return { ok: false, error: 'EM_ANDAMENTO' };
    const job = ff.videoToAnim(ffm, { ...o, src, dest }, (p0) => win && win.webContents.send('video:progress', p0));
    videoJob = job;
    try { return await job.done; } finally { videoJob = null; }
  });
  ipcMain.handle('video:cancel', () => { if (videoJob) { videoJob.proc.killedByUser = true; try { videoJob.proc.kill(); } catch {} } return true; });
  ipcMain.handle('file:saveTarget', async (_e, { defaultName, filters, inLibrary }) => { // só escolhe o caminho (o conteúdo vem depois)
    const base = safeName(defaultName || 'animacao.gif');
    const r = await dialog.showSaveDialog(win, { defaultPath: path.join((inLibrary !== false && libraryRoot) || app.getPath('pictures'), base), filters: filters || undefined });
    if (r.canceled || !r.filePath) return { ok: false, canceled: true };
    allowedDests.add(path.dirname(path.resolve(r.filePath)));
    return { ok: true, path: r.filePath };
  });
  ipcMain.handle('watch:status', () => ({ folder: watcher.folder }));
  ipcMain.handle('app:take-open-file', () => { const f = pendingOpen; pendingOpen = null; return f; });
  ipcMain.handle('file:writeInDir', async (_e, { dir, name, data }) => {
    const base = path.basename(String(name || 'file')).replace(/[\\/:*?"<>|]/g, '_');
    const dest = path.join(String(dir), base);
    const rel = path.relative(path.resolve(dir), dest);
    if (rel.startsWith('..') || path.isAbsolute(rel)) return { ok: false, error: 'path' };
    try { await fsp.writeFile(dest, Buffer.from(data)); return { ok: true, path: dest }; }
    catch (e) { return { ok: false, error: e.message }; }
  });
  ipcMain.handle('file:copyTo', async (_e, srcPaths) => {
    const list = (Array.isArray(srcPaths) ? srcPaths : [srcPaths]).filter((p0) => insideLibrary(p0));
    if (!list.length) return { ok: false, error: 'none' };
    const r = await dialog.showOpenDialog(win, { properties: ['openDirectory'] });
    if (r.canceled || !r.filePaths[0]) return { ok: false, canceled: true };
    try {
      for (const src of list) await fsp.copyFile(src, path.join(r.filePaths[0], path.basename(src)));
      return { ok: true, dest: r.filePaths[0], count: list.length };
    } catch (e) { return { ok: false, error: e.message }; }
  });
  ipcMain.handle('file:reveal', (_e, p0) => { if (canRead(p0) || isAllowedDest(path.dirname(path.resolve(String(p0))))) shell.showItemInFolder(path.resolve(String(p0))); });
  ipcMain.handle('shell:openExternal', (_e, url) => ALLOWED_URLS.has(String(url)) ? shell.openExternal(String(url)) : false);
  ipcMain.handle('ffmpeg:available', () => !!findFfmpeg());
  ipcMain.handle('media:convert', async (_e, { src, dest, format }) => {
    if (!insideLibrary(src)) return { ok: false, error: 'path' };
    const ffm = findFfmpeg();
    if (!ffm) return { ok: false, error: 'NO_FFMPEG' };
    const fmt = String(format || '');
    const out = String(dest || '');
    if (!out || out.includes('\0')) return { ok: false, error: 'dest' };
    const args = ['-y', '-i', path.resolve(src)];
    if (fmt === 'mp4') args.push('-movflags', '+faststart', '-pix_fmt', 'yuv420p', '-vf', 'scale=trunc(iw/2)*2:trunc(ih/2)*2', out);
    else if (fmt === 'webp') args.push('-loop', '0', out);
    else if (fmt === 'gif') args.push(out);
    else return { ok: false, error: 'format' };
    return await new Promise((resolve) => {
      const proc = spawn(ffm, args, { windowsHide: true });
      let err = '';
      proc.stderr.on('data', (d) => { err += d.toString(); if (err.length > 4000) err = err.slice(-4000); });
      proc.on('error', (e) => resolve({ ok: false, error: e.message }));
      proc.on('close', (code) => resolve(code === 0 ? { ok: true, path: out } : { ok: false, error: err.slice(-300) || ('code ' + code) }));
    });
  });
  // Quadros -> MP4 (para WebP animado: o ffmpeg não decodifica WebP animado). O renderer decodifica um quadro
  // por vez e envia PNGs; o ffmpeg monta o vídeo com as durações exatas (concat com "duration", vfr).
  const frameJobs = new Map();
  ipcMain.handle('media:frames-begin', async (_e, { dest } = {}) => {
    const d = path.resolve(String(dest || ''));
    if (!isAllowedDest(path.dirname(d)) || !/\.mp4$/i.test(d)) return { ok: false, error: 'path' };
    if (!findFfmpeg()) return { ok: false, error: 'NO_FFMPEG' };
    const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'nyangif-mp4-'));
    const id = crypto.randomBytes(6).toString('hex');
    frameJobs.set(id, { dir, dest: d, n: 0 });
    return { ok: true, jobId: id };
  });
  ipcMain.handle('media:frames-add', async (_e, { jobId, i, png } = {}) => {
    const j = frameJobs.get(jobId); if (!j || !Number.isInteger(i) || i < 0 || i > 200000) return false;
    await fsp.writeFile(path.join(j.dir, String(i).padStart(8, '0') + '.png'), Buffer.from(png)); j.n = Math.max(j.n, i + 1); return true;
  });
  ipcMain.handle('media:frames-end', async (_e, { jobId, durs, cancel } = {}) => {
    const j = frameJobs.get(jobId); if (!j) return { ok: false, error: 'JOB' };
    frameJobs.delete(jobId);
    try {
      if (cancel) return { ok: false, error: 'CANCELADO' };
      const ffm = findFfmpeg(); if (!ffm || !j.n) return { ok: false, error: ffm ? 'SEM_QUADROS' : 'NO_FFMPEG' };
      const lines = ['ffconcat version 1.0'];
      // "option framerate 1000": base de tempo de 1 ms (o padrão de 25 fps arredondaria os tempos para 40 ms)
      for (let i = 0; i < j.n; i++) lines.push(`file '${String(i).padStart(8, '0')}.png'`, 'option framerate 1000', `duration ${(Math.max(10, +(durs && durs[i]) || 100) / 1000).toFixed(3)}`);
      lines.push(`file '${String(j.n - 1).padStart(8, '0')}.png'`, 'option framerate 1000'); // cópia de 1 ms que fecha a duração do último quadro
      await fsp.writeFile(path.join(j.dir, 'lista.txt'), lines.join('\n'));
      const args = ['-hide_banner', '-y', '-f', 'concat', '-safe', '0', '-i', 'lista.txt', '-fps_mode', 'vfr', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-vf', 'scale=trunc(iw/2)*2:trunc(ih/2)*2', '-video_track_timescale', '1000', '-movflags', '+faststart', j.dest];
      return await new Promise((resolve) => {
        const proc = spawn(ffm, args, { cwd: j.dir, windowsHide: true });
        let err = '';
        proc.stderr.on('data', (d) => { err += d.toString(); if (err.length > 4000) err = err.slice(-4000); });
        proc.on('error', (e) => resolve({ ok: false, error: e.message }));
        proc.on('close', (code) => { if (code !== 0) fsp.unlink(j.dest).catch(() => {}); resolve(code === 0 ? { ok: true, path: j.dest } : { ok: false, error: err.trim().split('\n').slice(-2).join(' ') || ('code ' + code) }); });
      });
    } finally { await fsp.rm(j.dir, { recursive: true, force: true }).catch(() => {}); }
  });
  app.on('will-quit', () => { for (const j of frameJobs.values()) { try { fs.rmSync(j.dir, { recursive: true, force: true }); } catch {} } });
  ipcMain.handle('library:hashes', async (_e, paths) => {
    const list = (paths || []).filter((p0) => insideLibrary(p0));
    const out = [];
    for (const p0 of list) {
      try {
        const hash = await new Promise((resolve, reject) => {
          const h = crypto.createHash('sha256');
          const stream = fs.createReadStream(p0);
          stream.on('data', (c) => h.update(c));
          stream.on('end', () => resolve(h.digest('hex')));
          stream.on('error', reject);
        });
        const st = await fsp.stat(p0);
        out.push({ path: p0, hash, size: st.size });
      } catch { out.push({ path: p0, hash: null, size: 0 }); }
    }
    return out;
  });
  ipcMain.on('drag:start', (event, filePath) => {
    if (!insideLibrary(filePath)) return;
    const icon = path.join(__dirname, 'assets', 'icons', 'icon-64.png');
    try { event.sender.startDrag({ file: path.resolve(filePath), icon }); } catch (e) { console.error('drag:', e.message); }
  });
  let lastTrim = 0;
  ipcMain.handle('mem:trim', async () => {
    if (!win || Date.now() - lastTrim < 4000) return false;
    lastTrim = Date.now();
    const dbg = win.webContents.debugger;
    let attachedHere = false;
    try {
      if (!dbg.isAttached()) { dbg.attach('1.3'); attachedHere = true; }
      await dbg.sendCommand('Memory.simulatePressureNotification', { level: 'critical' });
      return true;
    } catch { return false; } finally { if (attachedHere) { try { dbg.detach(); } catch {} } }
  });
}


function windowIsFullscreen() {
  if (!win) return false;
  try { if (win.isFullScreen()) return true; } catch {}
  try { if (typeof win.isSimpleFullScreen === 'function' && win.isSimpleFullScreen()) return true; } catch {}
  return false;
}
function setWindowFullscreen(on) {
  if (!win) return false;
  try { win.setFullScreen(!!on); } catch {}
  if (!on) {
    try { if (typeof win.setSimpleFullScreen === 'function' && win.isSimpleFullScreen()) win.setSimpleFullScreen(false); } catch {}
  }
  return windowIsFullscreen();
}
function exitHtmlFullscreenInPage() {
  if (!win || win.isDestroyed()) return;
  win.webContents.executeJavaScript(
    '(function(){var d=document; if(d.fullscreenElement&&d.exitFullscreen) return d.exitFullscreen(); if(d.webkitFullscreenElement&&d.webkitExitFullscreen){d.webkitExitFullscreen();}})()'
  ).catch(() => {});
}

function createWindow() {
  win = new BrowserWindow({
    width: 1360, height: 860, minWidth: 800, minHeight: 540,
    backgroundColor: '#07040c', title: 'NyanGIF', show: false,
    icon: path.join(__dirname, '..', 'build', 'icon.png'),
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  win.once('ready-to-show', () => win.show());
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  win.webContents.on('before-input-event', (_e, input) => {
    if (input.type !== 'keyDown') return;
    const devtools = (input.control || input.meta) && input.shift && String(input.key).toLowerCase() === 'i';
    if (devtools || (input.key === 'F12' && process.env.GIFLIB_DEVTOOLS)) { _e.preventDefault(); win.webContents.toggleDevTools(); return; }
    if (input.control || input.meta || input.alt) return;
    const key = String(input.key);
    if (key === 'F11') {
      _e.preventDefault();
      const next = !windowIsFullscreen();
      setWindowFullscreen(next);
      if (!next) exitHtmlFullscreenInPage();
      return;
    }
    if (key === 'Escape') {
      const was = windowIsFullscreen();
      if (was) {
        _e.preventDefault();
        setWindowFullscreen(false);
      }
      exitHtmlFullscreenInPage();
      // Avisa o renderer: se a janela estava em tela cheia, o Esc só sai dela (não fecha o visualizador).
      try { win.webContents.send('input:escape', { windowWasFullscreen: was }); } catch {}
    }
  });
  win.webContents.on('console-message', (ev) => {
    const level = ev && typeof ev.level === 'string' ? ev.level : '';
    if (level === 'error') writeLog('error', `console: ${ev.message} @ ${ev.sourceId || ''}:${ev.lineNumber || 0}`);
  });
  win.webContents.on('preload-error', (_e, p0, err) => writeLog('error', 'preload falhou: ' + p0, err && err.stack));
  win.webContents.on('did-fail-load', (_e, code, desc, url) => writeLog('error', `falha ao carregar a interface: ${code} ${desc} ${url}`));
  win.webContents.on('render-process-gone', (_e, d) => writeLog('error', 'renderer encerrado: ' + JSON.stringify(d)));
  win.webContents.on('unresponsive', () => writeLog('warn', 'janela sem resposta (renderer travado)'));
  win.webContents.on('responsive', () => writeLog('info', 'janela voltou a responder'));
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.on('enter-full-screen', () => win.webContents.send('fullscreen-changed', true));
  win.on('leave-full-screen', () => win.webContents.send('fullscreen-changed', false));
  win.on('closed', () => { win = null; });
}

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) app.quit();
else {
  app.on('second-instance', (_e, argv, cwd) => {
    if (win) { if (win.isMinimized()) win.restore(); win.focus(); }
    const f = fileFromArgv(argv, cwd);
    if (f) { writeLog('info', 'abrir com (segunda instância): ' + f); deliverOpenFile(f); }
  });
  app.on('child-process-gone', (_e, d) => writeLog('warn', 'processo filho encerrado: ' + JSON.stringify(d)));
  app.whenReady().then(() => {
    writeLog('info', `NyanGIF ${app.getVersion()} iniciado — Electron ${process.versions.electron}, Chrome ${process.versions.chrome}, ${process.platform} ${require('os').release()} ${process.arch}`);
    buildMenu(uiLang());
    registerProtocol();
    setupModules();
    registerIpc();
    pendingOpen = fileFromArgv(process.argv, process.cwd());
    if (pendingOpen) { extraReadable.add(pendingOpen); writeLog('info', 'abrir com: ' + pendingOpen); }
    createWindow();
    updater.onStartup();
    app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
  });
  app.on('window-all-closed', () => app.quit());
}
