// NyanGIF — worker de mídia (fora da thread da interface).
// Operações: decodificar WebP animado (libwebp/WASM), codificar GIF (gifenc) ou WebP animado (libwebp/WASM)
// com recorte, escala, legenda, paleta reduzida e remoção de quadros repetidos, e cor dominante.
import { GIFEncoder, quantize, applyPalette } from '../vendor/gifenc.js';
import { initWebp, decodeAnimation, encodeAnimation } from '../vendor/webp/webp.js';

let webpFrames = null; // quadros decodificados (fonte WASM): [{ data, duration }]
let W = 0, H = 0;
let enc = null; // estado da codificação em andamento

const reply = (id, payload, transfer = []) => self.postMessage({ id, ok: true, ...payload }, transfer);
const fail = (id, e) => self.postMessage({ id, ok: false, error: (e && e.message) || String(e) });

import { drawCaption } from '../caption.js';

// ---------------- codificação ----------------
function sameFrame(a, b, tol) {
  if (!a || a.length !== b.length) return false;
  let diff = 0; const n = a.length;
  for (let k = 0; k < n; k++) { const d = a[k] - b[k]; diff += d < 0 ? -d : d; }
  return diff / n <= tol;
}
function encBegin(o) {
  const outW = Math.max(1, Math.round(o.outW)), outH = Math.max(1, Math.round(o.outH));
  const canvas = new OffscreenCanvas(outW, outH);
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';
  enc = {
    o, outW, outH, canvas, ctx, pending: null, written: 0, dropped: 0, frames: [],
    gif: o.format === 'gif' ? GIFEncoder() : null,
    bytes: 0, maxBytes: o.format === 'webp' ? (o.maxMemory || 600 * 1024 * 1024) : Infinity, // a libwebp (WASM) copia cada quadro: pico ≈ 2–3× isso
  };
}
function flushPending() {
  const p = enc.pending; if (!p) return;
  enc.pending = null;
  const delay = Math.max(20, Math.round(p.dur));
  if (enc.gif) {
    const o = enc.o;
    let hasAlpha = false;
    for (let k = 3; k < p.rgba.length; k += 4) if (p.rgba[k] < 128) { hasAlpha = true; break; }
    const colors = Math.max(2, Math.min(256, o.colors || 256));
    const format = hasAlpha ? 'rgba4444' : (o.lossy ? 'rgb444' : 'rgb565');
    const palette = quantize(p.rgba, colors, hasAlpha ? { format, oneBitAlpha: true, clearAlpha: true } : { format });
    const index = applyPalette(p.rgba, palette, format);
    const opts = { palette, delay, repeat: o.loop === false ? -1 : 0 };
    if (hasAlpha) {
      const ti = palette.findIndex((c) => c.length > 3 && c[3] === 0);
      if (ti >= 0) { opts.transparent = true; opts.transparentIndex = ti; }
      opts.dispose = 2;
    } else opts.dispose = 1;
    enc.gif.writeFrame(index, enc.outW, enc.outH, opts);
  } else {
    enc.frames.push({ data: new Uint8Array(p.rgba.buffer, p.rgba.byteOffset, p.rgba.byteLength), duration: delay });
  }
  enc.written++;
}
function encFrame(bitmap, dur) {
  const { o, ctx, outW, outH } = enc;
  ctx.clearRect(0, 0, outW, outH);
  if (o.background) { ctx.fillStyle = o.background; ctx.fillRect(0, 0, outW, outH); }
  const c = o.crop || { x: 0, y: 0, w: bitmap.width, h: bitmap.height };
  if (o.fit === 'contain') { // junção de GIFs de tamanhos diferentes: encaixa sem distorcer
    const s = Math.min(outW / c.w, outH / c.h); const dw = c.w * s, dh = c.h * s;
    ctx.drawImage(bitmap, c.x, c.y, c.w, c.h, (outW - dw) / 2, (outH - dh) / 2, dw, dh);
  } else ctx.drawImage(bitmap, c.x, c.y, c.w, c.h, 0, 0, outW, outH);
  bitmap.close();
  drawCaption(ctx, outW, outH, o.caption);
  const rgba = new Uint8Array(ctx.getImageData(0, 0, outW, outH).data.buffer);
  if (o.dedupe && enc.pending && sameFrame(enc.pending.rgba, rgba, o.dedupeTol == null ? 0.6 : o.dedupeTol)) {
    enc.pending.dur += dur; enc.dropped++; return;
  }
  flushPending();
  if (!enc.gif) { enc.bytes += rgba.length; if (enc.bytes > enc.maxBytes) throw new Error('MEMORIA_WEBP'); }
  enc.pending = { rgba, dur };
}
async function encEnd() {
  flushPending();
  let out;
  if (enc.gif) { enc.gif.finish(); out = enc.gif.bytes(); }
  else {
    if (!enc.frames.length) throw new Error('sem quadros');
    const o = enc.o;
    out = await encodeAnimation(enc.outW, enc.outH, enc.frames, { lossless: !!o.lossless, quality: o.quality == null ? 82 : o.quality });
    if (!out) throw new Error('libwebp não conseguiu codificar');
    out = new Uint8Array(out); // cópia fora da memória do WASM
    enc.frames = [];
  }
  const info = { written: enc.written, dropped: enc.dropped, w: enc.outW, h: enc.outH };
  enc = null;
  return { out, info };
}

// ---------------- cor dominante ----------------
import { dominantFromRGBA } from '../color.js';
async function dominant(bytes, type) {
  const bmp = await createImageBitmap(new Blob([bytes], { type }));
  const S = 32, c = new OffscreenCanvas(S, S), x = c.getContext('2d', { willReadFrequently: true });
  x.drawImage(bmp, 0, 0, S, S); bmp.close();
  return dominantFromRGBA(x.getImageData(0, 0, S, S).data);
}

self.onmessage = async (ev) => {
  const m = ev.data || {}; const id = m.id;
  try {
    switch (m.op) {
      case 'init': await initWebp(new Uint8Array(m.wasm)); reply(id, {}); break;
      case 'webpDecode': {
        const frames = await decodeAnimation(new Uint8Array(m.bytes));
        if (!frames || !frames.length) throw new Error('libwebp não reconheceu o arquivo');
        W = frames[0].width; H = frames[0].height;
        if (W * H * 4 * frames.length > (m.maxBytes || 768 * 1024 * 1024)) { webpFrames = null; throw new Error('WebP grande demais para o decodificador de reserva'); }
        webpFrames = frames.map((f) => ({ data: f.data, duration: f.duration }));
        reply(id, { n: frames.length, w: W, h: H, durs: webpFrames.map((f) => f.duration) });
        break;
      }
      case 'frame': {
        const f = webpFrames && webpFrames[m.i];
        if (!f) throw new Error('quadro inexistente ' + m.i);
        const bmp = await createImageBitmap(new ImageData(new Uint8ClampedArray(f.data.buffer, f.data.byteOffset, W * H * 4).slice(), W, H));
        reply(id, { bitmap: bmp, dur: f.duration }, [bmp]);
        break;
      }
      case 'encodeBegin': encBegin(m.opts); reply(id, {}); break;
      case 'encodeFrame': encFrame(m.bitmap, m.dur); reply(id, { written: enc.written, dropped: enc.dropped }); break;
      case 'encodeEnd': { const { out, info } = await encEnd(); reply(id, { bytes: out.buffer, info }, [out.buffer]); break; }
      case 'encodeAbort': enc = null; reply(id, {}); break;
      case 'dominant': reply(id, await dominant(new Uint8Array(m.bytes), m.type)); break;
      case 'caption': { // pré-visualização da legenda sobre um quadro
        const c = new OffscreenCanvas(m.w, m.h), x = c.getContext('2d');
        if (m.bitmap) { x.drawImage(m.bitmap, 0, 0, m.w, m.h); m.bitmap.close(); }
        drawCaption(x, m.w, m.h, m.caption);
        const bmp = c.transferToImageBitmap(); reply(id, { bitmap: bmp }, [bmp]); break;
      }
      default: throw new Error('operação desconhecida: ' + m.op);
    }
  } catch (e) { fail(id, e); }
};
