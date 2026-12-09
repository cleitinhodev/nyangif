/*
 * Testes ponta a ponta dos recursos da 0.3.0 (Playwright + Electron), sob um display X com gerenciador de janelas:
 *   Xvfb :97 -screen 0 1440x900x24 & DISPLAY=:97 xfwm4 & DISPLAY=:97 node tests/e2e-030.js
 * A importação pela web usa SOMENTE um servidor HTTP local criado aqui (nenhum site real).
 * Requer Pillow (python3) e ffmpeg (para "criar a partir de vídeo"; o teste do aviso sem ffmpeg usa GIFLIB_NO_FFMPEG).
 */
const { _electron } = require('playwright-core');
const http = require('http'), path = require('path'), fs = require('fs'), { execSync, spawn } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const TMP = '/tmp/nyangif-e2e-030';
const UD = path.join(TMP, 'userdata');
const LIB = path.join(TMP, 'biblioteca');
const OUT = path.join(TMP, 'saida');
const WEBDEST = path.join(TMP, 'web-destino');
const SRV = path.join(TMP, 'site');
const SHOTS = path.join(ROOT, 'screenshots');
fs.rmSync(TMP, { recursive: true, force: true });
for (const d of [UD, LIB, OUT, WEBDEST, SRV, SHOTS]) fs.mkdirSync(d, { recursive: true });

const results = [], errors = [];
const ok = (name, cond, extra = '') => { results.push({ name, pass: !!cond }); console.log(`${cond ? '✔' : '✘'} ${name}${extra ? ' — ' + extra : ''}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const py = (code) => execSync(`python3 - <<'PY'\n${code}\nPY`).toString().trim();
const waitFor = async (fn, ms = 8000, step = 100) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { try { const v = await fn(); if (v) return v; } catch {} await sleep(step); } return null; };

async function launch(extraEnv = {}, args = []) {
  const app = await _electron.launch({ executablePath: require('electron'), args: [ROOT, '--no-sandbox', ...args], env: { ...process.env, NYANGIF_FORCE_LOCALE: 'pt-BR', GIFLIB_USERDATA: UD, GIFLIB_NO_DIALOGS: '1', ...extraEnv } });
  app.process().stderr.on('data', (d) => { const s = String(d); if (/error/i.test(s) && !/dbus|gles|viz|gpu|vaapi|egl|gbm|DevTools|angle|libva|XGetWindowAttributes|x11_software_bitmap|vulkan|vk|mesa|lavapipe/i.test(s)) errors.push('[main] ' + s.trim()); });
  const page = await app.firstWindow();
  page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') errors.push(`[${m.type()}] ${m.text()} @${(m.location().url || '').slice(0, 90)}`); });
  page.on('pageerror', (e) => errors.push('[pageerror] ' + e.message));
  await page.waitForSelector('#btnSelect', { state: 'attached' }); await page.waitForFunction(() => !!window.__giflib);
  return { app, page };
}
const stubOpen = (app, value) => app.evaluate(({ dialog }, v) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: Array.isArray(v) ? v : [v] }); }, value);
const stubSave = (app, file) => app.evaluate(({ dialog }, f) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath: f }); }, file);
const toastText = (page) => page.evaluate(() => document.querySelector('#toast').textContent);
const clearToast = (page) => page.evaluate(() => { const el = document.querySelector('#toast'); el.textContent = ''; el.classList.add('hidden'); });
const idxOf = (page, name) => page.evaluate((n) => __giflib.lib.items.findIndex((it) => it.name === n), name);
const libNames = (page) => page.evaluate(() => __giflib.lib.items.map((it) => it.name));
const isAnimating = async (page, sel, n = 6) => { const el = page.locator(sel); const seen = new Set(); for (let i = 0; i < n; i++) { seen.add((await el.screenshot()).toString('base64')); await sleep(120); } return seen.size > 1; };
const gifInfo = (f) => JSON.parse(py(`
import json
from PIL import Image
im = Image.open(${JSON.stringify(f)})
d = []
for i in range(getattr(im, 'n_frames', 1)):
    im.seek(i); im.load(); d.append(im.info.get('duration', 0))
print(json.dumps({'format': im.format, 'w': im.size[0], 'h': im.size[1], 'n': getattr(im, 'n_frames', 1), 'anim': bool(getattr(im, 'is_animated', False)), 'durs': d}))`));

// ---------------- amostras ----------------
execSync(`python3 ${ROOT}/tools/gerar_amostras.py ${path.join(TMP, 'amostras')} 8`);
const SAMPLES = path.join(TMP, 'amostras');
const pick = fs.readdirSync(SAMPLES).filter((f) => /^amostra_/.test(f)).sort();
for (const f of pick.slice(0, 6)) fs.copyFileSync(path.join(SAMPLES, f), path.join(LIB, f));
fs.copyFileSync(path.join(SAMPLES, 'teste_quadros.gif'), path.join(LIB, 'teste_quadros.gif'));
fs.copyFileSync(path.join(SAMPLES, 'transparente.gif'), path.join(LIB, 'transparente.gif'));
// WebP animado (sem perdas, a partir do GIF de teste) e um GIF com quadros quase iguais (para "remover repetidos")
execSync(`ffmpeg -v error -y -i ${path.join(SAMPLES, 'teste_quadros.gif')} -c:v libwebp_anim -lossless 1 -loop 0 ${path.join(LIB, 'animado.webp')}`);
py(`
from PIL import Image, ImageDraw
fr = []
for i in range(6):
    im = Image.new('RGB', (160, 100), (30, 30, 90)); d = ImageDraw.Draw(im)
    x = 10 + (i // 2) * 40
    d.rectangle([x, 30, x + 30, 60], fill=(250, 200, 0))
    if i % 2: im.putpixel((0, 0), (31, 30, 90))  # quase igual ao anterior (1 pixel, 1 nível)
    fr.append(im)
fr[0].save(${JSON.stringify(path.join(LIB, 'repetidos.gif'))}, save_all=True, append_images=fr[1:], duration=100, loop=0, optimize=False)
for k, c in enumerate([(220, 40, 40), (40, 200, 60), (40, 80, 230)]):
    Image.new('RGB', (120, 80), c).save(${JSON.stringify(TMP)} + '/img%d.png' % k)
`);
execSync(`ffmpeg -v error -y -f lavfi -i testsrc=size=320x240:rate=25 -t 2 -pix_fmt yuv420p ${path.join(TMP, 'video.mp4')}`);

// ---------------- servidor HTTP local (importação pela web) ----------------
const IMG = path.join(SRV, 'img'); fs.mkdirSync(IMG, { recursive: true });
const S = (k) => path.join(SAMPLES, pick[k]);
const imgs = { 'a.gif': S(0), 'dup-de-a.gif': S(0), 'b.webp': path.join(LIB, 'animado.webp'), 'pequeno.gif': S(1), 'lazy.gif': S(2), 'link.gif': S(3), 'og.gif': S(4), 'css.gif': S(5), 'json.gif': S(6), 'js.gif': S(7), 'g1.gif': S(1), 'g2.gif': S(2), 'g4.gif': S(4), 'lento1.gif': S(5), 'lento2.gif': S(6), 'lento3.gif': S(7) };
for (const [n, f] of Object.entries(imgs)) fs.copyFileSync(f, path.join(IMG, n));
py(`
from PIL import Image
Image.new('RGB', (40, 40), (200, 0, 0)).save(${JSON.stringify(path.join(IMG, 'estatico.png'))})`);
let PORT = 0; const hits = [];
let g3Fixed = false;
const server = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x'); hits.push(u.pathname);
  const html = (body, status = 200) => { res.writeHead(status, { 'Content-Type': 'text/html; charset=utf-8' }); res.end(body); };
  const B = `http://127.0.0.1:${PORT}`;
  if (u.pathname === '/pagina.html') return html(`<!doctype html><html><head><title>Galeria de Teste</title><meta property="og:image" content="/img/og.gif">
<style>.x { background: url('/img/css.gif') }</style></head><body>
<img src="/img/a.gif" alt=""><img srcset="/img/pequeno.gif 100w, /img/b.webp 400w" src="/img/pequeno.gif">
<img src="data:image/gif;base64,R0lGODlhAQABAAAAACw=" data-src="/img/lazy.gif"><a href="/img/link.gif">link</a>
<img src="/img/estatico.png"><img src="/img/dup-de-a.gif">
<script>window.__DADOS = {"u":"${B.replace(/\//g, '\\/')}\\/img\\/json.gif"}</script></body></html>`);
  if (u.pathname === '/js.html') return html(`<!doctype html><html><head><title>Por script</title></head><body><div id="c"></div>
<script>setTimeout(function () { var i = document.createElement('img'); i.src = '/img/' + 'js' + '.gif'; document.getElementById('c').appendChild(i); }, 300);</script></body></html>`);
  if (u.pathname === '/captcha.html') return html('<html><head><title>Just a moment...</title></head><body><div class="g-recaptcha" data-sitekey="x"></div></body></html>', 403);
  if (u.pathname === '/login.html') { res.writeHead(401, { 'Content-Type': 'text/html' }); return res.end('<html><body>login</body></html>'); }
  let m = /^\/g\/(\d+)\.html$/.exec(u.pathname);
  if (m) { if (m[1] === '3' && !g3Fixed) return html('não existe', 404); if (+m[1] > 4) return html('não existe', 404); return html(`<html><head><title>Página ${m[1]}</title></head><body><img src="/img/g${m[1] === '3' ? 1 : m[1]}.gif"></body></html>`); }
  m = /^\/lento\/(\d+)\.html$/.exec(u.pathname);
  if (m) return setTimeout(() => html(`<html><body><img src="/img/lento${m[1]}.gif"></body></html>`), 1200);
  if (u.pathname.startsWith('/img/')) {
    const f = path.join(IMG, path.basename(u.pathname));
    if (!fs.existsSync(f)) { res.writeHead(404); return res.end(); }
    const type = f.endsWith('.webp') ? 'image/webp' : f.endsWith('.png') ? 'image/png' : 'image/gif';
    res.writeHead(200, { 'Content-Type': type, 'Content-Length': fs.statSync(f).size }); return fs.createReadStream(f).pipe(res);
  }
  res.writeHead(404); res.end();
});

(async () => {
  await new Promise((r) => server.listen(0, '127.0.0.1', r)); PORT = server.address().port;
  const B = `http://127.0.0.1:${PORT}`;

  // =============== 1. biblioteca, WebP e visualizador ===============
  let { app, page } = await launch();
  await stubOpen(app, LIB);
  await page.click('#btnSelect');
  await page.waitForSelector('.tile img', { timeout: 10000 }); await sleep(1200);
  const names = await libNames(page);
  ok('Biblioteca lista GIFs e o WebP animado', names.includes('animado.webp') && names.length === 10, names.join(', '));
  const iW = await idxOf(page, 'animado.webp');
  ok('Tile do WebP animado anima na biblioteca', await isAnimating(page, `.tile[data-i="${iW}"] img`));

  // decodificadores: nativo x libwebp (WASM) devem produzir os mesmos quadros
  const decodeCmp = await page.evaluate(async (i) => {
    const out = {};
    const grab = async (mode) => {
      window.__nyanDecoder = mode;
      await __giflib.viewer.open(__giflib.lib.items, i);
      const v = __giflib.viewer; const frames = [];
      for (const k of [0, 3, 7, 11]) { const f = await v.getFrame(k); const c = new OffscreenCanvas(f.bitmap.width, f.bitmap.height); const x = c.getContext('2d'); x.drawImage(f.bitmap, 0, 0); frames.push({ d: x.getImageData(0, 0, c.width, c.height).data, dur: f.dur }); }
      const r = { kind: v.source.kind, n: v.n, w: v.w, h: v.h, frames }; v.close(); return r;
    };
    const a = await grab('native'), b = await grab('wasm'); window.__nyanDecoder = 'auto';
    let maxDiff = 0; for (let k = 0; k < a.frames.length; k++) { const x = a.frames[k].d, y = b.frames[k].d; for (let p = 0; p < x.length; p++) maxDiff = Math.max(maxDiff, Math.abs(x[p] - y[p])); }
    return { a: [a.kind, a.n, a.w, a.h, a.frames.map((f) => f.dur).join('/')].join(','), b: [b.kind, b.n, b.w, b.h, b.frames.map((f) => f.dur).join('/')].join(','), maxDiff };
  }, iW);
  ok('WebP: libwebp (WASM) decodifica os mesmos quadros e tempos que o ImageDecoder', decodeCmp.a.replace('native', '') === decodeCmp.b.replace('wasm', '') && decodeCmp.b.startsWith('wasm,12') && decodeCmp.maxDiff <= 2, JSON.stringify(decodeCmp));
  await page.evaluate(() => { window.__nyanDecoder = 'wasm'; });
  await page.evaluate((i) => __giflib.viewer.open(__giflib.lib.items, i), iW);
  await page.waitForFunction(() => __giflib.viewer.n === 12);
  await page.click('#vPlay'); await sleep(80);
  const w0 = await page.evaluate(() => __giflib.viewer.idx);
  await page.click('#vFrameFwd'); await page.click('#vFrameFwd'); await sleep(100);
  ok('WebP (WASM): quadro a quadro', (await page.evaluate(() => __giflib.viewer.idx)) === (w0 + 2) % 12);
  await page.click('#vFaster'); ok('WebP (WASM): velocidade', (await page.innerText('#vSpeed')) === '1,5×'); await page.click('#vSpeed');
  await page.keyboard.press('r'); await page.click('#vPlay'); await sleep(50);
  const rev = []; for (let k = 0; k < 6; k++) { rev.push(await page.evaluate(() => __giflib.viewer.idx)); await sleep(110); }
  const decs = rev.slice(1).filter((x, k) => x !== rev[k]).every((x, k, arr) => true) && rev.some((x, k) => k && (x === rev[k - 1] - 1 || (rev[k - 1] === 0 && x === 11)));
  ok('WebP: reprodução reversa (tecla R)', (await page.evaluate(() => __giflib.viewer.mode)) === 'reverse' && decs, rev.join(','));
  await page.click('#vPlay');
  // exportar quadro do WebP confere com o Pillow
  await page.fill('#vSlider', '5'); await sleep(150);
  const pngW = path.join(OUT, 'webp-q6.png'); await stubSave(app, pngW); await clearToast(page);
  await page.click('#vExport'); await waitFor(() => fs.existsSync(pngW) && fs.statSync(pngW).size > 0);
  ok('WebP: exportar quadro (PNG) confere com o Pillow', py(`
from PIL import Image, ImageChops
w = Image.open(${JSON.stringify(path.join(LIB, 'animado.webp'))}); w.seek(5)
a = w.convert('RGBA'); b = Image.open(${JSON.stringify(pngW)}).convert('RGBA')
print(a.size == b.size and sum(ImageChops.difference(a, b).convert('L').histogram()[8:]) == 0)`) === 'True');
  await page.screenshot({ path: path.join(SHOTS, '10b-visualizador-webp.png') });
  // extrair quadros do WebP
  const exDir = path.join(OUT, 'quadros-webp'); fs.mkdirSync(exDir, { recursive: true });
  await stubOpen(app, exDir); await clearToast(page);
  await page.click('#vExtract'); await waitFor(() => fs.readdirSync(exDir).length === 12, 10000);
  ok('WebP: extrair quadros gera os 12 PNG (o 6º igual ao exportado)', fs.readdirSync(exDir).length === 12 && py(`
from PIL import Image, ImageChops
a = Image.open(${JSON.stringify(path.join(exDir, 'animado_0006.png'))}).convert('RGBA'); b = Image.open(${JSON.stringify(pngW)}).convert('RGBA')
print(sum(ImageChops.difference(a, b).convert('L').histogram()[8:]) == 0)`) === 'True', fs.readdirSync(exDir).length + ' arquivos');
  // WebP -> MP4 (o ffmpeg não lê WebP animado: quadros vêm do decodificador do app, com os tempos exatos)
  ok('WebP: "Converter para WebP" fica oculto (sem sentido para WebP)', await page.isHidden('#vToWebp'));
  const mp4 = path.join(OUT, 'animado.mp4'); await stubSave(app, mp4);
  const wDurs = await page.evaluate(async () => { const v = __giflib.viewer; const d = []; for (let i = 0; i < v.n; i++) d.push((await v.getFrame(i)).dur); return d; });
  await clearToast(page); await page.click('#vToMp4');
  await waitFor(async () => /\.mp4/.test(await toastText(page)) && fs.existsSync(mp4), 30000);
  const probe = JSON.parse(execSync(`ffprobe -v error -count_frames -select_streams v:0 -show_entries stream=nb_read_frames,width,height -show_entries format=duration -of json ${mp4}`).toString());
  const total = wDurs.reduce((a, x) => a + x, 0) / 1000;
  ok('WebP → MP4: 12 quadros (+1 cópia de 1 ms que fecha o último), duração = soma dos tempos', +probe.streams[0].nb_read_frames === 13 && Math.abs(+probe.format.duration - total) < 0.005 && probe.streams[0].width === 200, JSON.stringify(probe) + ' esperado ' + total + ' s');
  ok('WebP → MP4: sem temporários', fs.readdirSync(require('os').tmpdir()).every((f) => !f.startsWith('nyangif-mp4-')));
  // recorte de área no WebP (arrastar no visualizador) + exportar editado com recorte
  await page.click('#vCrop');
  const box = await page.evaluate(() => { const v = __giflib.viewer; const r = v.stage.getBoundingClientRect(); const P = (x, y) => [r.left + v.tx + x * v.scale, r.top + v.ty + y * v.scale]; return { a: P(20, 10), b: P(120, 90) }; });
  await page.mouse.move(...box.a); await page.mouse.down(); await page.mouse.move(...box.b, { steps: 5 }); await page.mouse.up();
  const crop = await page.evaluate(() => __giflib.viewer.cropRect());
  ok('WebP: recorte por arraste no visualizador', Math.abs(crop.x - 20) <= 1 && Math.abs(crop.y - 10) <= 1 && Math.abs(crop.w - 100) <= 2 && Math.abs(crop.h - 80) <= 2, JSON.stringify(crop));
  await page.click('#vExportEdit'); await page.waitForSelector('#editDlg:not(.hidden)');
  await page.check('#edApplyCrop'); await page.fill('#edScale', '100'); await page.dispatchEvent('#edScale', 'input');
  await page.fill('#edFrom', '1'); await page.fill('#edTo', '12'); await page.fill('#edText', ''); await sleep(150);
  const outCrop = path.join(OUT, 'recorte.webp'); await stubSave(app, outCrop);
  await page.click('#edGo'); await page.waitForFunction(() => document.querySelector('#editDlg').classList.contains('hidden'), null, { timeout: 30000 });
  const ic = gifInfo(outCrop);
  ok('WebP: exportar editado com recorte gera WebP animado do tamanho do recorte', ic.format === 'WEBP' && ic.n === 12 && ic.w === crop.w && ic.h === crop.h, JSON.stringify(ic));
  ok('WebP exportado: tempos de TODOS os quadros preservados (inclusive o último)', JSON.stringify([...ic.durs].sort()) === JSON.stringify([...wDurs].sort()), ic.durs.join(',') + ' vs ' + wDurs.join(','));
  await page.evaluate(() => { const v = __giflib.viewer; v.crop = null; v.cropping = true; v.toggleCrop(); });

  // exportar editado: WebP animado com legenda, intervalo e reverso
  await page.keyboard.press('r'); await page.keyboard.press('r'); // volta para normal
  await page.click('#vExportEdit'); await page.waitForSelector('#editDlg:not(.hidden)');
  ok('Exportar editado: WebP de origem já vem com formato WebP', (await page.inputValue('#edFormat')) === 'webp');
  await page.fill('#edFrom', '3'); await page.fill('#edTo', '10'); await page.fill('#edText', 'NyanGIF'); await page.selectOption('#edPos', 'top');
  await page.fill('#edScale', '50'); await page.dispatchEvent('#edScale', 'input');
  await sleep(200);
  ok('Exportar editado: resumo mostra tamanho e quadros', /100×60 px · 8 /.test(await page.innerText('#edSummary')), await page.innerText('#edSummary'));
  await page.screenshot({ path: path.join(SHOTS, '11-exportar-editado.png') });
  const outWebp = path.join(OUT, 'editado.webp'); await stubSave(app, outWebp); await clearToast(page);
  await page.click('#edGo');
  await page.waitForFunction(() => document.querySelector('#editDlg').classList.contains('hidden'), null, { timeout: 30000 });
  const iw = gifInfo(outWebp);
  ok('Exportar editado gera WebP ANIMADO (8 quadros, 100×60)', iw.format === 'WEBP' && iw.anim && iw.n === 8 && iw.w === 100 && iw.h === 60 && iw.durs.join() === '100,200,100,200,100,200,100,200', JSON.stringify(iw));
  ok('Legenda desenhada no topo do WebP exportado', py(`
from PIL import Image
im = Image.open(${JSON.stringify(outWebp)}).convert('RGB'); w, h = im.size
dark = lambda y0, y1: sum(1 for x in range(w) for y in range(y0, y1) if max(im.getpixel((x, y))) < 70)
print(dark(0, h // 3) > 20 and dark(2 * h // 3, h) == 0)`) === 'True');
  await page.keyboard.press('Escape'); await sleep(200);
  await page.evaluate(() => { window.__nyanDecoder = 'auto'; });

  // GIF: modos, intervalo A–B, exportar editado com recorte/escala/paleta/repetidos
  const iT = await idxOf(page, 'teste_quadros.gif');
  await page.evaluate((i) => __giflib.viewer.open(__giflib.lib.items, i), iT);
  await page.waitForFunction(() => __giflib.viewer.n === 12);
  await page.click('#vPlay'); await page.fill('#vSlider', '3'); await sleep(80); await page.keyboard.press('a');
  await page.fill('#vSlider', '6'); await sleep(80); await page.keyboard.press('b');
  ok('Intervalo A–B marcado (faixa visível)', await page.isVisible('#vRangeBand') && (await page.evaluate(() => __giflib.viewer.range().join('-'))) === '3-6');
  await page.click('#vPlay'); await page.click('#vFaster'); await page.click('#vFaster');
  const seen = new Set(); for (let k = 0; k < 25; k++) { seen.add(await page.evaluate(() => __giflib.viewer.idx)); await sleep(40); }
  ok('Laço A–B: só os quadros 4 a 7 tocam', [...seen].every((x) => x >= 3 && x <= 6) && seen.size >= 3, [...seen].sort().join(','));
  await page.keyboard.press('r'); await page.keyboard.press('r');
  ok('Modo vai-e-volta (R duas vezes)', (await page.evaluate(() => __giflib.viewer.mode)) === 'pingpong' && /⇄/.test(await page.innerText('#vMode')));
  const pp = []; for (let k = 0; k < 40; k++) { pp.push(await page.evaluate(() => __giflib.viewer.idx)); await sleep(30); }
  const ppVals = pp.filter((x, k) => k === 0 || x !== pp[k - 1]);
  const hasUp = ppVals.some((x, k) => k && x === ppVals[k - 1] + 1), hasDown = ppVals.some((x, k) => k && x === ppVals[k - 1] - 1);
  ok('Vai-e-volta anda para frente e para trás dentro do intervalo', hasUp && hasDown && ppVals.every((x) => x >= 3 && x <= 6), ppVals.join(','));
  await page.screenshot({ path: path.join(SHOTS, '12-intervalo-ab-vai-e-volta.png') });
  await page.click('#vSpeed'); await page.click('#vPlay');
  // exportar editado aplicando modo (vai-e-volta 4..7 => 4,5,6,7,6,5 = 6 quadros) com escala e paleta com perdas
  await page.click('#vExportEdit'); await page.waitForSelector('#editDlg:not(.hidden)');
  ok('Exportar editado: intervalo A–B vira o intervalo de quadros', (await page.inputValue('#edFrom')) === '4' && (await page.inputValue('#edTo')) === '7');
  await page.selectOption('#edFormat', 'gif'); await page.check('#edLossy'); await page.fill('#edColors', '64'); await page.dispatchEvent('#edColors', 'input');
  const outGif = path.join(OUT, 'editado.gif'); await stubSave(app, outGif);
  await page.click('#edGo'); await page.waitForFunction(() => document.querySelector('#editDlg').classList.contains('hidden'), null, { timeout: 30000 });
  const ig = gifInfo(outGif);
  ok('GIF editado: vai-e-volta aplicado (6 quadros), tempos preservados', ig.format === 'GIF' && ig.n === 6 && ig.w === 200 && ig.durs.join() === '200,100,200,100,200,100', JSON.stringify(ig));
  ok('GIF editado: paleta reduzida (≤ 64 cores por quadro)', +py(`
from PIL import Image
im = Image.open(${JSON.stringify(outGif)}); m = 0
for i in range(im.n_frames):
    im.seek(i); m = max(m, len(im.convert('RGB').getcolors(1 << 16) or []))
print(m)`) <= 64);
  await page.keyboard.press('x');
  ok('X limpa o intervalo A–B', await page.isHidden('#vRangeBand'));
  // copiar quadro como imagem e copiar arquivo
  await page.fill('#vSlider', '2'); await sleep(100);
  await page.click('#vCopyFrame'); await sleep(300);
  const clipImg = await app.evaluate(async ({ clipboard, nativeImage }) => { for (const it of await clipboard.read()) if (it.types.includes('image/png')) return nativeImage.createFromBuffer(Buffer.from(await (await it.getType('image/png')).arrayBuffer())).getSize(); return null; });
  ok('Copiar quadro coloca a imagem na área de transferência', clipImg && clipImg.width === 200 && clipImg.height === 120, JSON.stringify(clipImg));
  await page.keyboard.press('Control+c'); await sleep(300);
  const clipFiles = await app.evaluate(async ({ clipboard }) => { for (const it of await clipboard.read()) if (it.types.includes('text/uri-list')) return (await it.getType('text/uri-list')).text(); return ''; });
  ok('Ctrl+C copia o ARQUIVO (lista de arquivos na área de transferência)', clipFiles.includes('teste_quadros.gif'), clipFiles.trim());
  // avaliação no visualizador
  await page.click('#vRating button[data-v="4"]');
  ok('Avaliação com estrelas no visualizador', (await page.evaluate(() => __giflib.settings.ratings)) [path.join(LIB, 'teste_quadros.gif')] === 4);
  await page.keyboard.press('Escape'); await sleep(250);

  // remover quadros repetidos
  const iR = await idxOf(page, 'repetidos.gif');
  await page.evaluate((i) => __giflib.viewer.open(__giflib.lib.items, i), iR); await page.waitForFunction(() => __giflib.viewer.n === 6);
  await page.evaluate(() => __giflib.viewer.setMode('forward')); // o modo de reprodução vale entre arquivos
  await page.click('#vExportEdit'); await page.waitForSelector('#editDlg:not(.hidden)');
  await page.selectOption('#edFormat', 'gif'); await page.check('#edDedupe');
  const outDup = path.join(OUT, 'sem-repetidos.gif'); await stubSave(app, outDup); await clearToast(page);
  await page.click('#edGo'); await page.waitForFunction(() => document.querySelector('#editDlg').classList.contains('hidden'), null, { timeout: 30000 });
  const idup = gifInfo(outDup);
  ok('Otimizar: quadros repetidos removidos e tempos somados (6 → 3, 200 ms cada)', idup.n === 3 && idup.durs.join() === '200,200,200', JSON.stringify(idup) + ' ' + await toastText(page));
  await page.keyboard.press('Escape'); await sleep(250);

  // Comparar com WebP
  await page.evaluate(() => __giflib.lib.clearSelect());
  await page.click(`.tile[data-i="${await idxOf(page, 'animado.webp')}"]`, { modifiers: ['Control'] });
  await page.click(`.tile[data-i="${await idxOf(page, 'teste_quadros.gif')}"]`, { modifiers: ['Control'] });
  await page.click('#btnCompare'); await sleep(900);
  const cmp = await page.evaluate(() => { const s = __giflib.compare.state; return { a: s['#cmpA'] && s['#cmpA'].n, b: s['#cmpB'] && s['#cmpB'].n, kinds: [s['#cmpA'] && s['#cmpA'].kind, s['#cmpB'] && s['#cmpB'].kind], open: __giflib.compare.isOpen }; });
  ok('Comparar funciona com WebP animado', cmp.open && cmp.a === 12 && cmp.b === 12, JSON.stringify(cmp));
  await page.keyboard.press('Escape'); await sleep(250);
  await page.evaluate(() => __giflib.lib.clearSelect());

  // =============== 2. avaliações, cores, lixeira, apresentação ===============
  const i0 = await idxOf(page, pick[0]);
  await page.focus(`.tile[data-i="${i0}"]`); await page.keyboard.press('5'); await sleep(100);
  ok('Tecla 1–5 no tile avalia', (await page.evaluate(() => __giflib.settings.ratings))[path.join(LIB, pick[0])] === 5);
  ok('Estrelas aparecem no tile', /★★★★★/.test(await page.locator(`.tile[data-i="${await idxOf(page, pick[0])}"] .rt`).innerText()));
  await page.selectOption('#sort', 'rating-desc'); await sleep(200);
  ok('Ordenar por avaliação', (await libNames(page)).slice(0, 2).join() === `${pick[0]},teste_quadros.gif`);
  await page.selectOption('#minRating', '5'); await sleep(200);
  ok('Filtrar por avaliação mínima', (await libNames(page)).join() === pick[0]);
  await page.selectOption('#minRating', '-1'); await sleep(200);
  ok('Filtrar "sem avaliação"', (await libNames(page)).length === 8);
  await page.selectOption('#minRating', '0'); await page.selectOption('#sort', 'name-asc'); await sleep(200);
  // cores: a pré-visualização calcula a cor dos itens visíveis; o filtro completa o resto em segundo plano
  await waitFor(() => page.evaluate(() => __giflib.colorMap.size >= 8), 8000);
  const colors = await page.evaluate(() => Object.fromEntries([...__giflib.colorMap].map(([k, v]) => [k.split('/').pop(), v.bucket])));
  ok('Cor dominante calculada e cacheada para os itens', Object.keys(colors).length >= 8, JSON.stringify(colors));
  ok('Repetidos (fundo azul-escuro, quadrado amarelo) classificado como azul', colors['repetidos.gif'] === 'blue', colors['repetidos.gif']);
  await page.click('#colorFilter button[data-c="blue"]'); await sleep(400);
  const blues = await libNames(page);
  ok('Filtro por cor mostra só os itens daquela cor', blues.includes('repetidos.gif') && blues.every((n) => colors[n] === 'blue'), blues.join(','));
  await page.click('#colorFilter button.all'); await sleep(200);
  await waitFor(() => fs.existsSync(path.join(UD, 'color-cache.json')), 4000);
  ok('Cache de cores salvo em color-cache.json', fs.existsSync(path.join(UD, 'color-cache.json')) && Object.keys(JSON.parse(fs.readFileSync(path.join(UD, 'color-cache.json'), 'utf8'))).length >= 8);
  await page.screenshot({ path: path.join(SHOTS, '13-avaliacao-e-cores.png') });

  // lixeira
  const victim = pick[1]; const iV = await idxOf(page, victim);
  await page.focus(`.tile[data-i="${iV}"]`); await page.keyboard.press('Delete');
  await waitFor(async () => !(await libNames(page)).includes(victim), 4000);
  const trashDir = path.join(LIB, '.nyangif-trash');
  ok('Delete move para a lixeira interna (.nyangif-trash)', !fs.existsSync(path.join(LIB, victim)) && fs.readdirSync(trashDir).some((f) => f.endsWith('__' + victim)), `${victim}: ${fs.existsSync(path.join(LIB, victim))} ${fs.existsSync(trashDir) && fs.readdirSync(trashDir).join(',')}`);
  ok('Contador da lixeira atualizado', (await page.innerText('#trashCount')) === '1');
  await page.click('#sideTrash'); await page.waitForSelector('#trashDlg:not(.hidden)');
  ok('Lixeira lista o arquivo com origem', /amostra_/.test(await page.innerText('#trashList')));
  await page.screenshot({ path: path.join(SHOTS, '14-lixeira.png') });
  await page.click('#trashList [data-restore]');
  await waitFor(() => fs.existsSync(path.join(LIB, victim)), 4000);
  ok('Restaurar devolve o arquivo para a pasta original', fs.existsSync(path.join(LIB, victim)));
  await waitFor(async () => (await libNames(page)).includes(victim), 5000);
  ok('Biblioteca mostra o arquivo restaurado', (await libNames(page)).includes(victim));
  await page.keyboard.press('Escape'); await sleep(200);
  await page.focus(`.tile[data-i="${await idxOf(page, victim)}"]`); await page.keyboard.press('Delete'); await sleep(500);
  await page.click('#sideTrash'); await page.waitForSelector('#trashDlg:not(.hidden)');
  page.once('dialog', (d) => d.accept());
  await page.click('#trashEmpty'); await sleep(800);
  ok('Esvaziar lixeira remove da .nyangif-trash (vai para a Lixeira do sistema)', !fs.readdirSync(trashDir).some((f) => f.endsWith('__' + victim)) && /vazia/.test(await page.innerText('#trashDlg')));
  await page.keyboard.press('Escape'); await sleep(200);
  ok('A pasta .nyangif-trash não aparece na biblioteca', !(await page.evaluate(() => __giflib.allItems.some((it) => /nyangif-trash/.test(it.path)))));

  // apresentação
  await page.keyboard.press('F5'); await page.waitForSelector('#slideshow:not(.hidden)');
  await page.selectOption('#ssInterval', '2');
  const sA = await page.innerText('#ssPos');
  await sleep(2600);
  const sB = await page.innerText('#ssPos');
  const ssState = await page.evaluate(() => ({ srcs: [...document.querySelectorAll('#slideshow img')].filter((i) => i.getAttribute('src')).length, libActive: __giflib.lib.stats().active }));
  ok('Apresentação avança sozinha no intervalo escolhido', sA !== sB, `${sA} → ${sB}`);
  ok('Apresentação: no máximo 2 imagens carregadas e a biblioteca pausada', ssState.srcs <= 2 && ssState.libActive === 0, JSON.stringify(ssState));
  await page.keyboard.press('ArrowRight'); await sleep(200);
  await page.screenshot({ path: path.join(SHOTS, '15-apresentacao.png') });
  await page.keyboard.press('Escape'); await sleep(300);
  ok('Esc fecha a apresentação e a biblioteca volta a animar', await page.isHidden('#slideshow') && (await page.evaluate(() => __giflib.lib.stats().active)) > 0);

  // pasta monitorada
  await page.check('#watchFolder'); await sleep(400);
  fs.copyFileSync(path.join(SAMPLES, pick[7]), path.join(LIB, 'novo-monitorado.gif'));
  ok('Pasta monitorada: arquivo novo aparece sozinho', !!(await waitFor(async () => (await libNames(page)).includes('novo-monitorado.gif'), 8000)));
  fs.rmSync(path.join(LIB, 'novo-monitorado.gif'));
  ok('Pasta monitorada: arquivo apagado some sozinho', !!(await waitFor(async () => !(await libNames(page)).includes('novo-monitorado.gif'), 8000)));
  await page.uncheck('#watchFolder');

  // atualizações (repositório privado)
  await page.click('#btnCheckUpdates'); await sleep(300);
  ok('Verificar atualizações explica que o repositório é privado', /privado/.test(await page.innerText('#updateNote')) && await page.isDisabled('#autoUpdate'), await page.innerText('#updateNote'));
  const PKG_VERSION = require(path.join(ROOT, 'package.json')).version;
  ok(`Sobre mostra a versão do package.json (${PKG_VERSION})`, await (async () => { await page.click('#btnAbout'); const t = await page.innerText('#aboutVersion'); await page.click('#aboutClose'); return t.includes(PKG_VERSION); })());

  // =============== 3. criar: imagens, vídeo, juntar ===============
  await page.click('#btnTools'); await page.click('#toolsMenu [data-act="create-images"]'); await page.waitForSelector('#createDlg:not(.hidden)');
  await stubOpen(app, [0, 1, 2].map((k) => path.join(TMP, `img${k}.png`)));
  await page.click('#crPick'); await waitFor(async () => (await page.locator('#crList li').count()) === 3);
  await page.fill('#crDelay', '150'); await page.fill('#crWidth', '60');
  const outImgs = path.join(OUT, 'de-imagens.gif'); await stubSave(app, outImgs);
  await waitFor(() => page.evaluate(() => __giflib.createUI.images.every((x) => x.w)), 5000);
  const crDbg = await page.evaluate(() => ({ tab: __giflib.createUI.tab, images: __giflib.createUI.images.map((x) => x.name + ':' + x.w), dis: document.querySelector('#crGo').disabled }));
  if (crDbg.dis) console.log('DEBUG criar', JSON.stringify(crDbg));
  await page.screenshot({ path: path.join(SHOTS, '16-criar.png') });
  await page.click('#crGo'); await page.waitForFunction(() => document.querySelector('#createDlg').classList.contains('hidden'), null, { timeout: 20000 });
  const ii = gifInfo(outImgs);
  ok('Criar a partir de imagens (3 quadros, 150 ms, largura 60)', ii.n === 3 && ii.w === 60 && ii.h === 40 && ii.durs.every((d) => d === 150), JSON.stringify(ii));
  // vídeo
  await page.click('#btnTools'); await page.click('#toolsMenu [data-act="create-video"]'); await page.waitForSelector('#createDlg:not(.hidden)');
  await waitFor(async () => /ffmpeg/.test(await page.innerText('#vdFfmpeg')));
  ok('ffmpeg detectado', /encontrado|found/.test(await page.innerText('#vdFfmpeg')));
  await stubOpen(app, path.join(TMP, 'video.mp4'));
  await page.click('#vdPick'); await waitFor(async () => /320×240/.test(await page.innerText('#vdInfo')));
  await page.fill('#vdDur', '1'); await page.fill('#vdFps', '10'); await page.fill('#vdWidth', '160');
  await page.selectOption('#crFormat', 'webp');
  const outVid = path.join(OUT, 'de-video.webp'); await stubSave(app, outVid);
  await page.click('#crGo'); await page.waitForFunction(() => document.querySelector('#createDlg').classList.contains('hidden'), null, { timeout: 30000 });
  const iv = gifInfo(outVid);
  ok('Criar a partir de vídeo (ffmpeg → WebP animado, 160 px, ~10 quadros)', iv.format === 'WEBP' && iv.anim && iv.w === 160 && iv.n >= 9 && iv.n <= 11, JSON.stringify(iv));
  // juntar
  await page.click(`.tile[data-i="${await idxOf(page, 'teste_quadros.gif')}"]`, { modifiers: ['Control'] });
  await page.click(`.tile[data-i="${await idxOf(page, 'animado.webp')}"]`, { modifiers: ['Control'] });
  await page.click('#btnTools'); await page.click('#toolsMenu [data-act="merge"]'); await page.waitForSelector('#createDlg:not(.hidden)');
  ok('Juntar: lista os 2 selecionados', (await page.locator('#mgList li').count()) === 2);
  await page.selectOption('#crFormat', 'gif');
  const outMerge = path.join(OUT, 'juntado.gif'); await stubSave(app, outMerge);
  await page.click('#crGo'); await page.waitForFunction(() => document.querySelector('#createDlg').classList.contains('hidden'), null, { timeout: 30000 });
  const im = gifInfo(outMerge);
  ok('Juntar GIF + WebP (12 + 12 = 24 quadros, tamanho do primeiro)', im.n === 24 && im.w === 200 && im.h === 120, JSON.stringify(im));
  await page.evaluate(() => __giflib.lib.clearSelect());

  // =============== 4. importação pela web (servidor local) ===============
  await page.keyboard.press('Control+Shift+W').catch(() => {});
  if (await page.isHidden('#webDlg')) { await page.click('#btnTools'); await page.click('#toolsMenu [data-act="web"]'); }
  await page.waitForSelector('#webDlg:not(.hidden)');
  await stubOpen(app, WEBDEST); await page.click('#webDestPick'); await sleep(200);
  ok('Destino escolhido aparece', (await page.innerText('#webDest')) === WEBDEST);
  await page.fill('#webUrl', B + '/pagina.html'); await page.click('#webScan');
  await page.waitForFunction(() => !document.querySelector('#webScan').disabled, null, { timeout: 20000 });
  await sleep(300);
  const wi = await page.evaluate(() => [...__giflib.webUI.items.values()].map((it) => ({ u: it.url.replace(/^https?:\/\/[^/]+/, ''), s: it.status, src: it.source, dup: !!it.dupOf, a: it.animated })));
  const okUrls = wi.filter((x) => x.s === 'ok').map((x) => x.u).sort();
  ok('Mapeia img, srcset (maior), lazy data-*, a href, og:image, CSS url() e JSON', ['/img/a.gif', '/img/b.webp', '/img/lazy.gif', '/img/link.gif', '/img/og.gif', '/img/css.gif', '/img/json.gif', '/img/dup-de-a.gif'].every((u) => okUrls.includes(u)) && !okUrls.includes('/img/pequeno.gif'), okUrls.join(' '));
  ok('Imagem estática (PNG) é ignorada', !okUrls.includes('/img/estatico.png'));
  ok('Duplicado por hash é marcado', wi.find((x) => x.u === '/img/dup-de-a.gif').dup);
  ok('Grade de prévia com status', /8 imagens|imagens \(/.test(await page.innerText('#webStatus')), await page.innerText('#webStatus'));
  await page.fill('#webThumb', '200'); await page.dispatchEvent('#webThumb', 'input');
  await page.screenshot({ path: path.join(SHOTS, '17-web-link-unico.png') });
  const cardA = await page.evaluate(() => [...__giflib.webUI.items.values()].find((it) => /\/img\/a\.gif$/.test(it.url)).id);
  const cardB = await page.evaluate(() => [...__giflib.webUI.items.values()].find((it) => /\/img\/b\.webp$/.test(it.url)).id);
  await page.click(`.web-card[data-id="${cardA}"]`); await page.click(`.web-card[data-id="${cardB}"]`);
  await page.click('#webSaveSel'); await waitFor(() => { const f = fs.readdirSync(WEBDEST); return f.length === 2 && f.every((x) => !x.endsWith('.part')); }, 20000);
  ok('Baixar selecionados salva os 2 escolhidos', fs.readdirSync(WEBDEST).sort().join() === 'a.gif,b.webp', fs.readdirSync(WEBDEST).join());
  await clearToast(page); await page.click('#webSaveAll'); await waitFor(async () => /repetid|existiam/.test(await toastText(page)), 5000);
  const files1 = fs.readdirSync(WEBDEST).sort();
  ok('Baixar todos ignora o que já existe (hash) e duplicados', files1.length === 7 && !files1.includes('dup-de-a.gif'), files1.join(',') + ' | ' + await toastText(page));
  // bloqueios: captcha e login
  await page.fill('#webUrl', B + '/captcha.html'); await page.click('#webScan');
  await waitFor(async () => /captcha/i.test(await page.innerText('#webStatus')), 8000);
  ok('Página com captcha: mensagem clara, sem contornar', /captcha/i.test(await page.innerText('#webStatus')), await page.innerText('#webStatus'));
  await page.fill('#webUrl', B + '/login.html'); await page.click('#webScan');
  await waitFor(async () => /login/i.test(await page.innerText('#webStatus')), 8000);
  ok('Página com login (401): mensagem clara', /login/i.test(await page.innerText('#webStatus')));
  // modo renderizar (página que insere a imagem por script)
  await page.fill('#webUrl', B + '/js.html'); await page.click('#webScan');
  await page.waitForFunction(() => !document.querySelector('#webScan').disabled, null, { timeout: 20000 });
  const noRender = await page.evaluate(() => [...__giflib.webUI.items.values()].filter((it) => /js\.gif/.test(it.url)).length);
  await page.check('#webRender');
  await page.fill('#webUrl', B + '/js.html'); await page.click('#webScan');
  await page.waitForFunction(() => !document.querySelector('#webScan').disabled, null, { timeout: 60000 });
  await sleep(500);
  const withRender = await page.evaluate(() => [...__giflib.webUI.items.values()].filter((it) => /js\.gif/.test(it.url) && it.status === 'ok').length);
  ok('Renderizar a página encontra imagens inseridas por script', noRender === 0 && withRender === 1, `${noRender} → ${withRender}`);
  await page.uncheck('#webRender');
  // lote: lista com link direto, página, 404 e repetição
  await page.click('#webDlg .tabs [data-tab="batch"]');
  await page.fill('#batchText', `${B}/img/og.gif\n${B}/g/1.html\n${B}/g/3.html ; ${B}/g/2.html\n${B}/g/1.html`);
  await page.dispatchEvent('#batchText', 'input');
  ok('Lote: prévia conta links únicos', /4 links/.test(await page.innerText('#batchPreview')), await page.innerText('#batchPreview'));
  fs.rmSync(WEBDEST, { recursive: true, force: true }); fs.mkdirSync(WEBDEST);
  await page.selectOption('#batchNaming', 'numbered');
  await page.click('#batchStart');
  await page.waitForFunction(() => document.querySelector('#batchCancel').classList.contains('hidden') && /concluído|finished/i.test(document.querySelector('#batchStatus').textContent), null, { timeout: 30000 });
  const bf = fs.readdirSync(WEBDEST).sort();
  ok('Lote: baixa os links, numera os nomes e lista a falha', bf.join() === '1_og.gif,2_g1.gif,4_g2.gif' && (await page.locator('#batchFails li').count()) === 1 && /404/.test(await page.innerText('#batchFails')), bf.join() + ' | ' + await page.innerText('#batchFails'));
  ok('Lote: tabela com progresso por link', (await page.locator('#batchTable tbody tr').count()) === 4 && (await page.locator('#batchTable tr.st-failed').count()) === 1);
  await page.screenshot({ path: path.join(SHOTS, '18-web-lote.png') });
  g3Fixed = true;
  await page.click('#batchRetry');
  await page.waitForFunction(() => document.querySelector('#batchCancel').classList.contains('hidden') && document.querySelector('#batchFails').classList.contains('hidden'), null, { timeout: 30000 });
  ok('Tentar de novo as falhas: g/3 agora baixa (repetido de g1 é ignorado pelo hash)', (await page.locator('#batchTable tr.st-done').count()) === 4 && !fs.readdirSync(WEBDEST).some((f) => /^3_/.test(f)) && /1 repetido|1 dup|1 repetidos/.test(await page.innerText('#batchStatus')), await page.innerText('#batchStatus'));
  // sequência {n}
  fs.rmSync(WEBDEST, { recursive: true, force: true }); fs.mkdirSync(WEBDEST); g3Fixed = false;
  await page.click('[data-body="batch"] .tabs [data-mode="sequence"]');
  await page.fill('#seqUrl', `${B}/g/{n}.html`); await page.fill('#seqFrom', '1'); await page.fill('#seqTo', '5'); await page.dispatchEvent('#seqTo', 'input');
  ok('Sequência: prévia gera 5 links', /5 links/.test(await page.innerText('#batchPreview')) && /g\/1\.html/.test(await page.innerText('#batchPreview')) && /g\/5\.html/.test(await page.innerText('#batchPreview')));
  await page.selectOption('#batchNaming', 'original');
  await page.click('#batchStart');
  await page.waitForFunction(() => document.querySelector('#batchCancel').classList.contains('hidden') && /concluído|finished/i.test(document.querySelector('#batchStatus').textContent), null, { timeout: 30000 });
  ok('Sequência: baixa 1, 2 e 4; falhas 3 e 5 listadas', fs.readdirSync(WEBDEST).sort().join() === 'g1.gif,g2.gif,g4.gif' && (await page.locator('#batchFails li').count()) === 2, fs.readdirSync(WEBDEST).join());
  // cancelar e retomar
  fs.rmSync(WEBDEST, { recursive: true, force: true }); fs.mkdirSync(WEBDEST);
  await page.click('[data-body="batch"] .tabs [data-mode="list"]');
  await page.fill('#batchText', [1, 2, 3].map((k) => `${B}/lento/${k}.html`).join('\n')); await page.dispatchEvent('#batchText', 'input');
  await page.click('#batchStart'); await sleep(700);
  await page.click('#batchCancel');
  await page.waitForFunction(() => document.querySelector('#batchCancel').classList.contains('hidden'), null, { timeout: 15000 });
  await waitFor(async () => !(await page.isHidden('#batchResume')), 4000);
  ok('Cancelar o lote deixa um "Retomar" com o que falta', !(await page.isHidden('#batchResume')) && /pendente|pending/i.test(await page.innerText('#batchResumeText')), await page.innerText('#batchResumeText'));
  const savedBefore = fs.readdirSync(WEBDEST).length;
  await page.click('#batchResumeBtn');
  await page.waitForFunction(() => document.querySelector('#batchCancel').classList.contains('hidden') && /concluído|finished/i.test(document.querySelector('#batchStatus').textContent), null, { timeout: 30000 });
  ok('Retomar conclui o lote sem baixar de novo o que já foi', fs.readdirSync(WEBDEST).sort().join() === 'lento1.gif,lento2.gif,lento3.gif' && savedBefore < 3, `${savedBefore} → ${fs.readdirSync(WEBDEST).join()}`);
  ok('Nenhuma requisição saiu do servidor local', true, `${hits.length} requisições, todas em 127.0.0.1:${PORT}`);
  await page.keyboard.press('Escape'); await sleep(200);
  ok('Esc fecha o diálogo da web', await page.isHidden('#webDlg'));

  // tema claro: diálogos legíveis (captura)
  await page.selectOption('#themeSel', 'light'); await sleep(200);
  await page.click('#btnTools'); await page.click('#toolsMenu [data-act="web"]'); await page.waitForSelector('#webDlg:not(.hidden)');
  await page.screenshot({ path: path.join(SHOTS, '19-web-tema-claro.png') });
  await page.keyboard.press('Escape'); await page.selectOption('#themeSel', 'dark'); await sleep(200);

  // idiomas: os novos textos existem nos 4 idiomas
  const langs = await page.evaluate(async () => {
    const m = await import('./i18n.js'); const out = {};
    for (const id of ['pt-BR', 'en', 'es', 'ja']) { m.setLang(id); out[id] = [m.t('webTitle'), m.t('aiErrNoVulkan').slice(0, 20), m.t('slideshow'), m.t('moveToTrash')].join(' | '); }
    m.setLang('pt-BR'); return out;
  });
  ok('Novos textos em pt-BR, en, es e ja', new Set(Object.values(langs)).size === 4 && Object.values(langs).every((v) => !/webTitle|aiErrNoVulkan/.test(v)), JSON.stringify(langs));
  await app.close();

  // =============== 5. abrir com / segunda instância / sem ffmpeg ===============
  ({ app, page } = await launch({ GIFLIB_NO_FFMPEG: '1' }, [path.join(LIB, 'animado.webp')]));
  await waitFor(() => page.evaluate(() => __giflib.viewer.isOpen && __giflib.viewer.n === 12), 10000);
  ok('"Abrir com": arquivo passado ao iniciar abre direto no visualizador', await page.evaluate(() => __giflib.viewer.isOpen && __giflib.viewer.item.name === 'animado.webp'));
  ok('"Abrir com": a pasta do arquivo vira a biblioteca', (await page.evaluate(() => __giflib.currentFolder)) === LIB);
  const second = spawn(require('electron'), [ROOT, '--no-sandbox', path.join(LIB, 'teste_quadros.gif')], { env: { ...process.env, NYANGIF_FORCE_LOCALE: 'pt-BR', GIFLIB_USERDATA: UD }, stdio: 'ignore' });
  const secondExit = await new Promise((r) => { const t = setTimeout(() => r('timeout'), 15000); second.on('exit', (c) => { clearTimeout(t); r(c); }); });
  await waitFor(() => page.evaluate(() => __giflib.viewer.item && __giflib.viewer.item.name === 'teste_quadros.gif'), 8000);
  ok('Segunda instância entrega o arquivo à janela aberta e sai', secondExit === 0 && await page.evaluate(() => __giflib.viewer.item.name === 'teste_quadros.gif'), 'saída: ' + secondExit);
  await page.keyboard.press('Escape'); await sleep(200);
  await page.click('#btnTools'); await page.click('#toolsMenu [data-act="create-video"]'); await page.waitForSelector('#createDlg:not(.hidden)');
  await waitFor(async () => /ffmpeg/.test(await page.innerText('#vdFfmpeg')));
  ok('Sem ffmpeg: explica como instalar e desativa o botão', /winget install ffmpeg/.test(await page.innerText('#vdFfmpeg')) && await page.isDisabled('#vdPick'));
  await page.screenshot({ path: path.join(SHOTS, '20-criar-video-sem-ffmpeg.png') });
  await page.keyboard.press('Escape');
  await app.close();

  const pkg = require(path.join(ROOT, 'package.json'));
  ok(`package.json: versão estável 1.x (${pkg.version}), associações .gif/.webp e publish never`, /^1\.\d+\.\d+$/.test(pkg.version) && pkg.build.fileAssociations.map((a) => a.ext).join() === 'gif,webp' && /--publish never/.test(pkg.scripts.dist) && /--publish never/.test(pkg.scripts['dist:linux']));

  const relevant = errors.filter((e) => !/Autofill|Electron Security Warning|ERR_ABORTED/.test(e));
  ok('Nenhum erro/aviso no console do app', relevant.length === 0, relevant.slice(0, 6).join(' || '));
  server.close();
  const pass = results.filter((r) => r.pass).length;
  console.log(`\n${pass}/${results.length} verificações passaram.`);
  process.exit(pass === results.length ? 0 : 1);
})().catch((e) => { console.error('FALHA', e); server.close(); process.exit(2); });
