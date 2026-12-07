// NyanGIF — pasta monitorada: avisa a interface quando arquivos aparecem, mudam ou somem.
// fs.watch com debounce; espera o arquivo parar de crescer (cópias/downloads em andamento) antes de avisar.
// No Windows, erros do observador (pasta apagada, rede caiu: EPERM) encerram o observador sem derrubar o app.
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const { MEDIA_EXT } = require('./util');

const DEBOUNCE = 700, STABLE_WAIT = 350, MAX_WAIT_ROUNDS = 20;
const IGNORE = /(^|[\\/])\.nyangif-trash([\\/]|$)|\.(part|crdownload|tmp|download)$|(^|[\\/])~\$/i;

module.exports = function setupWatch({ getWin, writeLog }) {
  let watcher = null, folder = null, timer = 0, changed = new Set(), rounds = 0;

  function stop() {
    clearTimeout(timer); timer = 0; changed.clear();
    if (watcher) { try { watcher.close(); } catch {} watcher = null; }
    folder = null;
  }
  async function sizes(list) {
    const out = new Map();
    for (const f of list) { try { const st = await fsp.stat(path.join(folder, f)); out.set(f, st.size + ':' + st.mtimeMs); } catch { out.set(f, 'gone'); } }
    return out;
  }
  function schedule() {
    clearTimeout(timer);
    timer = setTimeout(async () => {
      if (!folder) return;
      const list = [...changed];
      const a = await sizes(list); await new Promise((r) => setTimeout(r, STABLE_WAIT)); const b = await sizes(list);
      const growing = list.some((f) => a.get(f) !== b.get(f));
      if (growing && ++rounds < MAX_WAIT_ROUNDS) { schedule(); return; }
      rounds = 0; changed.clear();
      const win = getWin();
      if (win && !win.isDestroyed()) win.webContents.send('library:changed', { folder, files: list });
    }, DEBOUNCE);
  }
  function start(dir, recursive) {
    stop();
    try {
      folder = path.resolve(dir);
      watcher = fs.watch(folder, { recursive: !!recursive, persistent: false }, (_ev, file) => {
        const f = file ? String(file) : '';
        if (f && IGNORE.test(f)) return;
        if (f && !MEDIA_EXT.test(f) && path.extname(f)) return; // arquivo de outro tipo
        changed.add(f || '*'); schedule();
      });
      watcher.on('error', (e) => {
        writeLog('warn', `pasta monitorada: observador encerrado em "${folder}": ${e.code || e.message}`);
        const win = getWin(); const f0 = folder; stop();
        if (win && !win.isDestroyed()) win.webContents.send('library:watch-error', { folder: f0, error: e.code || e.message });
      });
      return true;
    } catch (e) {
      writeLog('warn', `pasta monitorada: não foi possível observar "${dir}": ${e.message}`);
      stop(); return false;
    }
  }
  return { start, stop, get folder() { return folder; } };
};
