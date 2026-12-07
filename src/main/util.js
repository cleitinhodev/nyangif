// NyanGIF — utilitários do processo principal.
const path = require('path');
const fs = require('fs');
const fsp = fs.promises;
const crypto = require('crypto');

const MEDIA_EXT = /\.(gif|webp|png)$/i;
const RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;

// Nome de arquivo seguro no Windows (sem caracteres proibidos, nomes reservados, pontos/espaços finais).
function safeName(name, fallback = 'arquivo') {
  let s = String(name || '').normalize('NFC').replace(/[\u0000-\u001f<>:"/\\|?*\u007f]/g, '_').replace(/[. ]+$/g, '').trim();
  if (!s || /^\.+$/.test(s)) s = fallback;
  const ext = path.extname(s), base = s.slice(0, s.length - ext.length);
  if (RESERVED.test(base)) s = '_' + s;
  if (s.length > 150) s = base.slice(0, 150 - ext.length) + ext;
  return s;
}
// "nome.gif" -> "nome (1).gif" se já existir.
async function uniquePath(dir, name) {
  const ext = path.extname(name), base = name.slice(0, name.length - ext.length);
  let p = path.join(dir, name), k = 1;
  while (true) {
    try { await fsp.access(p); } catch { return p; }
    p = path.join(dir, `${base} (${k++})${ext}`);
  }
}
function sha256File(p) {
  return new Promise((resolve, reject) => {
    const h = crypto.createHash('sha256');
    fs.createReadStream(p).on('data', (c) => h.update(c)).on('end', () => resolve(h.digest('hex'))).on('error', reject);
  });
}
const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');
function isInside(root, p) {
  if (!root) return false;
  const rel = path.relative(path.resolve(root), path.resolve(String(p)));
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}
module.exports = { MEDIA_EXT, safeName, uniquePath, sha256File, sha256, isInside };
