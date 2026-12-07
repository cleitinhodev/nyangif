// NyanGIF — extrator ZIP mínimo (store/deflate), em streaming, com CRC32 e proteção contra caminhos maliciosos.
// Usado para instalar as ferramentas de IA baixadas (zips oficiais dos projetos ncnn-vulkan).
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const zlib = require('zlib');
const { pipeline } = require('stream/promises');
const { Transform } = require('stream');

async function readAt(fh, pos, len) { const b = Buffer.alloc(len); const { bytesRead } = await fh.read(b, 0, len, pos); return b.subarray(0, bytesRead); }

async function listZip(file) {
  const fh = await fsp.open(file, 'r');
  try {
    const size = (await fh.stat()).size;
    const tailLen = Math.min(size, 65557);
    const tail = await readAt(fh, size - tailLen, tailLen);
    let eocd = -1;
    for (let i = tail.length - 22; i >= 0; i--) if (tail.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
    if (eocd < 0) throw new Error('ZIP inválido (sem diretório central)');
    const count = tail.readUInt16LE(eocd + 10), cdSize = tail.readUInt32LE(eocd + 12), cdOff = tail.readUInt32LE(eocd + 16);
    if (cdOff === 0xffffffff || count === 0xffff) throw new Error('ZIP64 não suportado');
    const cd = await readAt(fh, cdOff, cdSize);
    const entries = []; let p = 0;
    for (let k = 0; k < count; k++) {
      if (cd.readUInt32LE(p) !== 0x02014b50) throw new Error('ZIP inválido (entrada corrompida)');
      const method = cd.readUInt16LE(p + 10), crc = cd.readUInt32LE(p + 16), csize = cd.readUInt32LE(p + 20), usize = cd.readUInt32LE(p + 24);
      const nlen = cd.readUInt16LE(p + 28), elen = cd.readUInt16LE(p + 30), clen = cd.readUInt16LE(p + 32), local = cd.readUInt32LE(p + 42);
      const flags = cd.readUInt16LE(p + 8);
      const name = cd.toString(flags & 0x800 ? 'utf8' : 'latin1', p + 46, p + 46 + nlen).replace(/\\/g, '/');
      entries.push({ name, method, crc, csize, usize, local, dir: name.endsWith('/') });
      p += 46 + nlen + elen + clen;
    }
    return entries;
  } finally { await fh.close(); }
}

function crcCheck(expected) {
  let crc = 0;
  return new Transform({
    transform(chunk, _enc, cb) { crc = zlib.crc32(chunk, crc); cb(null, chunk); },
    flush(cb) { cb((crc >>> 0) === (expected >>> 0) ? null : new Error('CRC inválido')); },
  });
}

// keep(name) decide quais entradas extrair. Retorna a lista de arquivos gravados.
async function extractZip(file, destDir, { keep = () => true, signal } = {}) {
  const entries = await listZip(file);
  const root = path.resolve(destDir);
  const written = [];
  const fh = await fsp.open(file, 'r');
  try {
    for (const e of entries) {
      if (signal && signal.aborted) throw Object.assign(new Error('cancelado'), { code: 'CANCELADO' });
      if (e.dir || !keep(e.name)) continue;
      const target = path.resolve(root, e.name);
      const rel = path.relative(root, target);
      if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) throw new Error('caminho inseguro no ZIP: ' + e.name);
      if (e.method !== 0 && e.method !== 8) throw new Error('compressão não suportada no ZIP: ' + e.method);
      const lh = await readAt(fh, e.local, 30);
      if (lh.readUInt32LE(0) !== 0x04034b50) throw new Error('ZIP inválido (cabeçalho local)');
      const start = e.local + 30 + lh.readUInt16LE(26) + lh.readUInt16LE(28);
      await fsp.mkdir(path.dirname(target), { recursive: true });
      const src = fs.createReadStream(file, e.csize ? { start, end: start + e.csize - 1 } : { start, end: start });
      const stages = [src];
      if (e.method === 8) stages.push(zlib.createInflateRaw());
      else if (!e.csize) { src.destroy(); await fsp.writeFile(target, Buffer.alloc(0)); written.push(target); continue; }
      stages.push(crcCheck(e.crc), fs.createWriteStream(target));
      await pipeline(...stages);
      written.push(target);
    }
  } finally { await fh.close(); }
  return written;
}
module.exports = { listZip, extractZip };
