// NyanGIF — leitura de cabeçalhos/metadados de GIF, WebP e APNG (sem decodificar a imagem).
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


// Tipo pelo conteúdo (não pela extensão).
function sniffType(buf) {
  if (!buf || buf.length < 12) return null;
  const a = buf.toString('latin1', 0, 6);
  if (a === 'GIF87a' || a === 'GIF89a') return 'gif';
  if (buf.toString('latin1', 0, 4) === 'RIFF' && buf.toString('latin1', 8, 12) === 'WEBP') return 'webp';
  if (buf[0] === 0x89 && buf.toString('latin1', 1, 4) === 'PNG') return 'png';
  if (buf[0] === 0xff && buf[1] === 0xd8) return 'jpeg';
  const head = buf.toString('utf8', 0, Math.min(buf.length, 512)).trimStart().toLowerCase();
  if (head.startsWith('<!doctype html') || head.startsWith('<html') || head.includes('<head') || head.includes('<body')) return 'html';
  return null;
}
// Informações rápidas de GIF/WebP já baixado: dimensões, quadros, animado.
function imageInfo(buf) {
  const type = sniffType(buf);
  if (type === 'gif') {
    const w = buf.readUInt16LE(6), h = buf.readUInt16LE(8);
    const d = parseGifDuration(buf);
    return { type, w, h, frames: d.frames, duration: d.duration, animated: d.frames > 1 };
  }
  if (type === 'webp') {
    const i = parseWebp(buf);
    if (!i) return { type, w: 0, h: 0, frames: 0, animated: false };
    return { type, w: i.w, h: i.h, frames: i.frames, duration: i.duration, animated: i.frames > 1 };
  }
  return { type };
}
module.exports = { readGifHeader, parseGifDuration, parseWebp, parsePng, sniffType, imageInfo };
