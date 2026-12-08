// NyanGIF — métodos de melhoria SEM IA (rodam no worker, em qualquer PC). Funções puras sobre
// { width, height, data: Uint8ClampedArray RGBA } (sem dependências: testadas também no Node).
// Ampliação: Lanczos-3 e bicúbica (Catmull-Rom), em alfa pré-multiplicado (sem halos escuros na transparência).
// Pixel art: Scale2x/Scale3x (família EPX, AdvMAME) — 4× = 2× duas vezes.
// Nitidez: máscara de nitidez (unsharp mask). Ruído: filtro bilateral 5×5 (preserva bordas).
// Pontilhado/faixas do GIF: troca o pixel pela versão suavizada só onde a diferença é pequena (mantém as bordas).

const clamp8 = (v) => (v < 0 ? 0 : v > 255 ? 255 : v + 0.5) | 0;
export const MAX_PIXELS = 4096 * 4096;

function kernelFn(kind) {
  if (kind === 'bicubic') {
    const a = -0.5;
    return { support: 2, f: (x) => { x = Math.abs(x); if (x < 1) return (a + 2) * x ** 3 - (a + 3) * x * x + 1; if (x < 2) return a * x ** 3 - 5 * a * x * x + 8 * a * x - 4 * a; return 0; } };
  }
  const sinc = (x) => (x === 0 ? 1 : Math.sin(Math.PI * x) / (Math.PI * x));
  return { support: 3, f: (x) => (Math.abs(x) < 3 ? sinc(x) * sinc(x / 3) : 0) };
}
function weights(src, dst, kind) {
  const { support, f } = kernelFn(kind); const scale = dst / src; const fs = Math.max(1, 1 / scale); const sup = support * fs;
  const out = [];
  for (let i = 0; i < dst; i++) {
    const c = (i + 0.5) / scale - 0.5; const lo = Math.max(0, Math.floor(c - sup)), hi = Math.min(src - 1, Math.ceil(c + sup));
    const idx = [], w = []; let s = 0;
    for (let j = lo; j <= hi; j++) { const v = f((j - c) / fs); if (v !== 0) { idx.push(j); w.push(v); s += v; } }
    if (!idx.length) { idx.push(Math.min(src - 1, Math.max(0, Math.round(c)))); w.push(1); s = 1; }
    out.push({ idx, w: w.map((v) => v / s) });
  }
  return out;
}
export function resample(img, W, H, kind = 'lanczos') {
  const { width: w, height: h, data } = img;
  if (W * H > MAX_PIXELS) throw new Error('GRANDE_DEMAIS');
  const pm = new Float32Array(w * h * 4);
  for (let i = 0; i < w * h; i++) { const a = data[i * 4 + 3] / 255; pm[i * 4] = data[i * 4] * a; pm[i * 4 + 1] = data[i * 4 + 1] * a; pm[i * 4 + 2] = data[i * 4 + 2] * a; pm[i * 4 + 3] = data[i * 4 + 3]; }
  const wx = weights(w, W, kind), wy = weights(h, H, kind);
  const tmp = new Float32Array(W * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < W; x++) {
    const { idx, w: ww } = wx[x]; let r = 0, g = 0, b = 0, a = 0;
    for (let k = 0; k < idx.length; k++) { const s = (y * w + idx[k]) * 4, q = ww[k]; r += pm[s] * q; g += pm[s + 1] * q; b += pm[s + 2] * q; a += pm[s + 3] * q; }
    const o = (y * W + x) * 4; tmp[o] = r; tmp[o + 1] = g; tmp[o + 2] = b; tmp[o + 3] = a;
  }
  const out = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y++) {
    const { idx, w: ww } = wy[y];
    for (let x = 0; x < W; x++) {
      let r = 0, g = 0, b = 0, a = 0;
      for (let k = 0; k < idx.length; k++) { const s = (idx[k] * W + x) * 4, q = ww[k]; r += tmp[s] * q; g += tmp[s + 1] * q; b += tmp[s + 2] * q; a += tmp[s + 3] * q; }
      const o = (y * W + x) * 4; const A = a < 0 ? 0 : a > 255 ? 255 : a;
      if (A < 0.5) { out[o] = out[o + 1] = out[o + 2] = out[o + 3] = 0; continue; }
      out[o] = clamp8(r * 255 / A); out[o + 1] = clamp8(g * 255 / A); out[o + 2] = clamp8(b * 255 / A); out[o + 3] = clamp8(A);
    }
  }
  return { width: W, height: H, data: out };
}

// ---------- pixel art ----------
export function scale2x(img) {
  const { width: w, height: h } = img; const src = new Uint32Array(img.data.buffer.slice(img.data.byteOffset, img.data.byteOffset + w * h * 4));
  const W = w * 2; const dst = new Uint32Array(W * h * 2);
  const at = (x, y) => src[Math.min(h - 1, Math.max(0, y)) * w + Math.min(w - 1, Math.max(0, x))];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const P = at(x, y), A = at(x, y - 1), B = at(x + 1, y), C = at(x - 1, y), D = at(x, y + 1);
    let e0 = P, e1 = P, e2 = P, e3 = P;
    if (A !== D && C !== B) { e0 = C === A ? A : P; e1 = A === B ? B : P; e2 = C === D ? C : P; e3 = D === B ? D : P; }
    const o = y * 2 * W + x * 2; dst[o] = e0; dst[o + 1] = e1; dst[o + W] = e2; dst[o + W + 1] = e3;
  }
  return { width: W, height: h * 2, data: new Uint8ClampedArray(dst.buffer) };
}
export function scale3x(img) {
  const { width: w, height: h } = img; const src = new Uint32Array(img.data.buffer.slice(img.data.byteOffset, img.data.byteOffset + w * h * 4));
  const W = w * 3; const dst = new Uint32Array(W * h * 3);
  const at = (x, y) => src[Math.min(h - 1, Math.max(0, y)) * w + Math.min(w - 1, Math.max(0, x))];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const A = at(x - 1, y - 1), B = at(x, y - 1), C = at(x + 1, y - 1), D = at(x - 1, y), E = at(x, y), F = at(x + 1, y), G = at(x - 1, y + 1), H = at(x, y + 1), I = at(x + 1, y + 1);
    let e = [E, E, E, E, E, E, E, E, E];
    if (B !== H && D !== F) {
      e = [
        D === B ? D : E,
        (D === B && E !== C) || (B === F && E !== A) ? B : E,
        B === F ? F : E,
        (D === B && E !== G) || (D === H && E !== A) ? D : E,
        E,
        (B === F && E !== I) || (H === F && E !== C) ? F : E,
        D === H ? D : E,
        (D === H && E !== I) || (H === F && E !== G) ? H : E,
        H === F ? F : E,
      ];
    }
    const o = y * 3 * W + x * 3;
    for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) dst[o + r * W + c] = e[r * 3 + c];
  }
  return { width: W, height: h * 3, data: new Uint8ClampedArray(dst.buffer) };
}
export function pixelScale(img, factor) {
  if (img.width * img.height * factor * factor > MAX_PIXELS) throw new Error('GRANDE_DEMAIS');
  if (factor === 3) return scale3x(img);
  if (factor === 4) return scale2x(scale2x(img));
  return scale2x(img);
}

// ---------- desfoque gaussiano (canais pré-multiplicados) ----------
function gaussKernel(sigma) { const r = Math.max(1, Math.ceil(sigma * 3)); const k = new Float32Array(r * 2 + 1); let s = 0; for (let i = -r; i <= r; i++) { k[i + r] = Math.exp(-(i * i) / (2 * sigma * sigma)); s += k[i + r]; } for (let i = 0; i < k.length; i++) k[i] /= s; return { k, r }; }
export function blurFloat(img, sigma) {
  const { width: w, height: h, data } = img; const { k, r } = gaussKernel(sigma);
  const tmp = new Float32Array(w * h * 4), out = new Float32Array(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let a0 = 0, a1 = 0, a2 = 0, a3 = 0;
    for (let i = -r; i <= r; i++) { const xx = x + i < 0 ? 0 : x + i >= w ? w - 1 : x + i; const s = (y * w + xx) * 4, q = k[i + r]; a0 += data[s] * q; a1 += data[s + 1] * q; a2 += data[s + 2] * q; a3 += data[s + 3] * q; }
    const o = (y * w + x) * 4; tmp[o] = a0; tmp[o + 1] = a1; tmp[o + 2] = a2; tmp[o + 3] = a3;
  }
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let a0 = 0, a1 = 0, a2 = 0, a3 = 0;
    for (let i = -r; i <= r; i++) { const yy = y + i < 0 ? 0 : y + i >= h ? h - 1 : y + i; const s = (yy * w + x) * 4, q = k[i + r]; a0 += tmp[s] * q; a1 += tmp[s + 1] * q; a2 += tmp[s + 2] * q; a3 += tmp[s + 3] * q; }
    const o = (y * w + x) * 4; out[o] = a0; out[o + 1] = a1; out[o + 2] = a2; out[o + 3] = a3;
  }
  return out;
}
const SHARPEN = { light: { sigma: 0.8, amount: 0.6, thr: 3 }, medium: { sigma: 1.0, amount: 1.0, thr: 2 }, strong: { sigma: 1.4, amount: 1.6, thr: 2 } };
export function unsharp(img, level = 'medium') {
  const p = SHARPEN[level] || SHARPEN.medium; const b = blurFloat(img, p.sigma); const d = img.data; const out = new Uint8ClampedArray(d.length);
  for (let i = 0; i < d.length; i += 4) {
    for (let c = 0; c < 3; c++) { const diff = d[i + c] - b[i + c]; out[i + c] = Math.abs(diff) < p.thr ? d[i + c] : clamp8(d[i + c] + p.amount * diff); }
    out[i + 3] = d[i + 3];
  }
  return { width: img.width, height: img.height, data: out };
}
const DENOISE = { light: { sr: 14, ss: 1.2 }, medium: { sr: 24, ss: 1.6 }, strong: { sr: 36, ss: 2.2 } };
export function denoise(img, level = 'medium') {
  const p = DENOISE[level] || DENOISE.medium; const { width: w, height: h, data: d } = img; const out = new Uint8ClampedArray(d.length); const R = 2;
  const sw = []; for (let dy = -R; dy <= R; dy++) for (let dx = -R; dx <= R; dx++) sw.push([dx, dy, Math.exp(-(dx * dx + dy * dy) / (2 * p.ss * p.ss))]);
  const rw = new Float32Array(766); for (let i = 0; i < 766; i++) rw[i] = Math.exp(-(i * i) / (2 * (p.sr * 1.7) ** 2));
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const o = (y * w + x) * 4; let r = 0, g = 0, b = 0, ws = 0;
    for (const [dx, dy, s] of sw) {
      const xx = x + dx, yy = y + dy; if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue;
      const q = (yy * w + xx) * 4; if (d[q + 3] < 8 && d[o + 3] >= 8) continue;
      const diff = Math.abs(d[q] - d[o]) + Math.abs(d[q + 1] - d[o + 1]) + Math.abs(d[q + 2] - d[o + 2]);
      const wt = s * rw[diff]; r += d[q] * wt; g += d[q + 1] * wt; b += d[q + 2] * wt; ws += wt;
    }
    out[o] = clamp8(r / ws); out[o + 1] = clamp8(g / ws); out[o + 2] = clamp8(b / ws); out[o + 3] = d[o + 3];
  }
  return { width: w, height: h, data: out };
}
const DEBAND = { light: { sigma: 1.0, thr: 20 }, strong: { sigma: 1.6, thr: 34 } };
export function deband(img, level = 'light') {
  const p = DEBAND[level] || DEBAND.light; const b = blurFloat(img, p.sigma); const d = img.data; const out = new Uint8ClampedArray(d.length);
  for (let i = 0; i < d.length; i += 4) {
    const m = Math.max(Math.abs(d[i] - b[i]), Math.abs(d[i + 1] - b[i + 1]), Math.abs(d[i + 2] - b[i + 2]));
    const solid = d[i + 3] > 250 && b[i + 3] > 250; // não mistura com a área transparente
    if (solid && m < p.thr) { out[i] = clamp8(b[i]); out[i + 1] = clamp8(b[i + 1]); out[i + 2] = clamp8(b[i + 2]); }
    else { out[i] = d[i]; out[i + 1] = d[i + 1]; out[i + 2] = d[i + 2]; }
    out[i + 3] = d[i + 3];
  }
  return { width: img.width, height: img.height, data: out };
}
export function blend(a, b, t) {
  const out = new Uint8ClampedArray(a.data.length);
  for (let i = 0; i < out.length; i++) out[i] = clamp8(a.data[i] * (1 - t) + b.data[i] * t);
  return { width: a.width, height: a.height, data: out };
}
// tamanho de saída de um método
export function outputSize(method, params, w, h) {
  if (method === 'resize') { const s = +params.scale || 2; return [Math.max(1, Math.round(w * s)), Math.max(1, Math.round(h * s))]; }
  if (method === 'pixel') { const f = [2, 3, 4].includes(+params.factor) ? +params.factor : 2; return [w * f, h * f]; }
  return [w, h];
}
export function applyMethod(img, method, params = {}) {
  if (method === 'resize') { const [W, H] = outputSize(method, params, img.width, img.height); return resample(img, W, H, params.kernel === 'bicubic' ? 'bicubic' : 'lanczos'); }
  if (method === 'pixel') return pixelScale(img, +params.factor || 2);
  if (method === 'sharpen') return unsharp(img, params.level);
  if (method === 'denoise') return denoise(img, params.level);
  if (method === 'deband') return deband(img, params.level);
  throw new Error('método desconhecido: ' + method);
}
