/*
 * Testes ponta a ponta das ferramentas de IA (RIFE, Real-ESRGAN, waifu2x) — Playwright + Electron.
 *   DISPLAY=:97 node tests/e2e-ai.js
 * Os pacotes oficiais são servidos por um servidor HTTP LOCAL (GIFLIB_AI_MIRROR) a partir de uma cópia já baixada
 * dos releases do GitHub (padrão: /workspace/nyangif-ai-cache, ou GIFLIB_AI_CACHE). O app confere tamanho e SHA-256
 * contra os valores fixos do código, então o teste exercita exatamente a mesma verificação do download real.
 * A GPU vem do lavapipe (Vulkan por software, mesa); GIFLIB_AI_NO_GPU simula uma máquina sem Vulkan.
 */
const { _electron } = require('playwright-core');
const http = require('http'), path = require('path'), fs = require('fs'), os = require('os'), { execSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const CACHE = process.env.GIFLIB_AI_CACHE || '/workspace/nyangif-ai-cache';
const TMP = '/tmp/nyangif-e2e-ai';
const UD = path.join(TMP, 'userdata'), LIB = path.join(TMP, 'biblioteca'), OUT = path.join(TMP, 'saida');
const SHOTS = path.join(ROOT, 'screenshots');
if (!fs.existsSync(CACHE)) { console.log(`(pulado) sem cópia local dos pacotes de IA em ${CACHE}`); process.exit(0); }
fs.rmSync(TMP, { recursive: true, force: true });
for (const d of [UD, LIB, OUT]) fs.mkdirSync(d, { recursive: true });

const results = [], errors = [];
const ok = (name, cond, extra = '') => { results.push({ name, pass: !!cond }); console.log(`${cond ? '✔' : '✘'} ${name}${extra ? ' — ' + extra : ''}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const py = (code) => execSync(`python3 - <<'PY'\n${code}\nPY`).toString().trim();
const waitFor = async (fn, ms = 8000, step = 150) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { try { const v = await fn(); if (v) return v; } catch {} await sleep(step); } return null; };
const gifInfo = (f) => JSON.parse(py(`
import json
from PIL import Image
im = Image.open(${JSON.stringify(f)})
d = []
for i in range(getattr(im, 'n_frames', 1)):
    im.seek(i); im.load(); d.append(im.info.get('duration', 0))
print(json.dumps({'format': im.format, 'w': im.size[0], 'h': im.size[1], 'n': getattr(im, 'n_frames', 1), 'durs': d}))`));
const aiTemps = () => fs.readdirSync(os.tmpdir()).filter((f) => f.startsWith('nyangif-ai-'));

// GIF de teste: 12 quadros 96×64, 100 ms, um quadrado que anda (dá para ver a interpolação)
py(`
from PIL import Image, ImageDraw
fr = []
for i in range(12):
    im = Image.new('RGB', (96, 64), (20, 20, 60)); d = ImageDraw.Draw(im)
    x = 4 + i * 7; d.rectangle([x, 20, x + 16, 40], fill=(255, 80, 200))
    fr.append(im)
fr[0].save(${JSON.stringify(path.join(LIB, 'quadrado.gif'))}, save_all=True, append_images=fr[1:], duration=100, loop=0)
`);

// servidor local: /ok/<zip> = pacote oficial; /ruim/<zip> = mesmo tamanho, conteúdo diferente (falha no SHA-256)
let PORT = 0, served = [];
const server = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x'); const [, mode, name] = u.pathname.split('/');
  const f = path.join(CACHE, path.basename(name || ''));
  if (!/\.zip$/.test(f) || !fs.existsSync(f)) { res.writeHead(404); return res.end(); }
  served.push(`${mode}/${name}`);
  const size = fs.statSync(f).size;
  res.writeHead(200, { 'Content-Type': 'application/zip', 'Content-Length': size });
  if (mode === 'ruim') { // bytes trocados no meio do arquivo, tamanho idêntico
    const s = fs.createReadStream(f); let pos = 0;
    s.on('data', (c) => { if (pos <= size / 2 && pos + c.length > size / 2) { c = Buffer.from(c); c[Math.floor(size / 2 - pos)] ^= 0xff; } pos += c.length; res.write(c); });
    s.on('end', () => res.end());
  } else fs.createReadStream(f).pipe(res);
});

async function launch(env) {
  const app = await _electron.launch({ executablePath: require('electron'), args: [ROOT, '--no-sandbox'], env: { ...process.env, NYANGIF_FORCE_LOCALE: 'pt-BR', GIFLIB_USERDATA: UD, GIFLIB_NO_DIALOGS: '1', ...env } });
  app.process().stderr.on('data', (d) => { const s = String(d); if (/error/i.test(s) && !/dbus|gles|viz|gpu|vaapi|egl|gbm|DevTools|angle|libva|XGetWindowAttributes|x11_software_bitmap|vulkan|vk|mesa|lavapipe/i.test(s)) errors.push('[main] ' + s.trim()); });
  const page = await app.firstWindow();
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`[${m.type()}] ${m.text()}`); });
  page.on('pageerror', (e) => errors.push('[pageerror] ' + e.message));
  await page.waitForFunction(() => !!window.__giflib);
  await app.evaluate(({ dialog }, v) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [v] }); }, LIB);
  await page.click('#btnSelect'); await page.waitForSelector('.tile img');
  return { app, page };
}
const stubSave = (app, file) => app.evaluate(({ dialog }, f) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath: f }); }, file);
async function openAi(page) {
  await page.evaluate(() => __giflib.viewer.open(__giflib.lib.items, 0)); await page.waitForFunction(() => __giflib.viewer.n === 12);
  await page.click('#vAi'); await page.waitForSelector('#aiDlg:not(.hidden)');
  await page.waitForFunction(() => /Baixar|pronta|Pronto|Remover/i.test(document.querySelector('#aiInstall').textContent));
}
const pickTool = (page, tool) => page.check(`input[name="aiTool"][value="${tool}"]`);
const status = (page) => page.innerText('#aiStatus');
async function runAndWait(page, ms) {
  await page.evaluate(() => { document.querySelector('#aiStatus').textContent = ''; });
  await page.click('#aiGo');
  await page.waitForFunction(() => !__giflib.aiUI.busy && document.querySelector('#aiStatus').textContent !== '', null, { timeout: ms });
}

(async () => {
  await new Promise((r) => server.listen(0, '127.0.0.1', r)); PORT = server.address().port;
  const B = `http://127.0.0.1:${PORT}`;

  // ---------- 1. download com SHA-256 errado é recusado ----------
  let { app, page } = await launch({ GIFLIB_AI_MIRROR: B + '/ruim/' });
  await openAi(page); await pickTool(page, 'realesrgan');
  ok('Ferramenta não instalada mostra tamanho do download e link oficial', /Baixar agora/.test(await page.innerText('#aiInstall')) && /44\.|45\.|MB/.test(await page.innerText('#aiInstall')), await page.innerText('#aiInstall'));
  await page.click('#aiInstall button[data-act="install"]');
  await waitFor(async () => /verificação/.test(await page.innerText('#toast')), 60000);
  ok('Pacote adulterado (mesmo tamanho, SHA-256 diferente) é recusado com mensagem clara', /verificação \(tamanho\/SHA-256\)/.test(await page.innerText('#toast')), await page.innerText('#toast'));
  const st1 = await page.evaluate(() => __giflib.aiUI.status.tools.realesrgan.installed);
  ok('Nada fica instalado nem sobra .zip parcial', !st1 && !fs.existsSync(path.join(UD, 'ai-tools', 'realesrgan.zip.part')) && !fs.existsSync(path.join(UD, 'ai-tools', 'realesrgan-0.2.5.0')));
  await app.close();

  // ---------- 2. instalação verificada + Real-ESRGAN 2x (Vulkan via lavapipe) ----------
  ({ app, page } = await launch({ GIFLIB_AI_MIRROR: B + '/ok/' }));
  await openAi(page); await pickTool(page, 'realesrgan');
  await page.selectOption('#aiModel', 'anime'); await page.selectOption('#aiScale', '2'); await page.selectOption('#aiFormat', 'gif');
  let sawProgress = false;
  const probe = setInterval(async () => { try { if (/baixando|Verificando|Extraindo/i.test(await page.innerText('#aiInstall'))) sawProgress = true; } catch {} }, 100);
  await runAndWait(page, 300000); clearInterval(probe);
  const inst = await page.evaluate(() => __giflib.aiUI.status.tools.realesrgan);
  ok('"Processar" sem a ferramenta baixa, verifica e instala antes (com progresso)', inst.installed && fs.existsSync(path.join(UD, 'ai-tools', 'realesrgan-0.2.5.0', '.nyangif-ok')), `progresso visto=${sawProgress}`);
  const mark = JSON.parse(fs.readFileSync(path.join(UD, 'ai-tools', 'realesrgan-0.2.5.0', '.nyangif-ok'), 'utf8'));
  ok('Marca de instalação guarda o SHA-256 conferido', mark.sha256 === 'e5aa6eb131234b87c0c51f82b89390f5e3e642b7b70f2b9bbe95b6a285a40c96');
  ok('Real-ESRGAN 2x termina com prévia antes/depois', await page.isVisible('#aiResult') && /192×128/.test(await page.innerText('#aiResultInfo')), (await status(page)) + ' | ' + await page.innerText('#aiResultInfo'));
  await page.screenshot({ path: path.join(SHOTS, '21-ia-antes-depois.png') });
  const outE = path.join(OUT, 'quadrado_esrgan2x.gif'); await stubSave(app, outE);
  await page.click('#aiSave'); await waitFor(() => fs.existsSync(outE), 10000);
  const ie = gifInfo(outE);
  ok('Resultado salvo: 2× maior, mesmos 12 quadros e tempos', ie.w === 192 && ie.h === 128 && ie.n === 12 && ie.durs.every((d) => d === 100), JSON.stringify(ie));
  ok('Pasta temporária do trabalho é apagada', !!(await waitFor(() => aiTemps().length === 0, 5000)), aiTemps().join(','));

  // ---------- 3. RIFE 2x: dobra os quadros e divide os tempos ----------
  await openAi(page); await pickTool(page, 'rife'); await page.selectOption('#aiFactor', '2'); await page.selectOption('#aiFormat', 'gif');
  await runAndWait(page, 600000);
  const outR = path.join(OUT, 'quadrado_rife2x.gif'); await stubSave(app, outR);
  ok('RIFE 2x termina com prévia', await page.isVisible('#aiResult'), await status(page));
  await page.click('#aiSave'); await waitFor(() => fs.existsSync(outR), 10000);
  const ir = gifInfo(outR);
  ok('RIFE 2x: 24 quadros de 50 ms (mesma duração total, laço fechado)', ir.n === 24 && ir.w === 96 && ir.durs.every((d) => d === 50), JSON.stringify(ir));
  // quadro interpolado: o quadrado fica entre as posições dos quadros 0 e 1
  const mid = py(`
from PIL import Image
im = Image.open(${JSON.stringify(outR)}); im.seek(1); im = im.convert('RGB')
xs = [x for x in range(96) if im.getpixel((x, 30))[0] > 150]
print(min(xs) if xs else -1)`);
  ok('Quadro novo é intermediário (não é cópia)', +mid >= 6 && +mid <= 10, 'x=' + mid);

  // RIFE 4x (sem salvar) e waifu2x 2x
  await openAi(page); await pickTool(page, 'rife'); await page.selectOption('#aiFactor', '4');
  await runAndWait(page, 600000);
  ok('RIFE 4x: 48 quadros', /→ 96×64, 48 quadros/.test(await page.innerText('#aiResultInfo')), await page.innerText('#aiResultInfo'));
  await page.click('#aiDiscard');
  await pickTool(page, 'waifu2x'); await page.selectOption('#aiNoise', '1'); await page.selectOption('#aiFormat', 'webp');
  await runAndWait(page, 600000);
  ok('waifu2x 2x (baixado e verificado na hora) gera WebP 192×128 com 12 quadros', /→ 192×128, 12 quadros/.test(await page.innerText('#aiResultInfo')) && fs.existsSync(path.join(UD, 'ai-tools', 'waifu2x-20250915', '.nyangif-ok')), (await status(page)) + ' | ' + await page.innerText('#aiResultInfo'));
  const outW = path.join(OUT, 'quadrado_waifu2x.webp'); await stubSave(app, outW);
  await page.click('#aiSave'); await waitFor(() => fs.existsSync(outW), 10000);
  const iw = gifInfo(outW);
  ok('waifu2x salvo como WebP animado', iw.format === 'WEBP' && iw.n === 12 && iw.w === 192 && iw.durs.every((d) => d === 100), JSON.stringify(iw));

  // ---------- 3b. Real-CUGAN (0.3.1): GPU (lavapipe), processador real, teste de placa; RIFE anime ----------
  await openAi(page); await pickTool(page, 'realcugan'); await page.selectOption('#aiCuganScale', '2'); await page.selectOption('#aiCuganNoise', '-1'); await page.selectOption('#aiFormat', 'gif');
  await runAndWait(page, 600000);
  ok('Real-CUGAN 2x (baixado e verificado) na GPU Vulkan: 192×128, 12 quadros', /→ 192×128, 12 quadros/.test(await page.innerText('#aiResultInfo')) && /llvmpipe/.test(await page.innerText('#aiResultInfo')) && fs.existsSync(path.join(UD, 'ai-tools', 'realcugan-20220728', '.nyangif-ok')), (await status(page)) + ' | ' + await page.innerText('#aiResultInfo'));
  const markC = JSON.parse(fs.readFileSync(path.join(UD, 'ai-tools', 'realcugan-20220728', '.nyangif-ok'), 'utf8'));
  ok('Real-CUGAN: SHA-256 do pacote oficial conferido', markC.sha256 === 'd745174bd04c0232c89d935b74799311008fda06bea4195f61be5f0f3cc087cb');
  await page.click('#aiDiscard');
  await page.click('#aiTestGpu');
  await page.waitForFunction(() => /Será usado|Nenhuma configuração/.test(document.querySelector('#aiTestResult').textContent), null, { timeout: 300000 });
  const trR = await page.innerText('#aiTestResult');
  ok('"Testar placa" com o binário real: placa Vulkan aprovada', /✔ llvmpipe/.test(trR) && /Será usado: llvmpipe/.test(trR), trR.replace(/\n/g, ' / '));
  await page.selectOption('#aiDevice', 'cpu');
  await runAndWait(page, 600000);
  const outCpu = path.join(OUT, 'quadrado_cugan_cpu.gif'); await stubSave(app, outCpu);
  ok('Real-CUGAN no processador (-g -1, binário real) conclui', /→ 192×128, 12 quadros/.test(await page.innerText('#aiResultInfo')) && /CPU/.test(await page.innerText('#aiResultInfo')), await page.innerText('#aiResultInfo'));
  await page.click('#aiSave'); await waitFor(() => fs.existsSync(outCpu), 10000);
  const chromaC = py(`
from PIL import Image
im = Image.open(${JSON.stringify(outCpu)}).convert('RGB'); px = im.getpixel((40, 60)); print(max(px) - min(px))`);
  ok('Resultado no processador tem as cores certas', +chromaC > 100, 'croma=' + chromaC);
  await openAi(page); await page.selectOption('#aiDevice', 'auto');
  await pickTool(page, 'rife'); await page.selectOption('#aiFactor', '2'); await page.selectOption('#aiRifeModel', 'rife-anime');
  await runAndWait(page, 900000);
  ok('RIFE modelo anime 2x: 24 quadros', /→ 96×64, 24 quadros/.test(await page.innerText('#aiResultInfo')), (await status(page)) + ' | ' + await page.innerText('#aiResultInfo'));
  await page.click('#aiDiscard'); await page.selectOption('#aiRifeModel', 'rife-v4.6');
  const cacheF = JSON.parse(fs.readFileSync(path.join(UD, 'ai-gpu-tests.json'), 'utf8'));
  ok('Autotestes reais aprovados ficam no cache', Object.entries(cacheF).some(([k, v]) => /^realcugan@.*llvmpipe/.test(k) && v.ok) && Object.entries(cacheF).some(([k, v]) => /^rife@.*rife-anime/.test(k) && v.ok), Object.keys(cacheF).join(' ; '));
  await page.keyboard.press('Escape'); await sleep(200);

  // ---------- 4. cancelar ----------
  await openAi(page); await pickTool(page, 'rife'); await page.selectOption('#aiFactor', '4');
  await page.click('#aiGo');
  await waitFor(async () => /Processando|Preparando|Iniciando/i.test(await status(page)), 30000);
  await page.click('#aiCancel');
  await page.waitForFunction(() => !__giflib.aiUI.busy, null, { timeout: 30000 });
  ok('Cancelar interrompe e informa', /cancelad/i.test(await status(page)) && await page.isHidden('#aiResult'), await status(page));
  ok('Cancelar não deixa processo nem temporários', !!(await waitFor(() => aiTemps().length === 0, 5000)) && !/rife-ncnn-vulkan/.test(execSync('ps -eo args').toString()));
  await page.keyboard.press('Escape'); await sleep(200);
  await app.close();

  // ---------- 5. sem Vulkan ----------
  ({ app, page } = await launch({ GIFLIB_AI_MIRROR: B + '/ok/', GIFLIB_AI_NO_GPU: '1' }));
  await openAi(page); await pickTool(page, 'realesrgan');
  await runAndWait(page, 120000);
  ok('Sem Vulkan: Real-ESRGAN explica que precisa de GPU/driver', /Vulkan/.test(await status(page)) && /driver/.test(await status(page)), await status(page));
  await pickTool(page, 'rife'); await page.selectOption('#aiFactor', '2');
  let sawCpu = false; const p2 = setInterval(async () => { try { if (/CPU/.test(await page.innerText('#toast')) || /CPU/.test(await status(page))) sawCpu = true; } catch {} }, 150);
  await runAndWait(page, 900000); clearInterval(p2);
  if (/CPU/.test(await page.innerText('#toast'))) sawCpu = true;
  ok('Sem Vulkan: RIFE cai para a CPU e conclui', sawCpu && await page.isVisible('#aiResult') && /CPU/.test(await page.innerText('#aiResultInfo')), await page.innerText('#aiResultInfo'));
  await page.click('#aiDiscard'); await pickTool(page, 'realcugan'); await page.selectOption('#aiCuganScale', '2');
  await runAndWait(page, 600000);
  ok('Sem Vulkan: Real-CUGAN usa o processador automaticamente', /→ 192×128, 12 quadros/.test(await page.innerText('#aiResultInfo')) && /CPU/.test(await page.innerText('#aiResultInfo')), (await status(page)) + ' | ' + await page.innerText('#aiResultInfo'));
  await page.keyboard.press('Escape'); await sleep(200);
  // remover ferramenta
  page.once('dialog', (d) => d.accept());
  await openAi(page); await pickTool(page, 'realesrgan'); await page.click('#aiInstall button[data-act="uninstall"]');
  await waitFor(() => !fs.existsSync(path.join(UD, 'ai-tools', 'realesrgan-0.2.5.0')), 5000);
  ok('Remover ferramenta apaga a pasta instalada', !fs.existsSync(path.join(UD, 'ai-tools', 'realesrgan-0.2.5.0')));
  await app.close();

  ok('Downloads só do servidor local de teste', served.length > 0 && served.every((s) => /^(ok|ruim)\//.test(s)), served.join(', '));
  ok('Nenhum erro no console do app', errors.length === 0, errors.slice(0, 3).join(' | '));
  server.close();
  const passed = results.filter((r) => r.pass).length;
  console.log(`\n${passed}/${results.length} verificações passaram.`);
  process.exit(passed === results.length ? 0 : 1);
})().catch((e) => { console.error('FALHA', e); server.close(); process.exit(1); });
