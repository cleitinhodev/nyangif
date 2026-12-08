#!/usr/bin/env node
// Binário FALSO de ncnn-vulkan para testes de injeção de defeitos (placas que devolvem imagem cinza/distorcida).
// Imita a linha de comando de rife/realesrgan/realcugan/waifu2x-ncnn-vulkan; o nome do link simbólico diz qual.
// FAKE_NCNN_DEVICES="Intel(R) UHD Graphics 620|NVIDIA GeForce MX150"  (placas listadas no stderr, como o ncnn faz)
// FAKE_NCNN_MODE: tipo de defeito nas placas cujo nome casa com FAKE_NCNN_BAD (regex; padrão "Intel"; "CPU" = -g -1)
//   ok        tudo certo
//   gray      devolve preto e branco
//   distort   devolve imagem distorcida (linhas deslocadas, canais trocados)
//   tdr       devolve preto em imagens maiores que o autoteste, salvo com -t <= 128 (simula o tempo limite do driver)
//   novk      sem Vulkan: "vkCreateInstance failed" (CPU funciona onde o binário real suporta)
// FAKE_NCNN_LOG=arquivo  anexa uma linha JSON por execução (argumentos, tamanho e tipo de cor do 1º PNG de entrada).
// FAKE_NCNN_DELAY=ms     espera por quadro (para testar o cancelamento).
'use strict';
const fs = require('fs'), path = require('path');
const png = require(path.join(__dirname, '..', '..', 'src', 'main', 'pngio.js'));
const tool = path.basename(process.argv[1]).replace(/-ncnn-vulkan(\.exe)?$/, '');
const argv = process.argv.slice(2); const opt = {}; const flags = new Set();
for (let i = 0; i < argv.length; i++) { const a = argv[i]; if (a === '-x' || a === '-z' || a === '-u' || a === '-v') flags.add(a); else if (a.startsWith('-')) opt[a] = argv[++i]; }
const mode = process.env.FAKE_NCNN_MODE || 'ok';
const devices = (process.env.FAKE_NCNN_DEVICES || 'Intel(R) UHD Graphics 620').split('|').filter(Boolean);
function firstInput() {
  try { const i = opt['-i']; const f = fs.statSync(i).isDirectory() ? fs.readdirSync(i).filter((x) => /\.png$/i.test(x)).sort().map((x) => path.join(i, x))[0] : i; if (!f) return {}; const h = png.pngHeader(fs.readFileSync(f)); return { w: h.w, h: h.h, ct: h.ct, depth: h.depth }; } catch { return {}; }
}
if (process.env.FAKE_NCNN_LOG) fs.appendFileSync(process.env.FAKE_NCNN_LOG, JSON.stringify({ tool, args: argv, ...firstInput() }) + '\n');
const g = opt['-g'] == null ? 0 : +opt['-g'];
const err = (s) => process.stderr.write(s + '\n');
if (mode === 'novk' && g !== -1) { err('vkCreateInstance failed -9'); if (tool === 'rife') { /* o rife real cai sozinho na CPU */ } else { err('invalid gpu device'); process.exit(255); } }
if (mode !== 'novk') devices.forEach((d, i) => { err(`[${i} ${d}]  queueC=0[1]  queueG=0[1]  queueT=0[1]`); err(`[${i} ${d}]  fp16-p/s/a=1/1/1  int8-p/s/a=1/1/1`); });
if (g === -1 && (tool === 'realesrgan')) { err('invalid gpu device'); process.exit(255); }
if (g === -1 && tool === 'waifu2x') { process.kill(process.pid, 'SIGSEGV'); }
if (g !== -1 && mode !== 'novk' && (g < 0 || g >= devices.length)) { err('invalid gpu device'); process.exit(255); }
const dev = g === -1 || mode === 'novk' ? 'CPU' : devices[g];
const tile = +opt['-t'] || 0;

const bad = new RegExp(process.env.FAKE_NCNN_BAD || 'Intel', 'i').test(dev);
function corrupt(img, area) {
  let kind = null;
  if (bad && mode === 'gray') kind = 'gray';
  else if (bad && mode === 'distort') kind = 'distort';
  else if (bad && mode === 'tdr' && area > 64 * 48 && !(tile && tile <= 128)) kind = 'black';
  if (!kind) return img;
  const d = new Uint8Array(img.data), W = img.width;
  for (let y = 0; y < img.height; y++) for (let x = 0; x < W; x++) {
    const o = (y * W + x) * 4;
    if (kind === 'gray') { const l = (d[o] * 0.3 + d[o + 1] * 0.59 + d[o + 2] * 0.11) | 0; d[o] = d[o + 1] = d[o + 2] = l; }
    else if (kind === 'black') { d[o] = d[o + 1] = d[o + 2] = 0; }
    else { const s = ((y * 7 + (x >> 2) * 13) % W) * 4 + y * W * 4; d[o] = img.data[s + 2]; d[o + 1] = 255 - img.data[s]; d[o + 2] = img.data[s + 1]; }
  }
  return { ...img, data: d };
}
function scaleNearest(img, s) {
  const W = img.width * s, H = img.height * s, d = new Uint8Array(W * H * 4);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const si = ((Math.floor(y / s)) * img.width + Math.floor(x / s)) * 4, o = (y * W + x) * 4; d[o] = img.data[si]; d[o + 1] = img.data[si + 1]; d[o + 2] = img.data[si + 2]; d[o + 3] = img.data[si + 3]; }
  return { width: W, height: H, data: d };
}
const inp = opt['-i'], out = opt['-o'];
if (!inp || !out) { err('Usage: fake'); process.exit(255); }
if (!/\.(png|jpg|webp)$/i.test(out) && !fs.existsSync(out)) { err('invalid outputpath extension type'); process.exit(255); }
const delay = +process.env.FAKE_NCNN_DELAY || 0;
const sleep = (ms) => { if (ms) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); };
if (tool === 'rife') {
  const files = fs.readdirSync(inp).filter((f) => /\.png$/i.test(f)).sort();
  if (!files.length) process.exit(0);
  const v4 = /rife-v4/.test(opt['-m'] || '');
  if (!v4 && opt['-n']) { err('only rife-v4 model support custom numframe and timestep'); process.exit(255); }
  const nin = files.length; const N = v4 ? +(opt['-n'] || nin * 2) : nin * 2;
  const imgs = files.map((f) => png.decodePng(fs.readFileSync(path.join(inp, f))));
  for (let i = 0; i < N; i++) {
    const t = v4 ? (N > 1 ? i * (nin - 1) / (N - 1) : 0) : Math.min(nin - 1, i * 0.5);
    const a = Math.floor(t), fr = t - a, b = Math.min(nin - 1, a + 1);
    const A = imgs[a], B = imgs[b]; const d = new Uint8Array(A.data.length);
    for (let k = 0; k < d.length; k++) d[k] = Math.round(A.data[k] * (1 - fr) + B.data[k] * fr);
    let img = { width: A.width, height: A.height, data: d };
    if (fr > 0) img = corrupt(img, img.width * img.height);
    fs.writeFileSync(path.join(out, String(i + 1).padStart(8, '0') + '.png'), png.encodePng(img, { alpha: false, level: 1 }));
    sleep(delay);
  }
  process.exit(0);
}
const s = +(opt['-s'] || (tool === 'realesrgan' ? 4 : 2));
const list = fs.statSync(inp).isDirectory() ? fs.readdirSync(inp).filter((f) => /\.png$/i.test(f)).sort().map((f) => [path.join(inp, f), path.join(out, f.replace(/\.\w+$/, '.png'))]) : [[inp, out]];
for (const [a, b] of list) {
  const img = png.decodePng(fs.readFileSync(a));
  const alpha = png.hasAlpha(img) || png.pngHeader(fs.readFileSync(a)).ct === 6;
  const o = corrupt(scaleNearest(img, s), img.width * img.height);
  fs.writeFileSync(b, png.encodePng(o, { alpha, level: 1 }));
  sleep(delay);
}
process.exit(0);
