/*
 * NyanGIF 0.3.1 — testes do painel "Melhorar": defesa contra placas que devolvem imagem errada (injeção de defeitos
 * com binários FALSOS que imitam o ncnn-vulkan), teste de placa, normalização dos PNGs, alfa, e os métodos sem IA.
 *   DISPLAY=:97 node tests/e2e-enhance.js
 * Nada é baixado: os binários falsos (tests/fixtures/fake-ncnn.js) entram por GIFLIB_AI_FAKE_DIR.
 */
const { _electron } = require('playwright-core');
const path = require('path'), fs = require('fs'), os = require('os'), { execSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const TMP = '/tmp/nyangif-e2e-enh';
const LIB = path.join(TMP, 'biblioteca'), OUT = path.join(TMP, 'saida'), FAKE = path.join(TMP, 'fake'), FLOG = path.join(TMP, 'fake.log');
const SHOTS = path.join(ROOT, 'screenshots');
fs.rmSync(TMP, { recursive: true, force: true });
for (const d of [LIB, OUT, FAKE]) fs.mkdirSync(d, { recursive: true });
for (const t of ['rife', 'realesrgan', 'realcugan', 'waifu2x']) fs.symlinkSync(path.join(ROOT, 'tests', 'fixtures', 'fake-ncnn.js'), path.join(FAKE, `${t}-ncnn-vulkan`));
for (const m of ['rife-v4.6', 'rife-v4', 'rife-anime', 'models', 'models-se', 'models-cunet']) fs.mkdirSync(path.join(FAKE, m)); // pastas de modelo (o binário falso não as lê)

const results = [], errors = [];
const ok = (name, cond, extra = '') => { results.push({ name, pass: !!cond }); console.log(`${cond ? '✔' : '✘'} ${name}${extra ? ' — ' + extra : ''}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const py = (code) => execSync(`python3 - <<'PY'\n${code}\nPY`).toString().trim();
const waitFor = async (fn, ms = 8000, step = 150) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { try { const v = await fn(); if (v) return v; } catch {} await sleep(step); } return null; };
const info = (f) => JSON.parse(py(`
import json
from PIL import Image
im = Image.open(${JSON.stringify(f)})
d = []
for i in range(getattr(im, 'n_frames', 1)):
    im.seek(i); im.load(); d.append(im.info.get('duration', 0))
print(json.dumps({'format': im.format, 'w': im.size[0], 'h': im.size[1], 'n': getattr(im, 'n_frames', 1), 'durs': d}))`));
// execuções com quadros (as que só listam as placas usam uma pasta de entrada vazia e ficam de fora)
const fakeLog = () => (fs.existsSync(FLOG) ? fs.readFileSync(FLOG, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)).filter((e) => e.w) : []);
const clearLog = () => fs.rmSync(FLOG, { force: true });
const aiTemps = () => fs.readdirSync(os.tmpdir()).filter((f) => f.startsWith('nyangif-ai-'));
const argOf = (e, k) => { const i = e.args.indexOf(k); return i < 0 ? null : e.args[i + 1]; };

py(`
from PIL import Image, ImageDraw
lib = ${JSON.stringify(LIB)}
fr = []
for i in range(12):
    im = Image.new('RGB', (96, 64), (20, 20, 60)); d = ImageDraw.Draw(im)
    x = 4 + i * 7; d.rectangle([x, 20, x + 16, 40], fill=(255, 80, 200)); d.rectangle([0, 50, 95, 63], fill=(40, 200, 90))
    fr.append(im)
fr[0].save(lib + '/a-quadrado.gif', save_all=True, append_images=fr[1:], duration=100, loop=0)
# transparente: fundo transparente, quadrado amarelo andando
tr = []
for i in range(6):
    im = Image.new('RGBA', (64, 48), (0, 0, 0, 0)); d = ImageDraw.Draw(im)
    d.rectangle([8 + i * 6, 12, 24 + i * 6, 32], fill=(250, 220, 30, 255))
    tr.append(im)
tr[0].save(lib + '/b-transparente.gif', save_all=True, append_images=tr[1:], duration=120, loop=0, disposal=2, transparency=0)
# tons de cinza (paleta só com cinzas)
gr = []
for i in range(4):
    im = Image.new('L', (48, 32), 30 + i * 40); d = ImageDraw.Draw(im); d.ellipse([10, 6, 30, 26], fill=230)
    gr.append(im.convert('P'))
gr[0].save(lib + '/c-cinza.gif', save_all=True, append_images=gr[1:], duration=100, loop=0)
# maior, para cancelar um método sem IA no meio
big = []
for i in range(60):
    im = Image.new('RGB', (400, 300), (i * 4 % 255, 60, 120)); d = ImageDraw.Draw(im); d.ellipse([i * 5, 50, i * 5 + 80, 130], fill=(255, 255, 0))
    big.append(im)
big[0].save(lib + '/d-grande.gif', save_all=True, append_images=big[1:], duration=50, loop=0)
# pixel art 8x8
pa = Image.new('RGB', (8, 8), (255, 255, 255)); d = ImageDraw.Draw(pa)
for k in range(8): pa.putpixel((k, k), (0, 0, 0))
pa2 = pa.copy(); pa2.putpixel((0, 7), (255, 0, 0))
pa.save(lib + '/e-pixel.gif', save_all=True, append_images=[pa2], duration=200, loop=0)
`);

async function closeApp(app) {
  // espera o processo encerrar de verdade antes de abrir a próxima instância (evita disputa por perfil/tela)
  const proc = app.process();
  const exited = new Promise((r) => { if (proc.exitCode !== null || proc.signalCode !== null) r(); else proc.once('exit', r); });
  await app.close().catch(() => {});
  await Promise.race([exited, new Promise((r) => setTimeout(r, 15000))]);
}
async function launch(env = {}, ud = 'ud') {
  const app = await _electron.launch({ executablePath: require('electron'), args: [ROOT, '--no-sandbox'], env: { ...process.env, NYANGIF_FORCE_LOCALE: 'pt-BR', GIFLIB_USERDATA: path.join(TMP, ud), GIFLIB_NO_DIALOGS: '1', GIFLIB_AI_FAKE_DIR: FAKE, FAKE_NCNN_LOG: FLOG, ...env } });
  app.process().stderr.on('data', (d) => { const s = String(d); if (/error/i.test(s) && !/dbus|gles|viz|gpu|vaapi|egl|gbm|DevTools|angle|libva|XGetWindowAttributes|x11_software_bitmap|vulkan|vk|mesa|lavapipe/i.test(s)) errors.push('[main] ' + s.trim()); });
  const page = await app.firstWindow();
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`[${m.type()}] ${m.text()}`); });
  page.on('pageerror', (e) => errors.push('[pageerror] ' + e.message));
  await page.waitForFunction(() => !!window.__giflib);
  await app.evaluate(({ dialog }, v) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [v] }); }, LIB);
  await page.click('#btnSelect'); await page.waitForSelector('.tile img');
  await page.waitForFunction(() => __giflib.lib.items.length >= 5);
  return { app, page };
}
async function openFile(page, name) {
  await page.evaluate((nm) => { const it = __giflib.lib.items; __giflib.viewer.open(it, it.findIndex((x) => x.name === nm)); }, name);
  await page.waitForFunction((nm) => __giflib.viewer.item && __giflib.viewer.item.name === nm && __giflib.viewer.n > 0, name);
  if (await page.isHidden('#aiDlg')) { await page.click('#vAi'); await page.waitForSelector('#aiDlg:not(.hidden)'); }
  await page.waitForFunction(() => !!__giflib.aiUI.status);
}
const pick = async (page, tool) => { await page.check(`input[name="aiTool"][value="${tool}"]`); };
const status = (page) => page.innerText('#aiStatus');
async function runAndWait(page, ms = 120000) {
  await page.evaluate(() => { document.querySelector('#aiStatus').textContent = ''; });
  await page.click('#aiGo');
  await page.waitForFunction(() => !__giflib.aiUI.busy && document.querySelector('#aiStatus').textContent !== '', null, { timeout: ms });
}
const stubSave = (app, file) => app.evaluate(({ dialog }, f) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath: f }); }, file);
async function saveAs(app, page, file) { await stubSave(app, file); await page.click('#aiSave'); return waitFor(() => fs.existsSync(file) && fs.statSync(file).size > 0, 10000); }
async function closeDlg(page) { if (await page.isVisible('#aiDlg')) { await page.keyboard.press('Escape'); await sleep(250); } }
const testsFile = (ud = 'ud') => { try { return JSON.parse(fs.readFileSync(path.join(TMP, ud, 'ai-gpu-tests.json'), 'utf8')); } catch { return {}; } };

(async () => {
  const INTEL = 'Intel(R) UHD Graphics 620', NV = 'NVIDIA GeForce MX150';

  // ---------- 1. Intel cinza: escada GPU -> blocos menores -> CPU (Real-CUGAN) ----------
  let { app, page } = await launch({ FAKE_NCNN_MODE: 'gray', FAKE_NCNN_DEVICES: INTEL }, 'ud1');
  await openFile(page, 'a-quadrado.gif'); await pick(page, 'realcugan');
  await waitFor(async () => (await page.$$eval('#aiDevice option', (o) => o.map((x) => x.textContent))).includes(INTEL), 5000);
  const opts = await page.$$eval('#aiDevice option', (o) => o.map((x) => x.textContent));
  ok('Lista de placas mostra Automático, a placa detectada pelo nome e Processador', opts[0] === 'Automático' && opts.includes(INTEL) && opts[opts.length - 1] === 'Processador (CPU)', opts.join(' | '));
  clearLog();
  await page.selectOption('#aiCuganScale', '2'); await page.selectOption('#aiFormat', 'gif');
  let retryToast = false; const probe1 = setInterval(async () => { try { if (/Testando a placa/.test(await status(page))) retryToast = true; } catch {} }, 60);
  await runAndWait(page); clearInterval(probe1);
  let log = fakeLog();
  const seq = log.map((e) => `${argOf(e, '-g')}${argOf(e, '-t') ? '/t' + argOf(e, '-t') : ''}`).filter((x) => x !== 'null');
  ok('Autoteste detecta o preto e branco e segue a escada: placa → blocos menores → processador', seq[0] === '0' && seq[1] === '0/t64' && seq.slice(2).every((x) => x === '-1'), seq.join(' → '));
  ok('Status mostra "Testando a placa" durante o autoteste', retryToast);
  ok('Resultado sai pelo processador e é avisado', await page.isVisible('#aiResult') && /CPU/.test(await page.innerText('#aiResultInfo')) && /192×128, 12 quadros/.test(await page.innerText('#aiResultInfo')), await page.innerText('#aiResultInfo'));
  const outC = path.join(OUT, 'cugan-cpu.gif'); await saveAs(app, page, outC);
  const colorful = py(`
from PIL import Image
im = Image.open(${JSON.stringify(outC)}).convert('RGB'); px = im.getpixel((100, 110)); print(max(px) - min(px))`);
  ok('Resultado salvo tem cor (não ficou cinza)', +colorful > 60, 'croma=' + colorful);
  const cache1 = testsFile('ud1'); const keys1 = Object.keys(cache1);
  ok('Resultado do autoteste fica guardado por ferramenta, modelo, placa, driver e configuração', keys1.some((k) => k.includes(INTEL) && /g0\|t0/.test(k) && cache1[k].reason === 'CINZA') && keys1.some((k) => k.includes('|CPU|cpu|') && cache1[k].ok), keys1.join(' ; '));
  // segunda vez: usa o cache (não testa de novo a placa ruim)
  clearLog(); await openFile(page, 'a-quadrado.gif'); await pick(page, 'realcugan');
  await runAndWait(page);
  log = fakeLog();
  ok('Segunda execução usa o cache: não repete o autoteste nem a placa ruim', log.length === 1 && argOf(log[0], '-g') === '-1' && log[0].w === 96, JSON.stringify(log.map((e) => [argOf(e, '-g'), e.w])));
  await page.click('#aiDiscard');

  // ---------- 2. Testar placa (botão) ----------
  await page.click('#aiTestGpu');
  await page.waitForFunction(() => /Será usado|Nenhuma configuração/.test(document.querySelector('#aiTestResult').textContent), null, { timeout: 30000 });
  const tr = await page.innerText('#aiTestResult');
  ok('"Testar placa" mostra o resultado de cada configuração e qual será usada', /✘ Intel\(R\) UHD Graphics 620: saiu em preto e branco/.test(tr) && /✔ Processador \(CPU\): OK/.test(tr) && /Será usado: Processador \(CPU\)/.test(tr), tr.replace(/\n/g, ' / '));
  await page.screenshot({ path: path.join(SHOTS, '22-melhorar-testar-placa.png') });
  // escolher a placa explicitamente e Real-ESRGAN (sem modo CPU): mensagem clara
  await pick(page, 'realesrgan'); await page.selectOption('#aiDevice', 'gpu:' + INTEL);
  await runAndWait(page);
  const st2 = await status(page);
  ok('Real-ESRGAN numa placa que só devolve cinza: mensagem clara sugerindo driver e alternativas', /defeito/.test(st2) && /driver/.test(st2) && /Real-CUGAN/.test(st2), st2);
  const cpuDisabled = await page.$eval('#aiDevice option[value="cpu"]', (o) => o.disabled);
  ok('Real-ESRGAN: opção Processador fica desativada (o binário não tem modo CPU)', cpuDisabled);
  const settingsDev = await page.evaluate(() => __giflib.settings.enhance && __giflib.settings.enhance.device);
  ok('Escolha de placa é lembrada nas configurações', settingsDev === 'gpu:' + INTEL, String(settingsDev));
  await page.selectOption('#aiDevice', 'auto');
  await closeDlg(page); await closeApp(app);

  // ---------- 3. Notebook híbrido: Intel ruim + NVIDIA boa -> NVIDIA (placa dedicada primeiro) ----------
  ({ app, page } = await launch({ FAKE_NCNN_MODE: 'gray', FAKE_NCNN_DEVICES: `${INTEL}|${NV}` }, 'ud3'));
  await openFile(page, 'a-quadrado.gif'); await pick(page, 'realesrgan'); await page.selectOption('#aiModel', 'anime'); await page.selectOption('#aiScale', '2');
  clearLog(); await runAndWait(page);
  log = fakeLog();
  ok('Híbrido: automático usa a placa dedicada (-g 1) e não a integrada', log.length >= 2 && log.every((e) => argOf(e, '-g') === '1') && new RegExp(NV).test(await page.innerText('#aiResultInfo')), JSON.stringify(log.map((e) => argOf(e, '-g'))) + ' ' + await page.innerText('#aiResultInfo'));
  // dedicada ruim, integrada boa -> cai para a outra placa
  await closeDlg(page); await closeApp(app);
  ({ app, page } = await launch({ FAKE_NCNN_MODE: 'distort', FAKE_NCNN_BAD: 'NVIDIA', FAKE_NCNN_DEVICES: `${INTEL}|${NV}` }, 'ud3b'));
  await openFile(page, 'a-quadrado.gif'); await pick(page, 'waifu2x');
  clearLog(); await runAndWait(page);
  log = fakeLog(); const g3 = log.map((e) => argOf(e, '-g') + (argOf(e, '-t') ? '/t' : ''));
  ok('Placa que distorce é trocada pela outra placa (-g 1 → -g 0)', g3[0] === '1' && g3[1] === '1/t' && g3.slice(2).every((x) => x === '0') && /Intel/.test(await page.innerText('#aiResultInfo')) && /alternativa/.test(await page.innerText('#aiResultInfo')), g3.join(' → ') + ' | ' + await page.innerText('#aiResultInfo'));
  await closeDlg(page); await closeApp(app);

  // ---------- 4. TDR: autoteste passa, saída do trabalho vem preta -> verificação refaz com blocos menores ----------
  ({ app, page } = await launch({ FAKE_NCNN_MODE: 'tdr', FAKE_NCNN_DEVICES: INTEL }, 'ud4'));
  await openFile(page, 'a-quadrado.gif'); await pick(page, 'realesrgan'); await page.selectOption('#aiModel', 'anime'); await page.selectOption('#aiScale', '2');
  clearLog(); let sawRetry = false;
  const probe4 = setInterval(async () => { try { if (/tentando outra configuração/.test(await page.innerText('#toast'))) sawRetry = true; } catch {} }, 60);
  await runAndWait(page); clearInterval(probe4);
  log = fakeLog(); const s4 = log.map((e) => `${e.w}${argOf(e, '-t') ? '/t' + argOf(e, '-t') : ''}`);
  ok('Saída preta detectada na verificação e refeita com blocos menores (-t 64 -j 1:1:1)', s4.join(',') === '64,96,64/t64,96/t64' && log.slice(-1)[0].args.includes('1:1:1'), s4.join(' → '));
  ok('Aviso de nova tentativa e resultado marcado com blocos menores', sawRetry && /blocos menores/.test(await page.innerText('#aiResultInfo')), await page.innerText('#aiResultInfo'));
  const c4 = testsFile('ud4');
  ok('Configuração que falhou na verificação vai para o cache como ruim', Object.entries(c4).some(([k, v]) => /g0\|t0/.test(k) && v.ok === false && v.reason === 'VAZIO'), JSON.stringify(c4));
  await closeDlg(page); await closeApp(app);

  // ---------- 5. Tudo ruim, inclusive CPU; RIFE cinza nos quadros novos ----------
  ({ app, page } = await launch({ FAKE_NCNN_MODE: 'gray', FAKE_NCNN_BAD: 'Intel|CPU', FAKE_NCNN_DEVICES: INTEL }, 'ud5'));
  await openFile(page, 'a-quadrado.gif'); await pick(page, 'rife'); await page.selectOption('#aiFactor', '2');
  await runAndWait(page);
  ok('Nenhuma configuração boa: erro claro, sem resultado com defeito', /defeito/.test(await status(page)) && await page.isHidden('#aiResult'), await status(page));
  ok('Sem temporários de IA sobrando', !!(await waitFor(() => aiTemps().length === 0, 5000)), aiTemps().join(','));
  await closeDlg(page); await closeApp(app);
  ({ app, page } = await launch({ FAKE_NCNN_MODE: 'gray', FAKE_NCNN_DEVICES: INTEL }, 'ud5b'));
  await openFile(page, 'a-quadrado.gif'); await pick(page, 'rife'); await page.selectOption('#aiFactor', '2');
  clearLog(); await runAndWait(page);
  ok('RIFE: quadros intermediários cinza na placa → refeito no processador', /CPU/.test(await page.innerText('#aiResultInfo')) && /24 quadros/.test(await page.innerText('#aiResultInfo')), await page.innerText('#aiResultInfo'));
  await pick(page, 'rife'); await page.selectOption('#aiRifeModel', 'rife-anime'); await page.selectOption('#aiFactor', '4');
  clearLog(); await runAndWait(page);
  log = fakeLog().filter((e) => e.w === 96);
  ok('RIFE anime 4×: duas passadas de 2× (o modelo só dobra) → 48 quadros', /48 quadros/.test(await page.innerText('#aiResultInfo')) && log.length === 2 && log.every((e) => !e.args.includes('-n')), await page.innerText('#aiResultInfo') + ' ' + log.length);
  await page.selectOption('#aiRifeModel', 'rife-v4.6');
  await closeDlg(page); await closeApp(app);

  // ---------- 6. Sem Vulkan + preferência "Processador" ----------
  ({ app, page } = await launch({ FAKE_NCNN_MODE: 'novk', FAKE_NCNN_DEVICES: INTEL }, 'ud6'));
  await openFile(page, 'a-quadrado.gif'); await pick(page, 'realesrgan');
  await runAndWait(page);
  ok('Sem Vulkan: Real-ESRGAN explica driver e alternativas', /Vulkan/.test(await status(page)) && /driver/.test(await status(page)) && /Real-CUGAN/.test(await status(page)), await status(page));
  await pick(page, 'realcugan'); await page.selectOption('#aiDevice', 'cpu');
  clearLog(); await runAndWait(page);
  log = fakeLog();
  ok('Preferência "Processador (CPU)": só roda com -g -1', log.length >= 1 && log.filter((e) => argOf(e, '-g') !== null).every((e) => argOf(e, '-g') === '-1') && /CPU/.test(await page.innerText('#aiResultInfo')), JSON.stringify(log.map((e) => argOf(e, '-g'))));
  await page.selectOption('#aiDevice', 'auto');
  await closeDlg(page); await closeApp(app);

  // ---------- 7. PNG 8 bits RGB/RGBA, alfa consistente ----------
  ({ app, page } = await launch({ FAKE_NCNN_MODE: 'ok', FAKE_NCNN_DEVICES: INTEL }, 'ud7'));
  await openFile(page, 'c-cinza.gif'); await pick(page, 'realcugan'); clearLog(); await runAndWait(page);
  log = fakeLog().filter((e) => e.w === 48);
  ok('GIF em tons de cinza chega ao binário como PNG 8 bits RGB (não cinza/paleta)', log.length && log.every((e) => e.ct === 2 && e.depth === 8), JSON.stringify(log.map((e) => [e.ct, e.depth])));
  await page.click('#aiDiscard');
  await openFile(page, 'b-transparente.gif'); await pick(page, 'realcugan'); clearLog(); await runAndWait(page);
  log = fakeLog().filter((e) => e.w === 64 && e.h === 48 && e.tool === 'realcugan' && !argOf(e, '-t') && argOf(e, '-g') !== null);
  const jobRuns = fakeLog().filter((e) => e.w === 64 && e.h === 48);
  ok('Animação com transparência: ampliador recebe RGBA 8 bits em todos os quadros', jobRuns.some((e) => e.ct === 6 && e.depth === 8), JSON.stringify(jobRuns.map((e) => [e.ct, e.depth])));
  const outT = path.join(OUT, 'transp-cugan.gif'); await saveAs(app, page, outT);
  const aT = py(`
from PIL import Image
im = Image.open(${JSON.stringify(outT)}); im.seek(0); im = im.convert('RGBA')
print(im.getpixel((2, 2))[3], im.getpixel((30, 40))[3])`);
  ok('Ampliado mantém a transparência (canto transparente, quadrado opaco)', aT === '0 255', aT);
  await openFile(page, 'b-transparente.gif'); await pick(page, 'rife'); await page.selectOption('#aiFactor', '2'); clearLog(); await runAndWait(page);
  log = fakeLog().filter((e) => e.tool === 'rife' && e.w === 64);
  ok('RIFE recebe RGB 8 bits (alfa reaplicado depois)', log.length && log.every((e) => e.ct === 2 && e.depth === 8), JSON.stringify(log.map((e) => e.ct)));
  const outR = path.join(OUT, 'transp-rife.gif'); await saveAs(app, page, outR);
  const aR = py(`
from PIL import Image
im = Image.open(${JSON.stringify(outR)}); n = im.n_frames; im.seek(1); im = im.convert('RGBA')
print(n, im.getpixel((2, 2))[3], im.getpixel((60, 45))[3])`);
  ok('RIFE em GIF transparente: 12 quadros e fundo continua transparente', aR === '12 0 0', aR);
  await closeDlg(page); await closeApp(app);

  // ---------- 8. Métodos sem IA ----------
  ({ app, page } = await launch({}, 'ud8'));
  await openFile(page, 'a-quadrado.gif');
  const methods = [
    ['resize', async () => { await page.selectOption('#enhKernel', 'lanczos'); await page.selectOption('#enhResizeScale', '2'); }, { w: 192, h: 128, n: 12, dur: 100 }],
    ['resize', async () => { await page.selectOption('#enhKernel', 'bicubic'); await page.selectOption('#enhResizeScale', '1.5'); }, { w: 144, h: 96, n: 12, dur: 100 }],
    ['sharpen', async () => page.selectOption('#enhSharpenLevel', 'strong'), { w: 96, h: 64, n: 12, dur: 100 }],
    ['denoise', async () => page.selectOption('#enhDenoiseLevel', 'medium'), { w: 96, h: 64, n: 12, dur: 100 }],
    ['deband', async () => page.selectOption('#enhDebandLevel', 'strong'), { w: 96, h: 64, n: 12, dur: 100 }],
    ['blend', async () => page.selectOption('#enhBlendFactor', '2'), { w: 96, h: 64, n: 24, dur: 50 }],
    ['blend', async () => page.selectOption('#enhBlendFactor', '4'), { w: 96, h: 64, n: 48, dur: [30, 20, 30, 20] }],
    ['mi', async () => page.selectOption('#enhMiFactor', '2'), { w: 96, h: 64, n: 24, dur: 50 }],
  ];
  for (const [m, setup, want] of methods) {
    await pick(page, m); await setup(); await page.selectOption('#aiFormat', 'gif');
    await runAndWait(page);
    const f = path.join(OUT, `${m}-${want.w}-${want.n}.gif`); await saveAs(app, page, f);
    const i = info(f);
    const durOk = Array.isArray(want.dur) ? i.durs.every((d, k) => d === want.dur[k % want.dur.length]) && i.durs.reduce((a, b) => a + b, 0) === 1200 : i.durs.every((d) => d === want.dur);
    ok(`Sem IA "${m}": ${want.w}×${want.h}, ${want.n} quadros de ${want.dur} ms (duração total mantida)`, i.w === want.w && i.h === want.h && i.n === want.n && durOk, JSON.stringify(i));
    await openFile(page, 'a-quadrado.gif');
  }
  // interpolação por mistura: o quadro novo fica entre os dois
  const mixPx = py(`
from PIL import Image
im = Image.open(${JSON.stringify(path.join(OUT, 'blend-96-24.gif'))}); im.seek(1); im = im.convert('RGB'); print(im.getpixel((6, 30))[0])`);
  ok('Mistura: quadro intermediário é a média dos vizinhos', +mixPx > 90 && +mixPx < 190, 'R=' + mixPx);
  // pixel art
  await openFile(page, 'e-pixel.gif'); await pick(page, 'pixel'); await page.selectOption('#enhPixelFactor', '3');
  await runAndWait(page); const fp = path.join(OUT, 'pixel3.gif'); await saveAs(app, page, fp);
  const pi = info(fp);
  const pxv = py(`
from PIL import Image
im = Image.open(${JSON.stringify(fp)}).convert('RGB')
cols = im.getcolors(4096); print(len(cols), im.getpixel((4, 4)), im.getpixel((0, 23)))`);
  ok('Pixel art 3×: 24×24, sem cores novas (bordas nítidas, sem borrão)', pi.w === 24 && pi.h === 24 && /^2 /.test(pxv), JSON.stringify(pi) + ' ' + pxv);
  // WebP
  await openFile(page, 'a-quadrado.gif'); await pick(page, 'denoise'); await page.selectOption('#aiFormat', 'webp');
  await runAndWait(page); const fw = path.join(OUT, 'denoise.webp'); await saveAs(app, page, fw);
  const iw = info(fw);
  ok('Sem IA também salva WebP animado', iw.format === 'WEBP' && iw.n === 12 && iw.durs.every((d) => d === 100), JSON.stringify(iw));
  await page.screenshot({ path: path.join(SHOTS, '23-melhorar-sem-ia.png') }).catch(() => {});
  // cancelar no meio
  await openFile(page, 'd-grande.gif'); await pick(page, 'denoise'); await page.selectOption('#enhDenoiseLevel', 'strong'); await page.selectOption('#aiFormat', 'gif');
  await page.click('#aiGo');
  await waitFor(async () => /Processando quadro [3-9]/.test(await status(page)), 30000, 50);
  await page.click('#aiCancel');
  await page.waitForFunction(() => !__giflib.aiUI.busy, null, { timeout: 30000 });
  ok('Cancelar um método sem IA interrompe e informa', /cancelad/i.test(await status(page)) && await page.isHidden('#aiResult'), await status(page));
  // muito grande: recusa antes de começar
  await pick(page, 'resize'); await page.selectOption('#enhResizeScale', '4'); await page.evaluate(() => { __giflib.viewer.w = 1200; __giflib.viewer.h = 1200; });
  await page.click('#aiGo'); await sleep(300);
  ok('Resultado grande demais é recusado com mensagem', /grande demais/.test(await status(page)), await status(page));
  await closeDlg(page); await closeApp(app);

  // ---------- 9. sem ffmpeg ----------
  ({ app, page } = await launch({ GIFLIB_NO_FFMPEG: '1' }, 'ud9'));
  await openFile(page, 'a-quadrado.gif'); await pick(page, 'mi');
  ok('Sem ffmpeg: interpolação por movimento fica indisponível com link de download', await page.isDisabled('#aiGo') && /ffmpeg\.org/.test(await page.innerText('#aiInstall')), await page.innerText('#aiInstall'));
  // idiomas
  for (const [lang, word] of [['en', 'Enhance'], ['es', 'Mejorar'], ['ja', '高画質化']]) {
    await page.evaluate((l) => { document.querySelector('#langSel').value = l; document.querySelector('#langSel').dispatchEvent(new Event('change')); }, lang).catch(() => {});
    await sleep(200);
    const h = await page.innerText('#aiDlg h2');
    ok(`Painel traduzido (${lang})`, h === word, h);
  }
  await page.evaluate(() => { document.querySelector('#langSel').value = 'pt-BR'; document.querySelector('#langSel').dispatchEvent(new Event('change')); }).catch(() => {});
  await closeDlg(page); await closeApp(app);

  ok('Nenhum erro no console do app', errors.length === 0, errors.slice(0, 3).join(' | '));
  const passed = results.filter((r) => r.pass).length;
  console.log(`\n${passed}/${results.length} verificações passaram.`);
  process.exit(passed === results.length ? 0 : 1);
})().catch((e) => { console.error('FALHA', e); process.exit(1); });
