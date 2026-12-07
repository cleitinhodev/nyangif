// NyanGIF — cliente do worker de mídia (codificação GIF/WebP, WebP via WASM, cor dominante).
import { withTimeout } from './timeout.js';

let wasmBytes = null;
export async function webpWasmBinary(api) {
  if (!wasmBytes) {
    const r = await api.readAppAsset('webp-wasm');
    if (!r || !r.ok) throw new Error('não foi possível carregar o libwebp (WASM): ' + (r && r.error));
    wasmBytes = r.data instanceof Uint8Array ? r.data : new Uint8Array(r.data);
  }
  return wasmBytes;
}

export class MediaWorker {
  constructor() {
    this.worker = new Worker(new URL('./workers/media-worker.js', import.meta.url), { type: 'module' });
    this.seq = 0; this.waiting = new Map(); this.dead = false;
    this.worker.onmessage = (ev) => {
      const m = ev.data || {}; const w = this.waiting.get(m.id); if (!w) return;
      this.waiting.delete(m.id);
      if (m.ok) w.resolve(m); else w.reject(new Error(m.error || 'erro no worker'));
    };
    this.worker.onerror = (ev) => {
      const err = new Error('worker de mídia falhou: ' + (ev.message || 'erro'));
      for (const w of this.waiting.values()) w.reject(err);
      this.waiting.clear();
      ev.preventDefault && ev.preventDefault();
    };
  }
  call(op, payload = {}, transfer = [], ms = 0, label = op) {
    if (this.dead) return Promise.reject(new Error('worker encerrado'));
    const id = ++this.seq;
    const p = new Promise((resolve, reject) => { this.waiting.set(id, { resolve, reject }); });
    this.worker.postMessage({ id, op, ...payload }, transfer);
    return ms ? withTimeout(p, ms, 'worker: ' + label) : p;
  }
  async initWebp(api) { await this.call('init', { wasm: (await webpWasmBinary(api)).slice().buffer }, [], 10000, 'inicializar libwebp'); }
  terminate() {
    if (this.dead) return; this.dead = true;
    try { this.worker.terminate(); } catch {}
    for (const w of this.waiting.values()) w.reject(new Error('worker encerrado'));
    this.waiting.clear();
  }
}

/**
 * Codifica uma sequência de quadros como GIF ou WebP animado num worker.
 * opts: { api, format: 'gif'|'webp', outW, outH, crop, caption, colors, lossy, dedupe, quality, lossless, fit, background,
 *         count, getFrame(i) -> {bitmap (será transferido), dur}, onProgress(done,total), isCancelled() }
 */
export async function encodeAnimation(opts) {
  const w = new MediaWorker();
  try {
    if (opts.format === 'webp') await w.initWebp(opts.api);
    const { getFrame, count, onProgress, isCancelled, frames } = opts;
    const o = { ...opts }; delete o.api; delete o.getFrame; delete o.onProgress; delete o.isCancelled; delete o.frames;
    await w.call('encodeBegin', { opts: o });
    const push = async (f, i) => {
      await w.call('encodeFrame', { bitmap: f.bitmap, dur: f.dur }, [f.bitmap], 60000, 'quadro ' + i);
      if (onProgress) onProgress(i + 1, count);
    };
    if (frames) { // iterador assíncrono (quando o total só é conhecido durante a leitura)
      let i = 0;
      for await (const f of frames) {
        if (isCancelled && isCancelled()) { try { f.bitmap.close(); } catch {} throw new Error('CANCELADO'); }
        await push(f, i++);
      }
    } else {
      for (let i = 0; i < count; i++) {
        if (isCancelled && isCancelled()) throw new Error('CANCELADO');
        await push(await getFrame(i), i);
      }
    }
    const r = await w.call('encodeEnd', {}, [], 300000, 'finalizar');
    return { bytes: new Uint8Array(r.bytes), info: r.info };
  } finally { w.terminate(); }
}

// Cor dominante do primeiro quadro (um worker compartilhado, preguiçoso; encerra após ficar ocioso).
let colorWorker = null, colorIdle = 0;
export async function dominantColor(bytes, type) {
  if (!colorWorker || colorWorker.dead) colorWorker = new MediaWorker();
  clearTimeout(colorIdle);
  try {
    const r = await colorWorker.call('dominant', { bytes: bytes.buffer.byteLength === bytes.byteLength ? bytes.buffer : bytes.slice().buffer, type }, [], 15000, 'cor dominante');
    return { bucket: r.bucket, hex: r.hex };
  } finally {
    colorIdle = setTimeout(() => { if (colorWorker) { colorWorker.terminate(); colorWorker = null; } }, 8000);
  }
}

export async function captionPreview(bitmap, w, h, caption) {
  const mw = new MediaWorker();
  try { const r = await mw.call('caption', { bitmap, w, h, caption }, bitmap ? [bitmap] : [], 10000); return r.bitmap; }
  finally { mw.terminate(); }
}
