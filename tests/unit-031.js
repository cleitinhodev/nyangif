/*
 * NyanGIF 0.3.1 — testes de unidade (Node puro): PNG (decodificar todos os tipos/profundidades, codificar),
 * métricas do autoteste (cinza/distorcido/vazio) e os métodos sem IA. node tests/unit-031.js
 */
const path = require('path'), fs = require('fs'), os = require('os'), { execSync } = require('child_process');
const png = require('../src/main/pngio');
const { _internal: ai } = require('../src/main/aitools');
const results = [];
const ok = (name, cond, extra = '') => { results.push(!!cond); console.log(`${cond ? '✔' : '✘'} ${name}${extra ? ' — ' + extra : ''}`); };
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'nyangif-unit-'));

(async () => {
  // ---------- PNG ----------
  const ref = png.testPattern(64, 48);
  const rgb = png.encodePng(ref, { alpha: false }); const rgba = png.encodePng(ref, { alpha: true });
  ok('encodePng gera PNG 8 bits RGB / RGBA', png.pngHeader(rgb).ct === 2 && png.pngHeader(rgba).ct === 6 && png.pngHeader(rgb).depth === 8);
  ok('decodePng(encodePng(x)) é idêntico', Buffer.compare(Buffer.from(png.decodePng(rgb).data), Buffer.from(ref.data)) === 0);
  let pyOk = true; try { execSync('python3 -c "import PIL"', { stdio: 'ignore' }); } catch { pyOk = false; }
  if (pyOk) {
    fs.writeFileSync(path.join(TMP, 'ref.png'), rgb);
    execSync(`python3 - <<'PY'
from PIL import Image
d = ${JSON.stringify(TMP)}
im = Image.open(d + '/ref.png')
im.convert('P').save(d + '/p8.png')
im.convert('P', palette=Image.ADAPTIVE, colors=4).save(d + '/p2.png', bits=2)
im.convert('L').save(d + '/l8.png')
im.convert('LA').save(d + '/la8.png')
im.convert('1').save(d + '/l1.png')
im.convert('RGBA').save(d + '/rgba.png')
for n in ['p8','p2','l8','la8','l1','rgba']:
    open(d + '/' + n + '.raw', 'wb').write(Image.open(d + '/' + n + '.png').convert('RGBA').tobytes())
PY`);
    for (const n of ['p8', 'p2', 'l8', 'la8', 'l1', 'rgba']) {
      const d = png.decodePng(fs.readFileSync(path.join(TMP, n + '.png'))); const raw = fs.readFileSync(path.join(TMP, n + '.raw'));
      ok(`decodePng lê ${n} igual ao Pillow`, Buffer.compare(Buffer.from(d.data), raw) === 0);
    }
  }
  // ---------- métricas do autoteste ----------
  const gray = { ...ref, data: ref.data.map((v, i) => (i % 4 === 3 ? v : 0)) };
  for (let i = 0; i < ref.data.length; i += 4) { const l = (ref.data[i] * 0.3 + ref.data[i + 1] * 0.59 + ref.data[i + 2] * 0.11) | 0; gray.data[i] = gray.data[i + 1] = gray.data[i + 2] = l; }
  ok('compareImages: imagem idêntica passa', png.compareImages(ref, ref).ok);
  ok('compareImages: preto e branco = CINZA', png.compareImages(ref, gray).reason === 'CINZA');
  const black = { ...ref, data: ref.data.map((v, i) => (i % 4 === 3 ? 255 : 0)) };
  ok('compareImages: tudo preto = VAZIO', png.compareImages(ref, black).reason === 'VAZIO');
  const shifted = { ...ref, data: new Uint8Array(ref.data.length) };
  for (let y = 0; y < 48; y++) for (let x = 0; x < 64; x++) for (let k = 0; k < 4; k++) shifted.data[(y * 64 + x) * 4 + k] = ref.data[(y * 64 + ((x + 21) % 64)) * 4 + (k < 3 ? (k + 1) % 3 : 3)];
  ok('compareImages: canais trocados/deslocados = DISTORCIDO', png.compareImages(ref, shifted, { maxMad: 22 }).reason === 'DISTORCIDO');
  const up = { width: 128, height: 96, data: new Uint8Array(128 * 96 * 4) };
  for (let y = 0; y < 96; y++) for (let x = 0; x < 128; x++) for (let k = 0; k < 4; k++) up.data[(y * 128 + x) * 4 + k] = ref.data[((y >> 1) * 64 + (x >> 1)) * 4 + k];
  ok('compareImages: ampliação correta (reduzida por média) passa', png.compareImages(ref, up, { maxMad: 22 }).ok);
  // ---------- parâmetros dos modelos ----------
  ok('Real-CUGAN 3×/4× não pede níveis de ruído inexistentes (1/2 → 3)', ai.cuganParams({ scale: 3, noise: 1 }).noise === 3 && ai.cuganParams({ scale: 2, noise: 1 }).noise === 1);
  ok('waifu2x 1× força redução de ruído', ai.waifuParams({ scale: 1, noise: -1 }).noise === 0);
  ok('Ordem automática: dedicada < integrada < software', ai.devRank('NVIDIA GeForce MX150') < ai.devRank('Intel(R) UHD Graphics 620') && ai.devRank('Intel(R) UHD Graphics 620') < ai.devRank('llvmpipe (LLVM 19.1.7, 256 bits)'));
  ok('Intel Arc dedicada não é tratada como integrada', ai.devRank('Intel(R) Arc(TM) A770 Graphics') === 1);
  ok('Modelos RIFE: v4.6 por padrão, anime sem -n', ai.modelArgs('rife', {}, '/x').key === 'rife-v4.6' && ai.modelArgs('rife', { model: 'rife-anime' }, '/x').v4 === false);
  // ---------- métodos sem IA ----------
  const core = path.join(TMP, 'enhance-core.mjs'); fs.copyFileSync(path.join(__dirname, '..', 'src', 'renderer', 'enhance-core.js'), core);
  const E = await import('file://' + core);
  const mk = (w, h, f) => { const d = new Uint8ClampedArray(w * h * 4); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) d.set(f(x, y), (y * w + x) * 4); return { width: w, height: h, data: d }; };
  const flat = mk(10, 8, () => [200, 50, 100, 255]);
  for (const k of ['lanczos', 'bicubic']) { const r = E.resample(flat, 25, 20, k); ok(`${k}: cor chapada continua chapada (sem anel)`, r.width === 25 && r.data.every((v, i) => v === flat.data[i % 4])); }
  const tr = mk(8, 8, (x) => (x < 4 ? [255, 0, 0, 255] : [0, 0, 0, 0])); const rt = E.resample(tr, 16, 16, 'lanczos');
  ok('Lanczos com transparência: sem halo escuro na borda', [...Array(16).keys()].every((x) => rt.data[(5 * 16 + x) * 4 + 3] < 8 || rt.data[(5 * 16 + x) * 4] > 240));
  const diag = mk(3, 3, (x, y) => (x === y ? [0, 0, 0, 255] : [255, 255, 255, 255]));
  const s2 = E.scale2x(diag), s3 = E.scale3x(diag);
  const colors = (im) => new Set(Array.from({ length: im.width * im.height }, (_, i) => im.data.slice(i * 4, i * 4 + 4).join(','))).size;
  ok('Scale2x/3x: tamanho certo e nenhuma cor nova', s2.width === 6 && s3.width === 9 && colors(s2) === 2 && colors(s3) === 2 && E.pixelScale(diag, 4).width === 12);
  ok('Scale2x: diagonal fica contínua (pixel do meio preenchido)', s2.data[(2 * 6 + 1) * 4] === 0);
  ok('Nitidez: área chapada não muda', E.unsharp(flat, 'strong').data.every((v, i) => v === flat.data[i]));
  const sd = (im) => { let s = 0, s2v = 0, n = 0; for (let i = 0; i < im.data.length; i += 4) { s += im.data[i]; s2v += im.data[i] ** 2; n++; } return Math.sqrt(s2v / n - (s / n) ** 2); };
  const noisy = mk(20, 20, (x, y) => { const v = ((x * 7 + y * 13) % 5 - 2) * 6; return [120 + v, 80 + v, 60 + v, 255]; });
  ok('Reduzir ruído diminui o granulado', sd(E.denoise(noisy, 'strong')) < sd(noisy) / 3);
  const edge = mk(20, 4, (x) => (x < 10 ? [0, 0, 0, 255] : [255, 255, 255, 255]));
  const de = E.denoise(edge, 'strong'), db = E.deband(edge, 'strong');
  ok('Reduzir ruído e limpar pontilhado preservam bordas fortes', de.data[(20 + 9) * 4] === 0 && de.data[(20 + 10) * 4] === 255 && db.data[(20 + 9) * 4] === 0 && db.data[(20 + 10) * 4] === 255);
  const dith = mk(20, 20, (x, y) => ((x + y) % 2 ? [100, 100, 140, 255] : [110, 110, 150, 255]));
  ok('Limpar pontilhado remove o padrão de dither', sd(E.deband(dith, 'light')) < 1);
  ok('Mistura: média exata', Array.from(E.blend(mk(1, 1, () => [0, 0, 0, 255]), mk(1, 1, () => [200, 100, 50, 255]), 0.5).data).join() === '100,50,25,255');
  let threw = false; try { E.resample(flat, 5000, 5000); } catch (e) { threw = e.message === 'GRANDE_DEMAIS'; }
  ok('Limite de tamanho (4096×4096) protege a memória', threw);
  fs.rmSync(TMP, { recursive: true, force: true });
  const passed = results.filter(Boolean).length;
  console.log(`\n${passed}/${results.length} verificações passaram.`);
  process.exit(passed === results.length ? 0 : 1);
})().catch((e) => { console.error('FALHA', e); process.exit(1); });
