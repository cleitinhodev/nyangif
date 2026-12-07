// NyanGIF — processo principal (Electron)
const { app, BrowserWindow, dialog, ipcMain, protocol, net, shell, Menu } = require('electron');
const path = require('path');
const fs = require('fs');
const fsp = fs.promises;
const crypto = require('crypto');
const { pathToFileURL } = require('url');
const { spawn, execFileSync } = require('child_process');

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

let win = null;
let libraryRoot = null;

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
  theme: 'dark', lang: 'pt-BR', hoverOnly: false,
  favorites: [], collections: [], shortcuts: [], tags: {},
};
function readSettings() {
  try { return { ...DEFAULTS, ...JSON.parse(fs.readFileSync(settingsFile(), 'utf8')) }; } catch { return { ...DEFAULTS }; }
}
function writeSettings(patch) {
  const s = { ...readSettings(), ...patch };
  try { fs.mkdirSync(path.dirname(settingsFile()), { recursive: true }); fs.writeFileSync(settingsFile(), JSON.stringify(s, null, 2)); } catch (e) { console.error('config:', e.message); }
  return s;
}

const MENU = {
  'pt-BR': { file: 'Arquivo', openFolder: 'Abrir pasta…', exit: 'Sair', view: 'Exibir', fullscreen: 'Tela cheia', themeDark: 'Tema escuro', themeLight: 'Tema claro', help: 'Ajuda', about: 'Sobre o NyanGIF', site: 'Site', repo: 'Repositório', donate: 'Donate' },
  en: { file: 'File', openFolder: 'Open folder…', exit: 'Quit', view: 'View', fullscreen: 'Full screen', themeDark: 'Dark theme', themeLight: 'Light theme', help: 'Help', about: 'About NyanGIF', site: 'Website', repo: 'Repository', donate: 'Donate' },
  es: { file: 'Archivo', openFolder: 'Abrir carpeta…', exit: 'Salir', view: 'Ver', fullscreen: 'Pantalla completa', themeDark: 'Tema oscuro', themeLight: 'Tema claro', help: 'Ayuda', about: 'Acerca de NyanGIF', site: 'Sitio', repo: 'Repositorio', donate: 'Donar' },
  ja: { file: 'ファイル', openFolder: 'フォルダーを開く…', exit: '終了', view: '表示', fullscreen: '全画面', themeDark: 'ダークテーマ', themeLight: 'ライトテーマ', help: 'ヘルプ', about: 'NyanGIF について', site: 'サイト', repo: 'リポジトリ', donate: '寄付' },
};

function buildMenu(lang) {
  const t = MENU[lang] || MENU['pt-BR'];
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    { label: t.file, submenu: [
      { label: t.openFolder, accelerator: 'CmdOrCtrl+O', click: () => win && win.webContents.send('menu:open-folder') },
      { type: 'separator' }, { role: 'quit', label: t.exit },
    ]},
    { label: t.view, submenu: [
      { label: t.fullscreen, click: () => { if (win) win.setFullScreen(!win.isFullScreen()); } },
      { type: 'separator' },
      { label: t.themeDark, click: () => win && win.webContents.send('menu:theme', 'dark') },
      { label: t.themeLight, click: () => win && win.webContents.send('menu:theme', 'light') },
    ]},
    { label: t.help, submenu: [
      { label: t.about, click: () => win && win.webContents.send('menu:about') },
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

async function readGifHeader(fh) {
  const buf = Buffer.alloc(10);
  const { bytesRead } = await fh.read(buf, 0, 10, 0);
  if (bytesRead < 10) return null;
  const sig = buf.toString('latin1', 0, 6);
  if (sig !== 'GIF87a' && sig !== 'GIF89a') return null;
  const w = buf.readUInt16LE(6), h = buf.readUInt16LE(8);
  return w > 0 && h > 0 ? { w, h } : null;
}

function parseGifDuration(buf) {
  if (buf.length < 13) return { duration: 0, frames: 0 };
  const packed = buf[10];
  let i = 13;
  if (packed & 0x80) i += 3 * (1 << ((packed & 7) + 1));
  let duration = 0, frames = 0, lastDelay = 10;
  while (i < buf.length) {
    const b = buf[i];
    if (b === 0x3B) break;
    if (b === 0x21) {
      if (i + 2 >= buf.length) break;
      const label = buf[i + 1];
      i += 2;
      if (label === 0xF9 && i + 5 < buf.length && buf[i] >= 4) {
        const delay = buf.readUInt16LE(i + 2);
        lastDelay = delay < 2 ? 10 : delay;
      }
      while (i < buf.length) { const sz = buf[i++]; if (!sz) break; i += sz; }
    } else if (b === 0x2C) {
      if (i + 10 > buf.length) break;
      const imgPacked = buf[i + 9];
      i += 10;
      if (imgPacked & 0x80) i += 3 * (1 << ((imgPacked & 7) + 1));
      i += 1;
      while (i < buf.length) { const sz = buf[i++]; if (!sz) break; i += sz; }
      frames++; duration += lastDelay * 10;
    } else break;
  }
  return { duration, frames: frames || 1 };
}

function parseWebp(buf) {
  if (buf.length < 16 || buf.toString('latin1', 0, 4) !== 'RIFF' || buf.toString('latin1', 8, 12) !== 'WEBP') return null;
  let off = 12, w = 0, h = 0, duration = 0, frames = 0;
  while (off + 8 <= buf.length) {
    const fourcc = buf.toString('latin1', off, off + 4);
    const sz = buf.readUInt32LE(off + 4);
    const data = off + 8;
    if (fourcc === 'VP8X' && data + 10 <= buf.length) {
      w = (buf[data + 4] | (buf[data + 5] << 8) | (buf[data + 6] << 16)) + 1;
      h = (buf[data + 7] | (buf[data + 8] << 8) | (buf[data + 9] << 16)) + 1;
    } else if (fourcc === 'ANMF' && data + 16 <= buf.length) {
      frames++;
      duration += buf[data + 12] | (buf[data + 13] << 8) | (buf[data + 14] << 16);
      if (!w) {
        w = (buf[data + 6] | (buf[data + 7] << 8) | (buf[data + 8] << 16)) + 1;
        h = (buf[data + 9] | (buf[data + 10] << 8) | (buf[data + 11] << 16)) + 1;
      }
    } else if (fourcc === 'VP8 ' && !w && data + 10 <= buf.length) {
      const start = data + 3;
      if (buf[start] === 0x9d && buf[start + 1] === 0x01 && buf[start + 2] === 0x2a) {
        w = buf.readUInt16LE(start + 3) & 0x3fff;
        h = buf.readUInt16LE(start + 5) & 0x3fff;
      }
    } else if (fourcc === 'VP8L' && !w && data + 5 <= buf.length && buf[data] === 0x2f) {
      const bits = buf[data + 1] | (buf[data + 2] << 8) | (buf[data + 3] << 16) | (buf[data + 4] << 24);
      w = (bits & 0x3fff) + 1; h = ((bits >> 14) & 0x3fff) + 1;
    }
    off = data + sz + (sz & 1);
  }
  if (!(w > 0 && h > 0)) return null;
  return { w, h, duration, frames: frames || 1, kind: 'webp' };
}

function parsePng(buf) {
  if (buf.length < 33) return null;
  const sig = [137, 80, 78, 71, 13, 10, 26, 10];
  for (let i = 0; i < 8; i++) if (buf[i] !== sig[i]) return null;
  if (buf.toString('latin1', 12, 16) !== 'IHDR') return null;
  const w = buf.readUInt32BE(16), h = buf.readUInt32BE(20);
  if (!(w > 0 && h > 0)) return null;
  let off = 8, apng = false, frames = 0, duration = 0;
  while (off + 12 <= buf.length) {
    const sz = buf.readUInt32BE(off);
    const type = buf.toString('latin1', off + 4, off + 8);
    const data = off + 8;
    if (type === 'acTL' && data + 8 <= buf.length) { apng = true; frames = buf.readUInt32BE(data); }
    if (type === 'fcTL' && data + 26 <= buf.length) {
      const dn = buf.readUInt16BE(data + 20);
      const dd = buf.readUInt16BE(data + 22) || 100;
      duration += (dn / dd) * 1000;
    }
    if (type === 'IEND') break;
    off = data + sz + 4;
  }
  if (!apng) return { skip: true };
  return { w, h, duration: Math.round(duration), frames: frames || 1, kind: 'apng' };
}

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

function findFfmpeg() {
  try { execFileSync('ffmpeg', ['-version'], { timeout: 4000, stdio: 'ignore', windowsHide: true }); return 'ffmpeg'; }
  catch { return null; }
}

function registerProtocol() {
  protocol.handle(SCHEME, async (request) => {
    try {
      const u = new URL(request.url);
      const filePath = path.resolve(decodeURIComponent(u.pathname.slice(1)));
      if (!insideLibrary(filePath) || !MEDIA_EXT.test(filePath)) return new Response('Proibido', { status: 403 });
      const res = await net.fetch(pathToFileURL(filePath).toString(), { bypassCustomProtocolHandlers: true });
      const headers = new Headers(res.headers);
      headers.set('Access-Control-Allow-Origin', '*');
      headers.set('Cache-Control', 'no-store');
      headers.set('Content-Type', mimeOf(filePath));
      return new Response(res.body, { status: res.status, headers });
    } catch { return new Response('Não encontrado', { status: 404 }); }
  });
}

const SETTING_KEYS = ['rowHeight', 'sort', 'recursive', 'theme', 'lang', 'hoverOnly', 'favorites', 'collections', 'shortcuts', 'tags'];

function registerIpc() {
  ipcMain.handle('settings:get', async () => {
    const s = readSettings();
    const exists = async (p0) => { try { return (await fsp.stat(p0)).isDirectory(); } catch { return false; } };
    s.recent = (await Promise.all((s.recent || []).map(async (p0) => ((await exists(p0)) ? p0 : null)))).filter(Boolean);
    s.shortcuts = (await Promise.all((s.shortcuts || []).map(async (p0) => ((await exists(p0)) ? p0 : null)))).filter(Boolean);
    if (s.lastFolder && !(await exists(s.lastFolder))) s.lastFolder = null;
    s.about = { ...ABOUT_LINKS, version: app.getVersion(), name: 'NyanGIF' };
    s.ffmpeg = !!findFfmpeg();
    return s;
  });
  ipcMain.handle('settings:set', (_e, patch) => {
    const allowed = {};
    for (const k of SETTING_KEYS) if (k in patch) allowed[k] = patch[k];
    const s = writeSettings(allowed);
    if ('lang' in allowed) buildMenu(allowed.lang);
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
      return { ok: true, ffmpeg: !!findFfmpeg(), ...res };
    } catch (e) {
      return { ok: false, error: e.message === 'NAO_PASTA' ? 'NAO_PASTA' : String(e.message) };
    }
  });
  ipcMain.handle('file:read', async (_e, p0) => {
    const full = path.resolve(String(p0 || ''));
    if (!insideLibrary(full) || !MEDIA_EXT.test(full)) return { ok: false, error: 'FORA_DA_BIBLIOTECA' };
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
      filters: filters || [{ name: 'All', extensions: ['*'] }],
    });
    if (r.canceled || !r.filePath) return { ok: false, canceled: true };
    try { if (data) await fsp.writeFile(r.filePath, Buffer.from(data)); return { ok: true, path: r.filePath }; }
    catch (e) { return { ok: false, error: e.message }; }
  });
  ipcMain.handle('file:pickDir', async (_e, title) => {
    const r = await dialog.showOpenDialog(win, { title: title || 'NyanGIF', properties: ['openDirectory'] });
    return r.canceled || !r.filePaths[0] ? null : r.filePaths[0];
  });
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
  ipcMain.handle('file:reveal', (_e, p0) => { if (insideLibrary(p0)) shell.showItemInFolder(path.resolve(String(p0))); });
  ipcMain.handle('shell:openExternal', (_e, url) => ALLOWED_URLS.has(String(url)) ? shell.openExternal(String(url)) : false);
  ipcMain.handle('ffmpeg:available', () => !!findFfmpeg());
  ipcMain.handle('media:convert', async (_e, { src, dest, format }) => {
    if (!insideLibrary(src)) return { ok: false, error: 'path' };
    const ff = findFfmpeg();
    if (!ff) return { ok: false, error: 'NO_FFMPEG' };
    const fmt = String(format || '');
    const out = String(dest || '');
    if (!out || out.includes('\0')) return { ok: false, error: 'dest' };
    const args = ['-y', '-i', path.resolve(src)];
    if (fmt === 'mp4') args.push('-movflags', '+faststart', '-pix_fmt', 'yuv420p', '-vf', 'scale=trunc(iw/2)*2:trunc(ih/2)*2', out);
    else if (fmt === 'webp') args.push('-loop', '0', out);
    else if (fmt === 'gif') args.push(out);
    else return { ok: false, error: 'format' };
    return await new Promise((resolve) => {
      const proc = spawn(ff, args, { windowsHide: true });
      let err = '';
      proc.stderr.on('data', (d) => { err += d.toString(); if (err.length > 4000) err = err.slice(-4000); });
      proc.on('error', (e) => resolve({ ok: false, error: e.message }));
      proc.on('close', (code) => resolve(code === 0 ? { ok: true, path: out } : { ok: false, error: err.slice(-300) || ('code ' + code) }));
    });
  });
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
  app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });
  app.on('child-process-gone', (_e, d) => writeLog('warn', 'processo filho encerrado: ' + JSON.stringify(d)));
  app.whenReady().then(() => {
    writeLog('info', `NyanGIF ${app.getVersion()} iniciado — Electron ${process.versions.electron}, Chrome ${process.versions.chrome}, ${process.platform} ${require('os').release()} ${process.arch}`);
    buildMenu(readSettings().lang || 'pt-BR');
    registerProtocol();
    registerIpc();
    createWindow();
    app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
  });
  app.on('window-all-closed', () => app.quit());
}
