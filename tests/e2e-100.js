/*
 * NyanGIF 1.0.0 — testes de ponta a ponta das novidades: barra lateral recolhível, botão da pasta dos modelos
 * (e modelos extras), scripts personalizados (aviso obrigatório, exemplos rodando de verdade, scripts que falham,
 * tempo limite, cancelamento, instalação) e idioma (sistema em inglês, português, sem tradução, escolha manual).
 *   DISPLAY=:97 node tests/e2e-100.js
 * Nada é baixado nem aberto fora do app: as pastas não são abertas (NYANGIF_NO_SHELL_OPEN) e as ferramentas de IA
 * são os binários falsos de tests/fixtures/fake-ncnn.js.
 */
'use strict';
const { _electron } = require('playwright-core');
const path = require('path'), fs = require('fs'), os = require('os'), { execSync } = require('child_process');
const png = require('../src/main/pngio.js');

const ROOT = path.resolve(__dirname, '..');
const TMP = '/tmp/nyangif-e2e-100';
const LIB = path.join(TMP, 'biblioteca'), OUT = path.join(TMP, 'saida'), FAKE = path.join(TMP, 'fake'), FLOG = path.join(TMP, 'fake.log');
fs.rmSync(TMP, { recursive: true, force: true });
for (const d of [LIB, OUT, FAKE]) fs.mkdirSync(d, { recursive: true });
for (const t of ['rife', 'realesrgan']) fs.symlinkSync(path.join(ROOT, 'tests', 'fixtures', 'fake-ncnn.js'), path.join(FAKE, `${t}-ncnn-vulkan`));
for (const m of ['rife-v4.6', 'models']) fs.mkdirSync(path.join(FAKE, m));
// modelos extras "colocados à mão"
for (const f of ['4x-MeuModelo.param', '4x-MeuModelo.bin', 'so-param.param', 'realesr-animevideov3-x2.param', 'realesr-animevideov3-x2.bin']) fs.writeFileSync(path.join(FAKE, 'models', f), '');
fs.mkdirSync(path.join(FAKE, 'rife-v4.7-meu')); for (const f of ['flownet.param', 'flownet.bin']) fs.writeFileSync(path.join(FAKE, 'rife-v4.7-meu', f), '');
fs.mkdirSync(path.join(FAKE, 'rife-incompleto'));

const results = [], errors = [];
const ok = (name, cond, extra = '') => { results.push({ name, pass: !!cond }); console.log(`${cond ? '✔' : '✘'} ${name}${extra ? ' — ' + extra : ''}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const py = (code) => execSync(`python3 - <<'PY'\n${code}\nPY`).toString().trim();
const waitFor = async (fn, ms = 8000, step = 120) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { try { const v = await fn(); if (v) return v; } catch {} await sleep(step); } return null; };
const gifInfo = (f) => JSON.parse(py(`
import json
from PIL import Image
im = Image.open(${JSON.stringify(f)}); d = []
for i in range(getattr(im, 'n_frames', 1)):
    im.seek(i); im.load(); d.append(im.info.get('duration', 0))
print(json.dumps({'w': im.size[0], 'h': im.size[1], 'n': getattr(im, 'n_frames', 1), 'durs': d}))`));

py(`
from PIL import Image, ImageDraw
lib = ${JSON.stringify(LIB)}
for k in range(14):
    fr = []
    for i in range(6):
        im = Image.new('RGB', (80 + k * 7, 60), (20 + k * 12, 30, 80)); d = ImageDraw.Draw(im)
        d.rectangle([4 + i * 8, 15, 20 + i * 8, 40], fill=(255, 90, 200))
        fr.append(im)
    fr[0].save(lib + '/gif-%02d.gif' % k, save_all=True, append_images=fr[1:], duration=100, loop=0)
big = []
for i in range(150):
    im = Image.new('RGB', (480, 320), (i % 255, 60, 140)); d = ImageDraw.Draw(im); d.ellipse([i * 2, 40, i * 2 + 120, 200], fill=(255, 230, 40))
    big.append(im)
big[0].save(lib + '/z-grande.gif', save_all=True, append_images=big[1:], duration=40, loop=0)
`);
const N = 15;

async function closeApp(app) {
  const proc = app.process();
  const exited = new Promise((r) => { if (proc.exitCode !== null || proc.signalCode !== null) r(); else proc.once('exit', r); });
  await app.close().catch(() => {});
  await Promise.race([exited, new Promise((r) => setTimeout(r, 15000))]);
}
async function launch({ env = {}, ud = 'ud', locale = 'pt-BR', open = true } = {}) {
  const e = { ...process.env, GIFLIB_USERDATA: path.join(TMP, ud), GIFLIB_NO_DIALOGS: '1', NYANGIF_NO_SHELL_OPEN: '1', NYANGIF_TEST_SCRIPTS: '1', GIFLIB_AI_FAKE_DIR: FAKE, FAKE_NCNN_LOG: FLOG, NYANGIF_DEBUG_TMP: '1', ...env };
  if (locale) e.NYANGIF_FORCE_LOCALE = locale; else delete e.NYANGIF_FORCE_LOCALE;
  const app = await _electron.launch({ executablePath: require('electron'), args: [ROOT, '--no-sandbox'], env: e });
  app.process().stderr.on('data', (d) => { const s = String(d); if (/error/i.test(s) && !/dbus|gles|viz|gpu|vaapi|egl|gbm|DevTools|angle|libva|XGetWindowAttributes|x11_software_bitmap|vulkan|vk|mesa|lavapipe/i.test(s)) errors.push('[main] ' + s.trim()); });
  const page = await app.firstWindow();
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`[console] ${m.text()}`); });
  page.on('pageerror', (er) => errors.push('[pageerror] ' + er.message));
  page.on('dialog', (d) => d.accept().catch(() => {})); // confirmações (aviso ao instalar) aceitas
  await page.waitForFunction(() => !!window.__giflib);
  if (open) await openLib(app, page);
  return { app, page };
}
async function openLib(app, page) {
  await app.evaluate(({ dialog }, v) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [v] }); }, LIB);
  if (await page.isVisible('#btnSelect')) await page.click('#btnSelect');
  await page.waitForSelector('#library:not(.hidden) .tile img');
  await page.waitForFunction((n) => __giflib.lib.items.length >= n, N);
}
async function openAi(page, name = 'gif-00.gif') {
  await page.evaluate((nm) => { const it = __giflib.lib.items; __giflib.viewer.open(it, it.findIndex((x) => x.name === nm)); }, name);
  await page.waitForFunction((nm) => __giflib.viewer.item && __giflib.viewer.item.name === nm && __giflib.viewer.n > 0, name);
  if (await page.isHidden('#aiDlg')) { await page.click('#vAi'); await page.waitForSelector('#aiDlg:not(.hidden)'); }
  await page.waitForFunction(() => !!__giflib.aiUI.status);
}
async function runAndWait(page, ms = 60000) {
  await page.evaluate(() => { document.querySelector('#aiStatus').textContent = ''; });
  await page.click('#aiGo');
  await page.waitForFunction(() => !__giflib.aiUI.busy && document.querySelector('#aiStatus').textContent !== '', null, { timeout: ms });
}
const status = (page) => page.innerText('#aiStatus');
const settingsFile = (ud = 'ud') => { try { return JSON.parse(fs.readFileSync(path.join(TMP, ud, 'config.json'), 'utf8')); } catch { return {}; } };
const geom = (page) => page.evaluate(() => {
  const sc = document.querySelector('#scroll').getBoundingClientRect(), sd = document.querySelector('#sidebar').getBoundingClientRect();
  const tiles = [...document.querySelectorAll('#scroll .tile')].map((t) => t.getBoundingClientRect());
  return { scrollW: Math.round(sc.width), scrollL: Math.round(sc.left), sideW: Math.round(sd.width), layoutW: __giflib.lib.layoutWidth, maxRight: Math.round(Math.max(...tiles.map((r) => r.right))), minLeft: Math.round(Math.min(...tiles.map((r) => r.left))), cols: new Set(tiles.map((r) => Math.round(r.top))).size ? Math.max(...[...tiles.reduce((m, r) => m.set(Math.round(r.top), (m.get(Math.round(r.top)) || 0) + 1), new Map()).values()]) : 0 };
});
// script "à mão" na pasta de scripts (como o usuário faria)
function writeScript(ud, id, manifest, files) {
  const d = path.join(TMP, ud, 'scripts', id); fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(d, 'nyangif-script.json'), JSON.stringify({ contract: 1, ...manifest }, null, 2));
  for (const [f, c] of Object.entries(files || {})) fs.writeFileSync(path.join(d, f), c);
  return d;
}
const pickScript = (page, id) => page.check(`input[name="aiTool"][value="script:${id}"]`);

const TEMPS0 = new Set(fs.readdirSync(os.tmpdir()).filter((f) => f.startsWith('nyangif-ai-')));
(async () => {
  // =================== 1. idioma ===================
  let { app, page } = await launch({ locale: 'en-US', ud: 'ud-lang', open: false });
  ok('Idioma: sistema em inglês → interface em inglês na primeira abertura', (await page.innerText('#btnSelect')) === 'Select folder' && (await page.evaluate(() => document.documentElement.lang)) === 'en');
  ok('Idioma: padrão é "Automático (sistema)"', settingsFile('ud-lang').lang === undefined || settingsFile('ud-lang').lang === 'auto');
  await openLib(app, page);
  const autoLabel = await page.$eval('#langSel option[value="auto"]', (o) => o.textContent);
  ok('Idioma: seletor oferece Automático com o idioma do sistema, Português e English', /English/.test(autoLabel) && (await page.$$eval('#langSel option', (o) => o.map((x) => x.value))).join() === 'auto,pt-BR,en,es,ja' && (await page.inputValue('#langSel')) === 'auto', autoLabel);
  ok('Idioma: barra lateral em inglês', (await page.textContent('#sideHeadTitle')).trim() === 'Library' && (await page.getAttribute('#sideCollapse', 'aria-label')) === 'Hide sidebar');
  await page.selectOption('#langSel', 'pt-BR');
  await waitFor(async () => (await page.innerText('#btnChange')) === 'Trocar pasta', 3000);
  ok('Idioma: escolher Português troca a interface na hora', (await page.innerText('#btnChange')) === 'Trocar pasta' && (await page.getAttribute('#sideCollapse', 'aria-label')) === 'Ocultar barra lateral');
  await closeApp(app);
  ({ app, page } = await launch({ locale: 'en-US', ud: 'ud-lang' }));
  ok('Idioma: escolha manual (Português) vale depois de reabrir, mesmo com sistema em inglês', (await page.innerText('#btnChange')) === 'Trocar pasta' && settingsFile('ud-lang').lang === 'pt-BR');
  await page.selectOption('#langSel', 'auto');
  await waitFor(async () => (await page.innerText('#btnChange')) === 'Change folder', 3000);
  ok('Idioma: voltar para Automático segue o sistema (inglês)', (await page.innerText('#btnChange')) === 'Change folder' && settingsFile('ud-lang').lang === 'auto');
  // painel Melhorar em inglês, sem chaves cruas
  await openAi(page);
  const aiText = await page.innerText('#aiDlg');
  const rawKeys = aiText.match(/\b(scr|models|side|enh|ai)[A-Z][A-Za-z]+\b/g) || [];
  ok('Idioma: painel Melhorar inteiro em inglês (scripts, aviso, pasta dos modelos), sem chaves sem tradução', /Custom scripts/.test(aiText) && /Open models folder/.test(aiText) && /You are fully responsible/i.test(aiText) && !/Scripts personalizados/.test(aiText) && !rawKeys.length, rawKeys.join(','));
  await closeApp(app);
  ({ app, page } = await launch({ locale: 'fr-FR', ud: 'ud-fr', open: false }));
  ok('Idioma: sistema sem tradução (francês) → inglês', (await page.innerText('#btnSelect')) === 'Select folder');
  await closeApp(app);
  ({ app, page } = await launch({ locale: 'pt-PT', ud: 'ud-pt', open: false }));
  ok('Idioma: sistema pt-PT → português', (await page.innerText('#btnSelect')) === 'Selecionar pasta');
  await closeApp(app);
  // configuração antiga (0.3.x guardava "pt-BR" como padrão) → passa a seguir o sistema
  fs.mkdirSync(path.join(TMP, 'ud-old'), { recursive: true });
  fs.writeFileSync(path.join(TMP, 'ud-old', 'config.json'), JSON.stringify({ lang: 'pt-BR', theme: 'dark', favorites: [] }));
  ({ app, page } = await launch({ locale: 'en-US', ud: 'ud-old', open: false }));
  ok('Idioma: configuração da versão antiga migra para Automático (segue o sistema) e guarda o resto', (await page.innerText('#btnSelect')) === 'Select folder' && settingsFile('ud-old').lang === 'auto' && settingsFile('ud-old').settingsVersion === 2 && settingsFile('ud-old').theme === 'dark');
  await closeApp(app);

  // =================== 2. barra lateral ===================
  ({ app, page } = await launch({ ud: 'ud-side' }));
  const g0 = await geom(page);
  ok('Barra lateral: visível, botão de seta com aria-expanded=true, seta da borda fora do Tab', g0.sideW > 150 && (await page.getAttribute('#sideCollapse', 'aria-expanded')) === 'true' && (await page.getAttribute('#sideExpand', 'tabindex')) === '-1', JSON.stringify(g0));
  await page.click('#sideCollapse');
  await page.waitForFunction(() => document.querySelector('#library .lib-body').classList.contains('side-collapsed'));
  const mid = await page.evaluate(() => new Promise((r) => setTimeout(() => r(document.querySelector('#sidebar').getBoundingClientRect().width), 90)));
  await waitFor(async () => (await geom(page)).sideW < 1 && (await geom(page)).layoutW > g0.layoutW, 2000);
  const g1 = await geom(page);
  ok('Barra lateral: recolhe com animação (largura intermediária durante a transição)', mid > 1 && mid < g0.sideW, `meio=${Math.round(mid)} de ${g0.sideW}`);
  ok('Barra lateral: grade ocupa o espaço liberado (mais largura e mais colunas)', g1.scrollW > g0.scrollW + 150 && g1.layoutW > g0.layoutW + 150 && g1.cols > g0.cols && g1.minLeft < g0.minLeft - 150 && g1.maxRight >= g0.maxRight - 4, `largura ${g0.layoutW}→${g1.layoutW}, colunas ${g0.cols}→${g1.cols}`);
  ok('Barra lateral: seta fina na borda esquerda, focada, com aria-expanded=false', await page.evaluate(() => { const e = document.querySelector('#sideExpand'); const r = e.getBoundingClientRect(); return document.activeElement === e && r.width >= 10 && r.width <= 30 && r.left < 40 && e.getAttribute('aria-expanded') === 'false' && e.tabIndex === 0; }));
  ok('Barra lateral: conteúdo escondido fica fora do teclado e dos leitores (inert, aria-hidden)', await page.evaluate(() => document.querySelector('#sidebar').inert && document.querySelector('#sidebar').getAttribute('aria-hidden') === 'true'));
  await waitFor(() => settingsFile('ud-side').sidebarCollapsed === true, 3000);
  ok('Barra lateral: estado salvo na configuração', settingsFile('ud-side').sidebarCollapsed === true);
  await closeApp(app);
  ({ app, page } = await launch({ ud: 'ud-side' }));
  await sleep(300);
  const g2 = await geom(page);
  ok('Barra lateral: continua recolhida depois de reabrir o app, com a grade larga', g2.sideW < 1 && g2.layoutW >= g1.layoutW - 2 && (await page.getAttribute('#sideCollapse', 'aria-expanded')) === 'false', JSON.stringify(g2));
  await page.focus('#sideExpand'); await page.keyboard.press('Enter');
  await waitFor(async () => (await geom(page)).sideW > 150 && (await geom(page)).layoutW < g2.layoutW, 2000);
  const g3 = await geom(page);
  ok('Barra lateral: Enter na seta da borda mostra de novo; grade volta ao tamanho e o foco vai para a seta de ocultar', g3.sideW === g0.sideW && Math.abs(g3.layoutW - g0.layoutW) <= 2 && g3.cols === g0.cols && (await page.evaluate(() => document.activeElement.id)) === 'sideCollapse', JSON.stringify(g3));
  await page.focus('#scroll .tile'); await page.keyboard.press('Control+b');
  await waitFor(async () => (await geom(page)).sideW < 1, 2000);
  ok('Barra lateral: Ctrl+B recolhe', (await geom(page)).sideW < 1);
  await page.keyboard.press('Control+b');
  await waitFor(async () => { const g = await geom(page); return g.sideW === g0.sideW && Math.abs(g.layoutW - g0.layoutW) <= 2; }, 3000);
  const g4 = await geom(page); ok('Barra lateral: Ctrl+B mostra de novo', g4.sideW === g0.sideW, JSON.stringify(g4) + ' foco=' + await page.evaluate(() => document.activeElement && (document.activeElement.id || document.activeElement.className)));
  // movimento reduzido: troca sem transição
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const dur = await page.evaluate(() => getComputedStyle(document.querySelector('#sidebar')).transitionDuration);
  ok('Barra lateral: sem animação com "reduzir movimento"', /^0s/.test(dur), dur);
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  // tema claro: seta da borda visível e com contraste (tema neon)
  await page.click('#sideCollapse'); await waitFor(async () => (await geom(page)).sideW < 1, 2000);
  const themes = {};
  for (const th of ['light', 'dark']) {
    await page.evaluate((t) => { document.body.dataset.theme = t; }, th); await sleep(250);
    const c = await page.evaluate(() => {
      const s = getComputedStyle(document.querySelector('#sideExpand'));
      const rgb = (v) => { const m = v.match(/color\(srgb ([\d.]+) ([\d.]+) ([\d.]+)/); if (m) return [+m[1], +m[2], +m[3]]; const n = v.match(/[\d.]+/g).map(Number); return [n[0] / 255, n[1] / 255, n[2] / 255]; };
      const lum = (c) => { const f = (x) => (x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4); return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2]); };
      const a = lum(rgb(s.color)), b = lum(rgb(s.backgroundColor));
      return { bg: s.backgroundColor, color: s.color, vis: s.visibility, op: s.opacity, contrast: +((Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)).toFixed(2) };
    });
    themes[th] = c;
    ok(`Barra lateral: seta da borda visível e legível no tema ${th === 'light' ? 'claro' : 'escuro'}`, c.vis === 'visible' && +c.op > 0.5 && c.contrast >= 3, JSON.stringify(c));
  }
  ok('Barra lateral: a seta segue o tema (cores diferentes no claro e no escuro)', themes.light.bg !== themes.dark.bg);
  await page.click('#sideExpand');
  await closeApp(app);

  // =================== 3. pasta dos modelos ===================
  ({ app, page } = await launch({ ud: 'ud-ai' }));
  await openAi(page);
  ok('Modelos: botão "Abrir pasta dos modelos" no painel Melhorar, com o caminho ao lado', await page.isVisible('#aiOpenModels') && (await page.innerText('#aiModelsInfo')).length > 5);
  const mroot = await page.evaluate(() => __giflib.aiUI.api.ai.models().then((r) => r.root));
  fs.rmSync(mroot, { recursive: true, force: true });
  await page.click('#aiOpenModels');
  ok('Modelos: botão cria a pasta raiz se ela não existe', await waitFor(() => fs.existsSync(mroot), 4000), mroot);
  const logTxt = await waitFor(() => { const f = path.join(TMP, 'ud-ai', 'nyangif.log'); return fs.existsSync(f) && /abrir pasta dos modelos/.test(fs.readFileSync(f, 'utf8')) && f; }, 3000);
  ok('Modelos: pedido de abrir a pasta chega ao sistema (registrado no log de teste)', !!logTxt || /pasta|folder/i.test(await page.innerText('.toast').catch(() => '')));
  const esrOpts = await page.$$eval('#aiModel option', (o) => o.map((x) => x.value + '=' + x.textContent));
  ok('Modelos extras: par .param/.bin do Real-ESRGAN aparece na lista com a escala do nome; .param sem .bin e modelos de fábrica não', esrOpts.some((x) => /^custom:4x-MeuModelo=.*4×/.test(x)) && !esrOpts.some((x) => /so-param|custom:realesr-animevideov3/.test(x)), esrOpts.filter((x) => x.startsWith('custom')).join(' | '));
  const rifeOpts = await page.$$eval('#aiRifeModel option', (o) => o.map((x) => x.value));
  ok('Modelos extras: pasta rife-* com flownet aparece no RIFE; pasta incompleta não', rifeOpts.includes('custom:rife-v4.7-meu') && !rifeOpts.includes('custom:rife-incompleto'), rifeOpts.join(','));
  fs.rmSync(FLOG, { force: true });
  await page.check('input[name="aiTool"][value="realesrgan"]');
  await page.selectOption('#aiModel', 'custom:4x-MeuModelo'); await page.selectOption('#aiFormat', 'gif');
  await runAndWait(page);
  const elog = fs.existsSync(FLOG) ? fs.readFileSync(FLOG, 'utf8').trim().split('\n').map((l) => JSON.parse(l)).filter((x) => x.w) : [];
  ok('Modelos extras: Real-ESRGAN roda com -n 4x-MeuModelo -s 4 e o resultado sai 4×', elog.length && elog[0].args.join(' ').includes('-n 4x-MeuModelo -s 4') && /320×240/.test(await page.innerText('#aiResultInfo')), (await page.innerText('#aiResultInfo')) + ' | ' + (elog[0] ? elog[0].args.join(' ') : 'sem log'));
  await page.click('#aiDiscard');

  // =================== 4. scripts ===================
  ok('Scripts: aviso de responsabilidade visível e caixa desmarcada no começo', await page.isVisible('#scrWarn') && !(await page.isChecked('#scrAck')) && /totalmente responsável/.test(await page.innerText('#scrWarn')));
  ok('Scripts: nenhum instalado → mensagem com instruções', await page.isVisible('#scrEmpty'));
  await page.click('#scrExamples'); await sleep(500);
  ok('Scripts: sem aceitar o aviso, "Instalar exemplos" não instala nada', !fs.existsSync(path.join(TMP, 'ud-ai', 'scripts')) || !fs.readdirSync(path.join(TMP, 'ud-ai', 'scripts')).length);
  const direct = await page.evaluate(() => window.api.scripts.installExamples());
  ok('Scripts: o processo principal também recusa sem o aviso aceito (SCRIPT_AVISO)', !direct.ok && direct.error === 'SCRIPT_AVISO');
  await page.click('#scrOpenFolder');
  ok('Scripts: "Abrir pasta de scripts" cria a pasta', await waitFor(() => fs.existsSync(path.join(TMP, 'ud-ai', 'scripts')), 3000));
  // script colocado à mão, antes de aceitar o aviso: aparece, mas não roda
  writeScript('ud-ai', 'falha-dep', { name: 'Falha dependência', type: 'filter', command: { default: ['{node}', 's.js'] } }, { 's.js': "console.log('PROGRESS 0/1'); console.log('ERROR falta a biblioteca torch'); process.exit(3);" });
  await page.click('#scrReload'); await page.waitForSelector('.ai-card[data-script="falha-dep"]');
  await page.check('input[name="aiTool"][value="script:falha-dep"]');
  ok('Scripts: sem o aviso aceito, o botão Melhorar fica desativado e pede o aviso', await page.isDisabled('#aiGo') && /aviso/.test(await page.innerText('#aiInstall')), await page.innerText('#aiInstall'));
  const jc = await page.evaluate(() => window.api.ai.jobCreate({ tool: 'script', scriptId: 'falha-dep', count: 1 }));
  ok('Scripts: criar trabalho de script sem o aviso é recusado no processo principal', !jc.ok && jc.error === 'SCRIPT_AVISO', JSON.stringify(jc));
  await page.check('#scrAck');
  await waitFor(() => settingsFile('ud-ai').scriptsAck && settingsFile('ud-ai').scriptsAck.version === 1, 3000);
  ok('Scripts: aceitar o aviso libera o botão e fica salvo (uma vez só)', !(await page.isDisabled('#aiGo')) && settingsFile('ud-ai').scriptsAck.version === 1);
  const setTry = await page.evaluate(() => window.api.setSettings({ scriptsAck: null }).then(() => window.api.scripts.list()).then((r) => r.acknowledged));
  ok('Scripts: o aceite não pode ser apagado/forjado pela configuração comum', setTry === true);
  // falha de dependência (código 3)
  await runAndWait(page);
  let st = await status(page);
  ok('Scripts: script que sai com código 3 → "dependência ausente" com a mensagem ERROR do script', /depend/i.test(st) && /torch/.test(st) && !(await page.isVisible('#aiResult')), st);
  // entrada recusada (código 2)
  writeScript('ud-ai', 'falha-entrada', { name: 'Recusa', type: 'filter', command: { default: ['{node}', 's.js'] } }, { 's.js': "console.error('detalhe no stderr'); process.exit(2);" });
  // saída errada: menos quadros
  writeScript('ud-ai', 'saida-curta', { name: 'Saída curta', type: 'filter', command: { default: ['{node}', 's.js'] } }, { 's.js': "const fs=require('fs'),p=require('path');const a=process.argv;const i=a[a.indexOf('--input')+1],o=a[a.indexOf('--output')+1];fs.copyFileSync(p.join(i,'00000000.png'),p.join(o,'00000000.png'));" });
  // saída com arquivo que não é PNG
  writeScript('ud-ai', 'saida-lixo', { name: 'Saída lixo', type: 'filter', command: { default: ['{node}', 's.js'] } }, { 's.js': "const fs=require('fs'),p=require('path');const j=JSON.parse(fs.readFileSync(process.env.NYANGIF_JOB));for(let k=0;k<j.frameCount;k++)fs.writeFileSync(p.join(j.output||process.env.NYANGIF_OUTPUT,String(k).padStart(8,'0')+'.png'),'lixo');" });
  // tempo limite curto e um script lento para cancelar (gravam o PID para conferir que o processo morreu)
  const slow = "require('fs').writeFileSync(require('path').join(process.env.NYANGIF_SCRIPT_DIR,'pid'),String(process.pid));let k=0;setInterval(()=>console.log('PROGRESS '+(++k%6)+'/6'),300);";
  writeScript('ud-ai', 'lento-tempo', { name: 'Lento (tempo)', type: 'filter', timeoutSec: 5, command: { default: ['{node}', 's.js'] } }, { 's.js': slow });
  writeScript('ud-ai', 'lento-cancelar', { name: 'Lento (cancelar)', type: 'filter', command: { default: ['{node}', 's.js'] } }, { 's.js': slow });
  writeScript('ud-ai', 'manifesto-ruim', { name: 'Ruim', type: 'colorir', command: ['x'] }, {});
  writeScript('ud-ai', 'sem-comando', { name: 'Sem comando', type: 'filter', command: { default: ['nao-existe-este-programa-nyangif'] } }, {});
  await page.click('#scrReload'); await page.waitForSelector('.ai-card[data-script="lento-cancelar"]');
  ok('Scripts: manifesto inválido aparece marcado, com o erro, e não pode ser escolhido', await page.isDisabled('input[value="script:manifesto-ruim"]') && /type/i.test(await page.innerText('.ai-card[data-script="manifesto-ruim"]')));
  const cases = [['falha-entrada', /recus|entrada/i, /stderr/], ['saida-curta', /quantidade|quadros/i, /1/], ['saida-lixo', /saída|inválid/i, /PNG/], ['sem-comando', /comando|iniciar|encontr/i, null]];
  for (const [id, re, re2] of cases) {
    await pickScript(page, id); await runAndWait(page); st = await status(page);
    ok(`Scripts: falha "${id}" vira mensagem clara e não gera resultado`, re.test(st) && (!re2 || re2.test(st)) && !(await page.isVisible('#aiResult')), st);
  }
  await pickScript(page, 'lento-tempo');
  const t0 = Date.now(); await runAndWait(page, 30000); st = await status(page);
  const pidT = +fs.readFileSync(path.join(TMP, 'ud-ai', 'scripts', 'lento-tempo', 'pid'), 'utf8');
  const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
  ok('Scripts: tempo limite (5 s) encerra o script e avisa', /tempo/i.test(st) && Date.now() - t0 < 15000 && !(await waitFor(() => !alive(pidT), 3000) === null), `${st} (${Date.now() - t0} ms)`);
  await pickScript(page, 'lento-cancelar');
  await page.evaluate(() => { document.querySelector('#aiStatus').textContent = ''; });
  await page.click('#aiGo');
  const pidFile = path.join(TMP, 'ud-ai', 'scripts', 'lento-cancelar', 'pid');
  await waitFor(() => fs.existsSync(pidFile), 8000);
  await waitFor(async () => /\d\/\d|%/.test(await status(page)), 4000);
  const progressSeen = await status(page);
  await page.click('#aiCancel');
  await page.waitForFunction(() => !__giflib.aiUI.busy, null, { timeout: 15000 });
  const pidC = +fs.readFileSync(pidFile, 'utf8');
  ok('Scripts: progresso do stdout aparece e Cancelar encerra o processo do script', !!(await waitFor(() => !alive(pidC), 4000)) && !(await page.isVisible('#aiResult')), `${progressSeen} → ${await status(page)}`);
  // cancelar enquanto os quadros ainda estão sendo preparados: o script nem chega a rodar
  fs.rmSync(pidFile, { force: true });
  await openAi(page, 'z-grande.gif'); await pickScript(page, 'lento-cancelar');
  await page.evaluate(() => { document.querySelector('#aiStatus').textContent = ''; });
  await page.click('#aiGo');
  const prepSeen = await waitFor(async () => /Preparando quadros/.test(await status(page)), 8000, 30);
  await page.click('#aiCancel');
  const stopped = await waitFor(() => page.evaluate(() => !__giflib.aiUI.busy), 8000);
  await sleep(1500);
  ok('Scripts: cancelar durante a preparação dos quadros para na hora e o script não é iniciado', prepSeen && stopped && !fs.existsSync(pidFile) && /Cancelado/.test(await status(page)), `${await status(page)} pid=${fs.existsSync(pidFile)}`);
  await openAi(page, 'gif-00.gif');
  const aiTemps = () => fs.readdirSync(os.tmpdir()).filter((f) => f.startsWith('nyangif-ai-') && !TEMPS0.has(f));
  ok('Scripts: pastas temporárias limpas depois de falhas, tempo limite e cancelamento', await waitFor(() => aiTemps().length === 0, 4000), aiTemps().join(','));
  // exemplos
  await page.click('#scrExamples');
  await page.waitForSelector('.ai-card[data-script="exemplo-cores-js"]');
  ok('Scripts: "Instalar exemplos" instala os 3 exemplos', await page.$$eval('.ai-card[data-script^="exemplo-"]', (c) => c.length) === 3);
  await pickScript(page, 'exemplo-cores-js');
  await page.selectOption('.ai-card[data-script="exemplo-cores-js"] select[data-scr-param="efeito"]', 'inverter');
  await page.selectOption('#aiFormat', 'gif');
  await runAndWait(page);
  ok('Scripts: exemplo "cores" roda de ponta a ponta (6 quadros, mesmo tamanho)', await page.isVisible('#aiResult') && /80×60, 6 quadros/.test(await page.innerText('#aiResultInfo')), (await status(page)) + ' | ' + (await page.innerText('#aiResultInfo')));
  await page.evaluate(() => { const ds = document.querySelector('#aiDlg'); ds.scrollTop = 0; });
  const outCores = path.join(OUT, 'cores.gif');
  await app.evaluate(({ dialog }, f) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath: f }); }, outCores);
  await page.click('#aiSave'); await waitFor(() => fs.existsSync(outCores) && fs.statSync(outCores).size > 0, 8000);
  const ci = fs.existsSync(outCores) && gifInfo(outCores);
  const px = fs.existsSync(outCores) && JSON.parse(py(`
import json
from PIL import Image
a = Image.open(${JSON.stringify(path.join(LIB, 'gif-00.gif'))}).convert('RGB').getpixel((60, 5)); b = Image.open(${JSON.stringify(outCores)}).convert('RGB').getpixel((60, 5))
print(json.dumps([a, b]))`));
  ok('Scripts: GIF salvo do exemplo "cores" tem as cores invertidas e mantém tempos', ci && ci.n === 6 && ci.durs.every((d) => d === 100) && px && px[0].every((v, k) => Math.abs(255 - v - px[1][k]) <= 12), JSON.stringify({ ci, px }));
  await openAi(page, 'gif-00.gif');
  await pickScript(page, 'exemplo-mistura-js'); await page.selectOption('.ai-card[data-script="exemplo-mistura-js"] select[data-scr-scale]', '3');
  await runAndWait(page);
  const mixOk = await page.isVisible('#aiResult') && /18 quadros/.test(await page.innerText('#aiResultInfo')); const mixInfo = await page.innerText('#aiResultInfo');
  const outMix = path.join(OUT, 'mistura.gif');
  await app.evaluate(({ dialog }, f) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath: f }); }, outMix);
  if (mixOk) { await page.click('#aiSave'); await waitFor(() => fs.existsSync(outMix) && fs.statSync(outMix).size > 0, 8000); }
  const mi = fs.existsSync(outMix) && gifInfo(outMix);
  ok('Scripts: exemplo "mistura" (interpolação 3×) gera 18 quadros com a mesma duração total (600 ms)', mixOk && mi && mi.n === 18 && mi.durs.reduce((a, b) => a + b, 0) === 600, mixInfo + ' ' + JSON.stringify(mi && mi.durs));
  await openAi(page, 'gif-00.gif');
  const hasPy = (() => { try { execSync('python3 --version'); return true; } catch { return false; } })();
  if (hasPy) {
    await pickScript(page, 'exemplo-nearest-python'); await page.selectOption('.ai-card[data-script="exemplo-nearest-python"] select[data-scr-scale]', '2');
    await runAndWait(page);
    ok('Scripts: exemplo Python (ampliar 2×) roda pelo run.sh → 160×120', await page.isVisible('#aiResult') && /160×120, 6 quadros/.test(await page.innerText('#aiResultInfo')), (await status(page)) + ' | ' + (await page.innerText('#aiResultInfo')));
    await page.click('#aiDiscard');
  }
  // instalar a partir de um zip (com a confirmação do aviso) e substituir
  const zipSrc = path.join(TMP, 'zip-src', 'meu-filtro'); fs.mkdirSync(zipSrc, { recursive: true });
  fs.writeFileSync(path.join(zipSrc, 'nyangif-script.json'), JSON.stringify({ contract: 1, name: { 'pt-BR': 'Meu filtro', en: 'My filter' }, type: 'filter', command: { default: ['{node}', 'f.js'] } }));
  fs.writeFileSync(path.join(zipSrc, 'f.js'), "const fs=require('fs'),p=require('path');const j=JSON.parse(fs.readFileSync(process.env.NYANGIF_JOB));for(const f of j.frames)fs.copyFileSync(p.join(process.env.NYANGIF_INPUT,f.file),p.join(process.env.NYANGIF_OUTPUT,f.file));");
  const zipFile = path.join(TMP, 'meu-filtro.zip'); py(`
import zipfile, os
src = ${JSON.stringify(path.dirname(zipSrc))}
with zipfile.ZipFile(${JSON.stringify(zipFile)}, 'w', zipfile.ZIP_DEFLATED) as z:
    for root, _, files in os.walk(src):
        for f in files: full = os.path.join(root, f); z.write(full, os.path.relpath(full, src))
`);
  let ins = await page.evaluate((z) => __giflib.aiUI.installScript(z), zipFile);
  ok('Scripts: instalar de um .zip (após confirmar o aviso) e já deixar selecionado', ins && ins.ok && ins.id === 'meu-filtro' && (await page.isChecked('input[value="script:meu-filtro"]')) && /Meu filtro/.test(await page.innerText('.ai-card[data-script="meu-filtro"]')));
  ins = await page.evaluate((z) => __giflib.aiUI.installScript(z), zipFile);
  ok('Scripts: instalar de novo pede para substituir e substitui', ins && ins.ok);
  await runAndWait(page);
  ok('Scripts: script instalado roda (cópia dos quadros)', await page.isVisible('#aiResult') && /80×60, 6 quadros/.test(await page.innerText('#aiResultInfo')));
  await page.click('#aiDiscard');
  const bad = await page.evaluate((z) => window.api.scripts.install({ source: z }), path.join(TMP, 'nao-existe.zip'));
  ok('Scripts: instalar algo que não existe dá erro claro', !bad.ok && /^SCRIPT_/.test(bad.error));
  // ajuda do contrato
  await page.click('#scrHelpBox summary');
  ok('Scripts: ajuda com o contrato (argumentos, job.json, PROGRESS, códigos de saída)', /--input/.test(await page.innerText('#scrHelpBody')) && /PROGRESS/.test(await page.innerText('#scrHelpBody')) && /job\.json/.test(await page.innerText('#scrHelpBody')));
  // desfazer o aceite bloqueia de novo
  await page.uncheck('#scrAck'); await sleep(300);
  ok('Scripts: desmarcar o aviso bloqueia de novo', await page.isDisabled('#aiGo') && !(await page.evaluate(() => window.api.scripts.list().then((r) => r.acknowledged))));
  await closeApp(app);

  // abrir o painel e fechar o app logo em seguida (listagem de placas ainda em andamento) não deixa temporários
  for (let k = 0; k < 3; k++) { ({ app, page } = await launch({ ud: 'ud-rapido' })); await openAi(page); await closeApp(app); }
  await sleep(300);
  const leftover = fs.readdirSync(os.tmpdir()).filter((f) => /^nyangif-(ai|scr)-/.test(f) && !TEMPS0.has(f));
  ok('Nenhuma pasta temporária deixada para trás depois de fechar o app', !leftover.length, leftover.join(','));
  if (leftover.length) for (const ud of fs.readdirSync(TMP).filter((d) => d.startsWith('ud'))) { const f = path.join(TMP, ud, 'nyangif.log'); if (fs.existsSync(f)) console.log(`--- ${ud}/nyangif.log (temp)\n` + fs.readFileSync(f, 'utf8').split('\n').filter((l) => /temp|tempor/.test(l)).slice(-60).join('\n')); }
  ok('Sem erros no console ou no processo principal', errors.length === 0, errors.slice(0, 5).join(' | '));
  fs.rmSync(TMP, { recursive: true, force: true });
  const passed = results.filter((r) => r.pass).length;
  console.log(`\n${passed}/${results.length} verificações passaram.`);
  process.exit(passed === results.length ? 0 : 1);
})().catch((e) => { console.error('FALHA', e); process.exit(1); });
