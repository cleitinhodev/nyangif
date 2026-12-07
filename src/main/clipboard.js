// NyanGIF — copiar arquivos (GIF/WebP) para a área de transferência como ARQUIVO (colar no Explorer, Discord, etc.)
// e copiar o quadro atual como imagem.
const path = require('path');
const { spawn } = require('child_process');
const { pathToFileURL } = require('url');

// Electron 40+: a área de transferência segue a API do W3C (clipboard.write([ClipboardItem])); formatos do sistema
// sem MIME padrão usam o formato "electron application/osclipboard;format=\"...\"".
const raw = (fmt) => `electron application/osclipboard;format="${fmt}"`;

module.exports = function setupClipboard({ ipcMain, clipboard, ClipboardItem, nativeImage, canRead, writeLog }) {
  function powershellSetClipboard(paths) {
    return new Promise((resolve) => {
      // caminhos passados por variável de ambiente: nada é interpolado no comando
      const cmd = "$p = $env:NYANGIF_CLIP -split \"`n\" | Where-Object { $_ }; Set-Clipboard -LiteralPath $p";
      let err = '';
      const proc = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', cmd], {
        windowsHide: true, env: { ...process.env, NYANGIF_CLIP: paths.join('\n') },
      });
      const timer = setTimeout(() => { try { proc.kill(); } catch {} resolve({ ok: false, error: 'timeout' }); }, 15000);
      proc.stderr.on('data', (d) => { err += d; });
      proc.on('error', (e) => { clearTimeout(timer); resolve({ ok: false, error: e.message }); });
      proc.on('close', (code) => { clearTimeout(timer); resolve(code === 0 ? { ok: true } : { ok: false, error: err.trim().slice(0, 300) || 'code ' + code }); });
    });
  }

  ipcMain.handle('clip:copyFiles', async (_e, list) => {
    const paths = (Array.isArray(list) ? list : [list]).map((p) => path.resolve(String(p))).filter((p) => canRead(p));
    if (!paths.length) return { ok: false, error: 'none' };
    if (process.platform === 'win32') {
      const r = await powershellSetClipboard(paths);
      if (r.ok) return { ok: true, method: 'CF_HDROP', count: paths.length };
      writeLog('warn', 'clipboard: Set-Clipboard falhou (' + r.error + '); usando FileNameW');
      try {
        await clipboard.write([new ClipboardItem({ [raw('FileNameW')]: new Blob([Buffer.from(paths[0] + '\0', 'utf16le')]), 'text/plain': paths[0] })]);
        return { ok: true, method: 'FileNameW', count: 1 };
      } catch (e) { return { ok: false, error: e.message }; }
    }
    try {
      const uris = paths.map((p) => pathToFileURL(p).href);
      const item = process.platform === 'darwin'
        ? { [raw('public.file-url')]: new Blob([uris[0]]), 'text/plain': paths.join('\n') }
        : { [raw('text/uri-list')]: new Blob([uris.join('\r\n') + '\r\n']), 'text/plain': paths.join('\n') };
      await clipboard.write([new ClipboardItem(item)]);
      return { ok: true, method: 'uri-list', count: paths.length };
    } catch (e) { return { ok: false, error: e.message }; }
  });

  ipcMain.handle('clip:copyImage', async (_e, png) => {
    try {
      const buf = Buffer.from(png);
      const img = nativeImage.createFromBuffer(buf);
      if (img.isEmpty()) return { ok: false, error: 'imagem vazia' };
      await clipboard.write([new ClipboardItem({ 'image/png': new Blob([buf], { type: 'image/png' }) })]);
      return { ok: true, w: img.getSize().width, h: img.getSize().height };
    } catch (e) { return { ok: false, error: e.message }; }
  });
};
