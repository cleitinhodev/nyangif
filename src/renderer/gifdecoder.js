// NyanGIF — decodificador de GIF em JavaScript puro (sem WebCodecs/ImageDecoder).
// Lê os blocos do arquivo uma vez, decodifica LZW sob demanda e compõe os quadros respeitando
// transparência e disposal (0/1 = manter, 2 = limpar área, 3 = restaurar anterior).
// Guarda "pontos de restauração" a cada K quadros para permitir busca rápida sem estourar a memória.

export function parseGif(bytes) {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  if (b.length < 13) throw new Error('GIF muito curto');
  const sig = String.fromCharCode(b[0], b[1], b[2], b[3], b[4], b[5]);
  if (sig !== 'GIF87a' && sig !== 'GIF89a') throw new Error('Assinatura GIF inválida');
  const w = b[6] | (b[7] << 8), h = b[8] | (b[9] << 8);
  if (!w || !h) throw new Error('GIF sem dimensões');
  const packed = b[10];
  let pos = 13, gct = null;
  if (packed & 0x80) {
    const n = 1 << ((packed & 7) + 1);
    gct = b.subarray(pos, Math.min(b.length, pos + 3 * n)); pos += 3 * n;
  }
  const frames = [];
  let gce = null;
  const skipSub = () => { while (pos < b.length) { const sz = b[pos++]; if (!sz) break; pos += sz; } };
  while (pos < b.length) {
    const block = b[pos++];
    if (block === 0x3B) break;
    if (block === 0x21) {
      if (pos >= b.length) break;
      const label = b[pos++];
      if (label === 0xF9 && pos + 5 <= b.length && b[pos] >= 4) {
        const p = b[pos + 1];
        gce = { disposal: (p >> 2) & 7, transparent: (p & 1) ? b[pos + 4] : -1, delay: b[pos + 2] | (b[pos + 3] << 8) };
      }
      skipSub();
    } else if (block === 0x2C) {
      if (pos + 9 > b.length) break;
      const x = b[pos] | (b[pos + 1] << 8), y = b[pos + 2] | (b[pos + 3] << 8);
      const fw = b[pos + 4] | (b[pos + 5] << 8), fh = b[pos + 6] | (b[pos + 7] << 8);
      const ip = b[pos + 8]; pos += 9;
      let palette = gct;
      if (ip & 0x80) { const n = 1 << ((ip & 7) + 1); palette = b.subarray(pos, Math.min(b.length, pos + 3 * n)); pos += 3 * n; }
      if (pos >= b.length) break;
      const minCode = b[pos++];
      const dataStart = pos;
      skipSub();
      const delay = gce ? gce.delay : 0;
      frames.push({
        x, y, w: fw, h: fh, interlace: !!(ip & 0x40), palette, minCode, dataStart, dataEnd: Math.min(pos, b.length),
        disposal: gce ? gce.disposal : 0, transparent: gce ? gce.transparent : -1,
        dur: delay <= 1 ? 100 : delay * 10,
      });
      gce = null;
    } else break; // bloco desconhecido: para (arquivo truncado/corrompido), mantendo os quadros já lidos
  }
  if (!frames.length) throw new Error('GIF sem quadros');
  return { bytes: b, w, h, frames };
}

const PREFIX = new Uint16Array(4096), SUFFIX = new Uint8Array(4096), STACK = new Uint8Array(4097);

// Decodifica o LZW de um quadro. Retorna os índices e quantos pixels foram efetivamente lidos.
export function decodeIndices(gif, f) {
  const b = gif.bytes;
  let total = 0;
  for (let p = f.dataStart; p < f.dataEnd;) { const sz = b[p++]; if (!sz) break; total += sz; p += sz; }
  const data = new Uint8Array(total);
  for (let p = f.dataStart, o = 0; p < f.dataEnd;) { const sz = b[p++]; if (!sz) break; data.set(b.subarray(p, Math.min(p + sz, b.length)), o); o += sz; p += sz; }
  const npix = f.w * f.h, out = new Uint8Array(npix);
  const min = Math.max(2, Math.min(11, f.minCode)), clear = 1 << min, eoi = clear + 1;
  let size = min + 1, mask = (1 << size) - 1, avail = clear + 2, old = -1, first = 0, top = 0, datum = 0, bits = 0, bi = 0, pi = 0;
  for (let c = 0; c < clear; c++) { PREFIX[c] = 0; SUFFIX[c] = c; }
  while (pi < npix) {
    if (top === 0) {
      if (bits < size) { if (bi >= data.length) break; datum |= data[bi++] << bits; bits += 8; continue; }
      let code = datum & mask; datum >>>= size; bits -= size;
      if (code > avail || code === eoi) break;
      if (code === clear) { size = min + 1; mask = (1 << size) - 1; avail = clear + 2; old = -1; continue; }
      if (old === -1) { STACK[top++] = SUFFIX[code]; old = code; first = code; continue; }
      const inCode = code;
      if (code === avail) { STACK[top++] = first; code = old; }
      while (code > clear) { STACK[top++] = SUFFIX[code]; code = PREFIX[code]; }
      first = SUFFIX[code]; STACK[top++] = first;
      if (avail < 4096) {
        PREFIX[avail] = old; SUFFIX[avail] = first; avail++;
        if ((avail & mask) === 0 && avail < 4096) { size++; mask += avail; }
      }
      old = inCode;
    }
    out[pi++] = STACK[--top];
  }
  return { indices: out, count: pi };
}

function rowOrder(h, interlace) {
  const rows = new Int32Array(h);
  if (!interlace) { for (let i = 0; i < h; i++) rows[i] = i; return rows; }
  let k = 0;
  for (const [start, step] of [[0, 8], [4, 8], [2, 4], [1, 2]]) for (let r = start; r < h; r += step) rows[k++] = r;
  return rows;
}

export class GifComposer {
  constructor(gif, { snapshotBudget = 48 * 1024 * 1024 } = {}) {
    this.gif = gif; this.w = gif.w; this.h = gif.h; this.n = gif.frames.length;
    this.buf = new Uint8ClampedArray(this.w * this.h * 4);
    this.cur = -1; this.saved = null; // saved = área antes do quadro atual (para disposal 3)
    const per = this.w * this.h * 4;
    const slots = Math.max(1, Math.floor(snapshotBudget / per));
    this.K = Math.max(1, Math.ceil(this.n / slots));
    this.snaps = new Map();
  }
  rectOf(f) {
    const x0 = Math.min(this.w, f.x), y0 = Math.min(this.h, f.y);
    return { x0, y0, x1: Math.min(this.w, f.x + f.w), y1: Math.min(this.h, f.y + f.h) };
  }
  copyRect(r) {
    const rw = r.x1 - r.x0, out = new Uint8ClampedArray(Math.max(0, rw * (r.y1 - r.y0) * 4));
    for (let y = r.y0, o = 0; y < r.y1; y++, o += rw * 4) out.set(this.buf.subarray((y * this.w + r.x0) * 4, (y * this.w + r.x1) * 4), o);
    return out;
  }
  putRect(r, data) {
    const rw = r.x1 - r.x0;
    for (let y = r.y0, o = 0; y < r.y1; y++, o += rw * 4) this.buf.set(data.subarray(o, o + rw * 4), (y * this.w + r.x0) * 4);
  }
  // aplica o disposal do quadro atual e desenha o próximo
  advance() {
    const frames = this.gif.frames;
    if (this.cur >= 0) {
      const pf = frames[this.cur], r = this.rectOf(pf);
      if (pf.disposal === 2) { for (let y = r.y0; y < r.y1; y++) this.buf.fill(0, (y * this.w + r.x0) * 4, (y * this.w + r.x1) * 4); }
      else if (pf.disposal === 3 && this.saved) this.putRect(r, this.saved);
    }
    const i = this.cur + 1, f = frames[i];
    const r = this.rectOf(f);
    this.saved = f.disposal === 3 ? this.copyRect(r) : null;
    this.draw(f);
    this.cur = i;
    if (i % this.K === 0 && !this.snaps.has(i)) this.snaps.set(i, { buf: this.buf.slice(), saved: this.saved && this.saved.slice() });
  }
  draw(f) {
    const { indices, count } = decodeIndices(this.gif, f);
    const pal = f.palette, palN = pal ? Math.floor(pal.length / 3) : 0, t = f.transparent;
    const rows = rowOrder(f.h, f.interlace), W = this.w, buf = this.buf;
    for (let k = 0; k < f.h; k++) {
      const y = f.y + rows[k]; if (y >= this.h) continue;
      const base = k * f.w;
      if (base >= count) break;
      for (let x = 0; x < f.w; x++) {
        const px = base + x; if (px >= count) break;
        const xx = f.x + x; if (xx >= W) break;
        const idx = indices[px];
        if (idx === t || idx >= palN) continue;
        const o = (y * W + xx) * 4, c = idx * 3;
        buf[o] = pal[c]; buf[o + 1] = pal[c + 1]; buf[o + 2] = pal[c + 2]; buf[o + 3] = 255;
      }
    }
  }
  // posiciona o compositor no quadro i e devolve o buffer RGBA (não modificar)
  seek(i) {
    if (i < 0 || i >= this.n) throw new Error('quadro fora do intervalo');
    if (i === this.cur) return this.buf;
    let start = -1;
    for (let k = Math.floor(i / this.K) * this.K; k >= 0; k -= this.K) if (this.snaps.has(k)) { start = k; break; }
    const useCur = this.cur >= 0 && this.cur < i && this.cur >= start;
    if (!useCur) {
      if (start >= 0) { const s = this.snaps.get(start); this.buf.set(s.buf); this.saved = s.saved && s.saved.slice(); this.cur = start; }
      else { this.buf.fill(0); this.saved = null; this.cur = -1; }
    }
    while (this.cur < i) this.advance();
    return this.buf;
  }
  close() { this.snaps.clear(); this.buf = new Uint8ClampedArray(0); this.cur = -1; }
}
