// NyanGIF — lixeira interna: os arquivos vão para "<biblioteca>/.nyangif-trash" e podem ser restaurados.
// "Excluir definitivamente" envia para a Lixeira do sistema (shell.trashItem), nunca apaga direto.
const path = require('path');
const fs = require('fs');
const fsp = fs.promises;
const crypto = require('crypto');
const { spawn } = require('child_process');
const { uniquePath } = require('./util');

const TRASH_DIR = '.nyangif-trash';

module.exports = function setupTrash({ app, ipcMain, shell, insideLibrary, getLibraryRoot, writeLog }) {
  const indexFile = () => path.join(app.getPath('userData'), 'trash.json');
  const readIndex = () => { try { return JSON.parse(fs.readFileSync(indexFile(), 'utf8')); } catch { return []; } };
  const writeIndex = (list) => { try { fs.writeFileSync(indexFile(), JSON.stringify(list, null, 1)); } catch (e) { writeLog('error', 'lixeira: índice: ' + e.message); } };

  async function moveFile(src, dest) {
    try { await fsp.rename(src, dest); }
    catch (e) {
      if (e.code !== 'EXDEV') throw e;
      await fsp.copyFile(src, dest); await fsp.unlink(src);
    }
  }
  function hideOnWindows(dir) {
    if (process.platform !== 'win32') return;
    try { spawn('attrib', ['+h', dir], { windowsHide: true, stdio: 'ignore' }).on('error', () => {}); } catch {}
  }

  ipcMain.handle('trash:move', async (_e, paths) => {
    const root = getLibraryRoot();
    const list = (Array.isArray(paths) ? paths : [paths]).map((p) => path.resolve(String(p))).filter((p) => insideLibrary(p) && !p.split(path.sep).includes(TRASH_DIR));
    if (!root || !list.length) return { ok: false, error: 'none' };
    const dir = path.join(root, TRASH_DIR);
    await fsp.mkdir(dir, { recursive: true }); hideOnWindows(dir);
    const index = readIndex(); const moved = []; const failed = [];
    for (const src of list) {
      const id = Date.now().toString(36) + crypto.randomBytes(3).toString('hex');
      const stored = path.join(dir, `${id}__${path.basename(src)}`);
      try {
        const st = await fsp.stat(src);
        await moveFile(src, stored);
        const entry = { id, original: src, stored, name: path.basename(src), size: st.size, deletedAt: Date.now(), root };
        index.push(entry); moved.push(entry);
      } catch (e) { failed.push({ path: src, error: e.code || e.message }); writeLog('warn', `lixeira: falha ao mover "${src}": ${e.message}`); }
    }
    writeIndex(index);
    return { ok: moved.length > 0, moved, failed };
  });

  ipcMain.handle('trash:list', async () => {
    const index = readIndex(); const alive = [];
    for (const e of index) { try { await fsp.access(e.stored); alive.push(e); } catch {} }
    if (alive.length !== index.length) writeIndex(alive);
    return alive.sort((a, b) => b.deletedAt - a.deletedAt);
  });

  ipcMain.handle('trash:restore', async (_e, ids) => {
    const want = new Set(ids || []); const index = readIndex(); const keep = []; const restored = []; const failed = [];
    for (const e of index) {
      if (!want.has(e.id)) { keep.push(e); continue; }
      try {
        await fsp.mkdir(path.dirname(e.original), { recursive: true });
        const dest = await uniquePath(path.dirname(e.original), path.basename(e.original));
        await moveFile(e.stored, dest);
        restored.push({ ...e, restoredTo: dest });
      } catch (err) { keep.push(e); failed.push({ id: e.id, error: err.code || err.message }); }
    }
    writeIndex(keep);
    return { ok: restored.length > 0, restored, failed };
  });

  async function purge(ids) {
    const want = ids === '*' ? null : new Set(ids || []); const index = readIndex(); const keep = []; let n = 0;
    for (const e of index) {
      if (want && !want.has(e.id)) { keep.push(e); continue; }
      try { await shell.trashItem(e.stored); n++; }
      catch (err) {
        writeLog('warn', `lixeira: trashItem falhou para "${e.stored}": ${err.message}; apagando`);
        try { await fsp.unlink(e.stored); n++; } catch { keep.push(e); }
      }
    }
    writeIndex(keep);
    return { ok: true, count: n };
  }
  ipcMain.handle('trash:purge', (_e, ids) => purge(ids));
  ipcMain.handle('trash:empty', () => purge('*'));
  return { TRASH_DIR };
};
