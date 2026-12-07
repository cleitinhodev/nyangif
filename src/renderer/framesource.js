// NyanGIF — fontes de quadros para o visualizador e a comparação.
// Lê o arquivo pelo processo principal (IPC), sem fetch no protocolo customizado.
// GIF: decodificador em JavaScript (padrão) com ImageDecoder como reserva.
// WebP: ImageDecoder com tempo limite; reserva: libwebp em WebAssembly (num worker); por último, imagem estática.
// APNG: ImageDecoder; se falhar, imagem estática (1 quadro).
import { parseGif, GifComposer } from './gifdecoder.js';
import { mimeOf } from './util.js';
import { MediaWorker } from './media.js';

import { TimeoutError, withTimeout } from './timeout.js';
export { TimeoutError, withTimeout };

export const LIMITS = { read: 30000, bitmap: 8000, tracks: 6000, completed: 1500, decode: 6000, wasmInit: 10000, wasmDecode: 30000 };

const hasImageDecoder = () => typeof globalThis.ImageDecoder === 'function';
// Permite forçar o caminho nos testes/diagnóstico: window.__nyanDecoder = 'auto' | 'js' | 'native' | 'wasm'
const preferred = () => (globalThis.__nyanDecoder || 'auto');

export async function readBytes(api, path) {
  const r = await withTimeout(api.readFile(path), LIMITS.read, 'leitura do arquivo');
  if (!r || !r.ok) throw new Error('Falha ao ler o arquivo: ' + (r && r.error ? r.error : 'desconhecido'));
  const d = r.data;
  return d instanceof Uint8Array ? d : new Uint8Array(d);
}

class JsGifSource {
  constructor(bytes) {
    const gif = parseGif(bytes);
    this.kind = 'js'; this.comp = new GifComposer(gif);
    this.n = gif.frames.length; this.w = gif.w; this.h = gif.h; this.durs = gif.frames.map((f) => f.dur);
  }
  async getFrame(i) {
    const rgba = this.comp.seek(i).slice();
    const bitmap = await withTimeout(createImageBitmap(new ImageData(rgba, this.w, this.h)), LIMITS.bitmap, 'createImageBitmap');
    return { bitmap, dur: this.durs[i] };
  }
  close() { this.comp.close(); }
}

class NativeSource {
  static async create(bytes, type) {
    if (!hasImageDecoder()) throw new Error('ImageDecoder indisponível');
    const s = new NativeSource();
    s.kind = 'native';
    s.dec = new ImageDecoder({ data: bytes, type });
    try {
      await withTimeout(s.dec.tracks.ready, LIMITS.tracks, 'ImageDecoder.tracks.ready');
      // não bloqueia em "completed": espera só um pouco para a contagem de quadros ficar estável
      await withTimeout(s.dec.completed, LIMITS.completed, 'ImageDecoder.completed').catch(() => {});
      const track = s.dec.tracks.selectedTrack;
      s.n = Math.max(1, track ? track.frameCount : 1);
      const first = await s.getFrame(0);
      s.w = first.bitmap.width; s.h = first.bitmap.height; s.first = first;
      return s;
    } catch (e) { s.close(); throw e; }
  }
  async getFrame(i) {
    if (i === 0 && this.first) { const f = this.first; this.first = null; return f; }
    const { image } = await withTimeout(this.dec.decode({ frameIndex: i }), LIMITS.decode, `ImageDecoder.decode(${i})`);
    try {
      const bitmap = await withTimeout(createImageBitmap(image), LIMITS.bitmap, 'createImageBitmap(VideoFrame)');
      let dur = (image.duration || 0) / 1000; if (dur <= 10) dur = 100;
      return { bitmap, dur };
    } finally { image.close(); }
  }
  close() { if (this.first) { try { this.first.bitmap.close(); } catch {} this.first = null; } try { this.dec && this.dec.close(); } catch {} }
}

// WebP animado decodificado pela libwebp (WASM) num worker próprio; encerrar o worker libera toda a memória.
class WasmWebpSource {
  static async create(api, bytes) {
    const s = new WasmWebpSource(); s.kind = 'wasm';
    s.w = null; s.worker = new MediaWorker();
    try {
      await withTimeout(s.worker.initWebp(api), LIMITS.wasmInit, 'libwebp (WASM): inicialização');
      const r = await s.worker.call('webpDecode', { bytes: bytes.slice().buffer }, [], LIMITS.wasmDecode, 'libwebp (WASM): decodificação');
      s.n = r.n; s.w = r.w; s.h = r.h; s.durs = r.durs.map((d) => (d <= 10 ? 100 : d));
      return s;
    } catch (e) { s.close(); throw e; }
  }
  async getFrame(i) {
    const r = await this.worker.call('frame', { i }, [], LIMITS.decode, `libwebp (WASM): quadro ${i}`);
    return { bitmap: r.bitmap, dur: this.durs[i] };
  }
  close() { this.worker.terminate(); }
}

class StaticSource {
  static async create(bytes, type) {
    const s = new StaticSource(); s.kind = 'static';
    s.bitmap = await withTimeout(createImageBitmap(new Blob([bytes], { type })), LIMITS.bitmap, 'createImageBitmap(Blob)');
    s.n = 1; s.w = s.bitmap.width; s.h = s.bitmap.height; return s;
  }
  async getFrame() { return { bitmap: await createImageBitmap(this.bitmap), dur: 100 }; }
  close() { try { this.bitmap.close(); } catch {} }
}

// Abre a melhor fonte disponível; `onFallback(err, from, to)` é chamado quando um caminho falha.
export async function openFrameSource(api, path, { onFallback } = {}) {
  const bytes = await readBytes(api, path);
  const type = mimeOf(path);
  const pref = preferred();
  const attempts = [];
  if (type === 'image/gif') {
    if (pref === 'native') attempts.push('native', 'js'); else attempts.push('js', 'native');
  } else if (type === 'image/webp') {
    if (pref === 'wasm') attempts.push('wasm', 'native', 'static'); else attempts.push('native', 'wasm', 'static');
  } else attempts.push('native', 'static');
  let lastErr = null; const failures = [];
  for (let k = 0; k < attempts.length; k++) {
    const kind = attempts[k];
    try {
      if (kind === 'js') return new JsGifSource(bytes);
      if (kind === 'native') return await NativeSource.create(bytes, type);
      if (kind === 'wasm') return await WasmWebpSource.create(api, bytes);
      if (kind === 'static') return await StaticSource.create(bytes, type);
    } catch (e) {
      lastErr = e; failures.push(`${kind}: ${e && e.name ? e.name + ': ' : ''}${e && e.message ? e.message : e}`);
      if (k + 1 < attempts.length && onFallback) onFallback(e, kind, attempts[k + 1]);
    }
  }
  const err = new Error('Nenhum decodificador conseguiu abrir o arquivo (' + failures.join(' | ') + ')');
  if (lastErr && lastErr.stack) err.stack = err.message + '\n' + String(lastErr.stack).split('\n').slice(1).join('\n');
  throw err;
}

// Diagnóstico (uma vez por sessão): mede o ImageDecoder nativo com os mesmos bytes e grava no log.
let probed = false;
export async function probeNative(api, path, log) {
  if (probed) return;
  let bytes;
  try { bytes = await readBytes(api, path); } catch { return; } // pasta trocada etc.: tenta numa próxima abertura
  if (probed) return; probed = true;
  const t0 = performance.now();
  try {
    const s = await NativeSource.create(bytes, mimeOf(path));
    const ms = Math.round(performance.now() - t0);
    log('info', `diagnóstico: ImageDecoder nativo OK (${s.n} quadros, ${s.w}×${s.h}) em ${ms} ms`);
    s.close();
  } catch (e) {
    log('warn', `diagnóstico: ImageDecoder nativo falhou após ${Math.round(performance.now() - t0)} ms — ${e && e.message}`, e && e.stack);
  }
}
