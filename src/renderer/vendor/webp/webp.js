// Adaptador do wasm-webp (MIT, libwebp compilada para WebAssembly — https://github.com/nieyuyao/webp-wasm).
// Diferente do index.js original, instancia o módulo UMA vez e recebe o binário .wasm pronto
// (o renderer lê o arquivo pelo processo principal; fetch em file:// não é permitido).
import Module from './webp-wasm.js';

let modPromise = null;
export function initWebp(wasmBinary) {
  if (!modPromise) modPromise = Module({ wasmBinary, print: () => {}, printErr: () => {} });
  return modPromise;
}
async function mod() { if (!modPromise) throw new Error('wasm-webp não inicializado'); return modPromise; }

// -> [{ data: Uint8Array RGBA (quadro já composto), width, height, duration }]
export async function decodeAnimation(bytes) {
  const m = await mod();
  return m.decodeAnimation(bytes, true);
}
export async function decodeRGBA(bytes) { const m = await mod(); return m.decodeRGBA(bytes); }
// frames: [{ data: Uint8Array RGBA, duration }]; opts: { lossless, quality }
// Os dados de cada quadro são soltos do lado JS assim que copiados para a memória do WASM (pico menor).
export async function encodeAnimation(width, height, frames, { lossless = 0, quality = 80 } = {}) {
  const m = await mod();
  const vec = new m.VectorWebPAnimationFrame();
  const durs = [];
  try {
    const config = { lossless: lossless ? 1 : 0, quality: Math.min(100, Math.max(0, quality)) };
    for (const f of frames) { const d = Math.max(1, Math.round(f.duration)); durs.push(d); vec.push_back({ duration: d, data: f.data, config, has_config: true }); f.data = null; }
    const out = m.encodeAnimation(width, height, true, vec);
    return out ? fixLastDuration(new Uint8Array(out), durs) : out;
  } finally { try { vec.delete(); } catch {} }
}

// O encodeAnimation do wasm-webp não chama WebPAnimEncoderAdd(NULL, fim), então a libwebp "chuta" a duração do
// último quadro. Corrige o campo de 24 bits do último ANMF: duração total − soma dos anteriores (vale também quando
// a libwebp juntou quadros idênticos e somou as durações).
export function fixLastDuration(bytes, durs) {
  const total = durs.reduce((a, x) => a + x, 0);
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.length < 20 || dv.getUint32(0, false) !== 0x52494646 || dv.getUint32(8, false) !== 0x57454250) return bytes; // RIFF....WEBP
  const anmf = []; let p = 12;
  while (p + 8 <= bytes.length) {
    const tag = dv.getUint32(p, false), size = dv.getUint32(p + 4, true);
    if (tag === 0x414e4d46 && p + 24 <= bytes.length) anmf.push(p + 8 + 12); // ANMF: X,Y,W-1,H-1 (3 bytes cada) e duração
    p += 8 + size + (size & 1);
  }
  if (anmf.length < 1) return bytes;
  const rd = (o) => bytes[o] | (bytes[o + 1] << 8) | (bytes[o + 2] << 16);
  let before = 0; for (let k = 0; k < anmf.length - 1; k++) before += rd(anmf[k]);
  const last = total - before;
  if (last >= 1 && last <= 0xffffff) { const o = anmf[anmf.length - 1]; bytes[o] = last & 255; bytes[o + 1] = (last >> 8) & 255; bytes[o + 2] = (last >> 16) & 255; }
  return bytes;
}
