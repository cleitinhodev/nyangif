// NyanGIF — cor dominante (balde de cor nomeado) para as etiquetas automáticas de cor.
const BUCKETS = ['red', 'orange', 'yellow', 'green', 'cyan', 'blue', 'purple', 'pink', 'brown', 'black', 'gray', 'white'];
export function colorBucket(r, g, b) {
  const max = Math.max(r, g, b), min = Math.min(r, g, b), l = (max + min) / 2 / 255, d = (max - min) / 255;
  const s = d === 0 ? 0 : d / (1 - Math.abs(2 * l - 1));
  if (l < 0.13) return 'black';
  if (l > 0.9 && s < 0.35) return 'white';
  if (s < 0.16) return l > 0.8 ? 'white' : 'gray';
  let hue = 0;
  if (max === r) hue = ((g - b) / (max - min)) % 6; else if (max === g) hue = (b - r) / (max - min) + 2; else hue = (r - g) / (max - min) + 4;
  hue = (hue * 60 + 360) % 360;
  if (hue < 15 || hue >= 345) return l < 0.35 && s < 0.7 ? 'brown' : 'red';
  if (hue < 40) return l < 0.42 ? 'brown' : 'orange';
  if (hue < 66) return l < 0.3 ? 'brown' : 'yellow';
  if (hue < 165) return 'green';
  if (hue < 195) return 'cyan';
  if (hue < 255) return 'blue';
  if (hue < 290) return 'purple';
  return 'pink';
}
export function dominantFromRGBA(d) {
  // histograma por balde de cor, ponderado por saturação para não premiar o fundo cinza
  const acc = new Map();
  for (let k = 0; k < d.length; k += 4) {
    if (d[k + 3] < 128) continue;
    const r = d[k], g = d[k + 1], b = d[k + 2];
    const bk = colorBucket(r, g, b);
    const max = Math.max(r, g, b), min = Math.min(r, g, b);
    const wgt = 1 + (max - min) / 255 * 1.5;
    const e = acc.get(bk) || { w: 0, r: 0, g: 0, b: 0 };
    e.w += wgt; e.r += r * wgt; e.g += g * wgt; e.b += b * wgt; acc.set(bk, e);
  }
  let best = null, bw = -1;
  for (const [k, e] of acc) if (e.w > bw) { bw = e.w; best = k; }
  if (!best) return { bucket: 'black', hex: '#000000' };
  const e = acc.get(best), hx = (v) => Math.round(v / e.w).toString(16).padStart(2, '0');
  return { bucket: best, hex: '#' + hx(e.r) + hx(e.g) + hx(e.b) };
}
export const COLOR_SWATCH = { red: '#e53935', orange: '#fb8c00', yellow: '#fdd835', green: '#43a047', cyan: '#00acc1', blue: '#1e88e5', purple: '#8e24aa', pink: '#ec407a', brown: '#795548', black: '#212121', gray: '#9e9e9e', white: '#fafafa' };
export { BUCKETS };
