// NyanGIF — PNG mínimo (decodificar/codificar) e métricas de cor, sem dependências.
// Usado pelo processo principal para: (1) garantir que os quadros entregues aos binários de IA sejam PNG
// 8 bits RGB/RGBA (nunca paleta/cinza/16 bits); (2) o autoteste da placa e a verificação da saída
// (detectar imagem que virou preto e branco ou ficou distorcida).
'use strict';
const zlib = require('zlib');

const SIG = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const CRC_TABLE = (() => { const t = new Int32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c; } return t; })();
function crc32(buf) { let c = -1; for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8); return (c ^ -1) >>> 0; }

// Lê só o cabeçalho (barato): { w, h, depth, ct, interlace }
function pngHeader(buf) {
  buf = Buffer.isBuffer(buf) ? buf : Buffer.from(buf.buffer || buf, buf.byteOffset || 0, buf.byteLength);
  if (buf.length < 33 || !buf.subarray(0, 8).equals(SIG) || buf.toString('latin1', 12, 16) !== 'IHDR') return null;
  return { w: buf.readUInt32BE(16), h: buf.readUInt32BE(20), depth: buf[24], ct: buf[25], interlace: buf[28] };
}

const CHANNELS = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };
function paeth(a, b, c) { const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c); return pa <= pb && pa <= pc ? a : pb <= pc ? b : c; }

function unfilter(data, w, h, bpp, stride, start) {
  // data: Buffer descompactado; devolve linhas sem o byte de filtro
  const out = Buffer.alloc(stride * h);
  let p = start;
  for (let y = 0; y < h; y++) {
    const f = data[p++]; const row = y * stride, prev = row - stride;
    for (let x = 0; x < stride; x++) {
      const raw = data[p++]; const a = x >= bpp ? out[row + x - bpp] : 0; const b = y ? out[prev + x] : 0; const c = y && x >= bpp ? out[prev + x - bpp] : 0;
      let v;
      switch (f) { case 0: v = raw; break; case 1: v = raw + a; break; case 2: v = raw + b; break; case 3: v = raw + ((a + b) >> 1); break; case 4: v = raw + paeth(a, b, c); break; default: throw new Error('filtro PNG inválido'); }
      out[row + x] = v & 0xff;
    }
  }
  return { rows: out, next: p };
}

// Decodifica para RGBA 8 bits. Aceita todos os tipos de cor e profundidades do PNG, inclusive Adam7.
function decodePng(input) {
  const buf = Buffer.isBuffer(input) ? input : Buffer.from(input.buffer || input, input.byteOffset || 0, input.byteLength);
  const hd = pngHeader(buf); if (!hd) throw new Error('não é PNG');
  const { w, h, depth, ct, interlace } = hd;
  if (!CHANNELS[ct] || ![1, 2, 4, 8, 16].includes(depth)) throw new Error('PNG não suportado');
  if (w < 1 || h < 1 || w * h > 100e6) throw new Error('dimensões inválidas');
  let off = 8; const idat = []; let plte = null, trns = null;
  while (off + 8 <= buf.length) {
    const len = buf.readUInt32BE(off), type = buf.toString('latin1', off + 4, off + 8); const d = buf.subarray(off + 8, off + 8 + len);
    if (type === 'IDAT') idat.push(d); else if (type === 'PLTE') plte = d; else if (type === 'tRNS') trns = d; else if (type === 'IEND') break;
    off += 12 + len;
  }
  const data = zlib.inflateSync(Buffer.concat(idat));
  const ch = CHANNELS[ct], bitsPP = ch * depth, bpp = Math.max(1, bitsPP >> 3);
  const out = new Uint8Array(w * h * 4);
  const maxv = (1 << depth) - 1;
  const trnsGray = trns && ct === 0 ? trns.readUInt16BE(0) : -1;
  const trnsRGB = trns && ct === 2 ? [trns.readUInt16BE(0), trns.readUInt16BE(2), trns.readUInt16BE(4)] : null;
  const sample = (rows, row, x, k) => { // amostra k do pixel x (valor bruto na profundidade original)
    if (depth === 8) return rows[row + x * ch + k];
    if (depth === 16) return rows.readUInt16BE(row + (x * ch + k) * 2);
    const bit = (x * ch + k) * depth; return (rows[row + (bit >> 3)] >> (8 - depth - (bit & 7))) & maxv;
  };
  const to8 = (v) => depth === 16 ? v >> 8 : depth === 8 ? v : Math.round(v * 255 / maxv);
  const put = (rows, row, x, ox, oy) => {
    const o = (oy * w + ox) * 4;
    if (ct === 3) { const i = sample(rows, row, x, 0); out[o] = plte ? plte[i * 3] : 0; out[o + 1] = plte ? plte[i * 3 + 1] : 0; out[o + 2] = plte ? plte[i * 3 + 2] : 0; out[o + 3] = trns && i < trns.length ? trns[i] : 255; return; }
    if (ct === 0 || ct === 4) { const g = sample(rows, row, x, 0); const v = to8(g); out[o] = out[o + 1] = out[o + 2] = v; out[o + 3] = ct === 4 ? to8(sample(rows, row, x, 1)) : g === trnsGray ? 0 : 255; return; }
    const r = sample(rows, row, x, 0), g = sample(rows, row, x, 1), b = sample(rows, row, x, 2);
    out[o] = to8(r); out[o + 1] = to8(g); out[o + 2] = to8(b);
    out[o + 3] = ct === 6 ? to8(sample(rows, row, x, 3)) : trnsRGB && r === trnsRGB[0] && g === trnsRGB[1] && b === trnsRGB[2] ? 0 : 255;
  };
  const passes = interlace ? [[0, 0, 8, 8], [4, 0, 8, 8], [0, 4, 4, 8], [2, 0, 4, 4], [0, 2, 2, 4], [1, 0, 2, 2], [0, 1, 1, 2]] : [[0, 0, 1, 1]];
  let p = 0;
  for (const [x0, y0, dx, dy] of passes) {
    const pw = Math.ceil((w - x0) / dx), ph = Math.ceil((h - y0) / dy); if (pw <= 0 || ph <= 0) continue;
    const stride = Math.ceil(pw * bitsPP / 8);
    const r = unfilter(data, pw, ph, bpp, stride, p); p = r.next;
    for (let y = 0; y < ph; y++) for (let x = 0; x < pw; x++) put(r.rows, y * stride, x, x0 + x * dx, y0 + y * dy);
  }
  return { width: w, height: h, data: out, srcType: ct, srcDepth: depth };
}

function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, 'latin1'), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
// Codifica RGBA 8 bits como PNG 8 bits RGB (alpha=false) ou RGBA. Filtro por linha escolhido por heurística.
function encodePng({ width: w, height: h, data }, { alpha = true, level = 6 } = {}) {
  const ch = alpha ? 4 : 3, stride = w * ch;
  const raw = Buffer.alloc((stride + 1) * h); const cur = Buffer.alloc(stride), prev = Buffer.alloc(stride), cand = Buffer.alloc(stride);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) { const s = (y * w + x) * 4, d = x * ch; cur[d] = data[s]; cur[d + 1] = data[s + 1]; cur[d + 2] = data[s + 2]; if (alpha) cur[d + 3] = data[s + 3]; }
    let best = 0, bestSum = Infinity;
    for (let f = 0; f < 5; f++) {
      let sum = 0;
      for (let x = 0; x < stride; x++) {
        const a = x >= ch ? cur[x - ch] : 0, b = y ? prev[x] : 0, c = y && x >= ch ? prev[x - ch] : 0;
        const v = (cur[x] - (f === 0 ? 0 : f === 1 ? a : f === 2 ? b : f === 3 ? (a + b) >> 1 : paeth(a, b, c))) & 0xff;
        cand[x] = v; sum += v < 128 ? v : 256 - v;
      }
      if (sum < bestSum) { bestSum = sum; best = f; }
    }
    const o = y * (stride + 1); raw[o] = best;
    for (let x = 0; x < stride; x++) {
      const a = x >= ch ? cur[x - ch] : 0, b = y ? prev[x] : 0, c = y && x >= ch ? prev[x - ch] : 0;
      raw[o + 1 + x] = (cur[x] - (best === 0 ? 0 : best === 1 ? a : best === 2 ? b : best === 3 ? (a + b) >> 1 : paeth(a, b, c))) & 0xff;
    }
    cur.copy(prev);
  }
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = alpha ? 6 : 2; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  return Buffer.concat([SIG, chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw, { level })), chunk('IEND', Buffer.alloc(0))]);
}

function hasAlpha({ data }) { for (let i = 3; i < data.length; i += 4) if (data[i] !== 255) return true; return false; }

// Média por blocos para comparar uma saída ampliada com a entrada (tamanho alvo w×h).
function boxDownscale(img, w, h) {
  const { width: W, height: H, data } = img; const out = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) {
    const y0 = Math.floor(y * H / h), y1 = Math.max(y0 + 1, Math.floor((y + 1) * H / h));
    for (let x = 0; x < w; x++) {
      const x0 = Math.floor(x * W / w), x1 = Math.max(x0 + 1, Math.floor((x + 1) * W / w));
      let r = 0, g = 0, b = 0, a = 0, n = 0;
      for (let yy = y0; yy < y1; yy++) for (let xx = x0; xx < x1; xx++) { const s = (yy * W + xx) * 4; r += data[s]; g += data[s + 1]; b += data[s + 2]; a += data[s + 3]; n++; }
      const o = (y * w + x) * 4; out[o] = r / n; out[o + 1] = g / n; out[o + 2] = b / n; out[o + 3] = a / n;
    }
  }
  return { width: w, height: h, data: out };
}

// Estatísticas de cor sobre pixels visíveis: croma médio (max-min de RGB), desvio padrão de luminância.
function colorStats({ data }) {
  let n = 0, chroma = 0, sl = 0, sl2 = 0;
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] < 16) continue;
    const r = data[i], g = data[i + 1], b = data[i + 2];
    chroma += Math.max(r, g, b) - Math.min(r, g, b);
    const l = 0.299 * r + 0.587 * g + 0.114 * b; sl += l; sl2 += l * l; n++;
  }
  if (!n) return { n: 0, chroma: 0, lumaStd: 0, luma: 0 };
  const m = sl / n; return { n, chroma: chroma / n, luma: m, lumaStd: Math.sqrt(Math.max(0, sl2 / n - m * m)) };
}

// Compara a saída (já reduzida ao tamanho da referência) com a referência.
// Devolve { ok, reason: null|'CINZA'|'DISTORCIDO'|'VAZIO', mad, chromaRatio }
function compareImages(ref, out, { maxMad = 38, minChromaRatio = 0.45 } = {}) {
  if (ref.width !== out.width || ref.height !== out.height) out = boxDownscale(out, ref.width, ref.height);
  const a = ref.data, b = out.data; let sum = 0, n = 0;
  for (let i = 0; i < a.length; i += 4) {
    if (a[i + 3] < 16) continue;
    sum += Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]); n += 3;
  }
  const mad = n ? sum / n : 0;
  const sr = colorStats(ref), so = colorStats(out);
  const chromaRatio = sr.chroma > 0 ? so.chroma / sr.chroma : 1;
  let reason = null;
  if (sr.n && so.lumaStd < 1 && sr.lumaStd > 6 && so.chroma < 2) reason = 'VAZIO';
  else if (sr.chroma >= 10 && chromaRatio < minChromaRatio) reason = 'CINZA';
  else if (mad > maxMad) reason = 'DISTORCIDO';
  return { ok: !reason, reason, mad: Math.round(mad * 10) / 10, chromaRatio: Math.round(chromaRatio * 100) / 100 };
}

// Imagem de teste do autoteste: blocos de cores saturadas + degradês suaves (64×48), opaca.
function testPattern(w = 64, h = 48) {
  const data = new Uint8Array(w * h * 4);
  const cols = [[230, 40, 40], [40, 200, 60], [40, 80, 230], [240, 200, 30], [200, 40, 200], [30, 200, 210]];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const o = (y * w + x) * 4; let r, g, b;
    if (y < h / 2) { const c = cols[Math.floor(x / (w / 6)) % 6]; r = c[0]; g = c[1]; b = c[2]; }
    else { r = Math.round(x / (w - 1) * 255); g = Math.round((y - h / 2) / (h / 2 - 1) * 255); b = 255 - r; }
    data[o] = r; data[o + 1] = g; data[o + 2] = b; data[o + 3] = 255;
  }
  return { width: w, height: h, data };
}

module.exports = { pngHeader, decodePng, encodePng, hasAlpha, boxDownscale, colorStats, compareImages, testPattern, crc32 };
