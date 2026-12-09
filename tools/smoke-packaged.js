/*
 * Teste rápido de um build empacotado (Linux): abre a biblioteca, o visualizador, o painel Melhorar,
 * instala os scripts de exemplo e roda um deles. Nada é baixado.
 *   DISPLAY=:97 node tools/smoke-packaged.js <executável> <pasta-com-gifs> [rótulo]
 */
'use strict';
const { _electron } = require('playwright-core');
const path = require('path'), fs = require('fs');
const [EXE, SRC, LABEL = 'build'] = process.argv.slice(2);
const TMP = '/tmp/nyangif-smoke-' + LABEL.replace(/\W+/g, '-'), LIB = path.join(TMP, 'lib'), UD = path.join(TMP, 'ud');
fs.rmSync(TMP, { recursive: true, force: true }); fs.mkdirSync(LIB, { recursive: true });
for (const f of fs.readdirSync(SRC).filter((x) => /\.(gif|webp)$/i.test(x)).slice(0, 12)) fs.copyFileSync(path.join(SRC, f), path.join(LIB, f));
const res = []; const ok = (n, c, x = '') => { res.push(!!c); console.log(`${c ? '✔' : '✘'} [${LABEL}] ${n}${x ? ' — ' + x : ''}`); };
const errors = [];
(async () => {
  const app = await _electron.launch({ executablePath: EXE, args: ['--no-sandbox'], env: { ...process.env, GIFLIB_USERDATA: UD, GIFLIB_NO_DIALOGS: '1', NYANGIF_NO_SHELL_OPEN: '1', NYANGIF_FORCE_LOCALE: 'en-US' } });
  const page = await app.firstWindow();
  page.on('pageerror', (e) => errors.push(e.message)); page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('dialog', (d) => d.accept().catch(() => {}));
  await page.waitForFunction(() => !!window.__giflib, null, { timeout: 30000 });
  const info = await app.evaluate(({ app }) => ({ v: app.getVersion(), packaged: app.isPackaged, name: app.getName() }));
  ok('App empacotado abre (versão, nome)', info.v === '1.0.0' && info.packaged && info.name === 'NyanGIF', JSON.stringify(info));
  ok('Interface em inglês (sistema en-US)', (await page.innerText('#btnSelect')) === 'Select folder');
  await app.evaluate(({ dialog }, v) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [v] }); }, LIB);
  await page.click('#btnSelect'); await page.waitForSelector('.tile img', { timeout: 30000 });
  await page.waitForFunction(() => __giflib.lib.items.length >= 12, null, { timeout: 30000 });
  ok('Biblioteca abre com os GIFs do pacote', true, `${await page.evaluate(() => __giflib.lib.items.length)} itens`);
  await page.click('#sideCollapse'); await page.waitForTimeout(600);
  ok('Barra lateral recolhe', await page.evaluate(() => document.querySelector('#sidebar').getBoundingClientRect().width < 1));
  await page.click('#sideExpand'); await page.waitForTimeout(600);
  await page.evaluate(() => { const it = __giflib.lib.items; __giflib.viewer.open(it, 0); });
  await page.waitForFunction(() => __giflib.viewer.item && __giflib.viewer.n > 0, null, { timeout: 30000 });
  ok('Visualizador decodifica o GIF', true, `${await page.evaluate(() => __giflib.viewer.n)} quadros`);
  await page.click('#vAi'); await page.waitForFunction(() => !!__giflib.aiUI.status, null, { timeout: 30000 });
  const inst = await page.innerText('#aiInstall');
  ok('Painel Melhorar: ferramenta de IA aponta para o pacote oficial de Linux (411,3 MB do zip ubuntu)', /411\.3 MB|411,3 MB/.test(inst), inst);
  const plat = await app.evaluate(() => process.platform);
  ok('Plataforma do processo é linux', plat === 'linux');
  await page.click('#aiOpenModels'); await page.waitForTimeout(400);
  ok('Abrir pasta dos modelos cria a pasta', fs.existsSync(path.join(UD, 'ai-tools')));
  await page.check('#scrAck'); await page.click('#scrExamples');
  await page.waitForSelector('.ai-card[data-script="exemplo-cores-js"]', { timeout: 15000 });
  ok('Exemplos instalados a partir do app.asar', fs.existsSync(path.join(UD, 'scripts', 'exemplo-nearest-python', 'run.sh')) && (fs.statSync(path.join(UD, 'scripts', 'exemplo-nearest-python', 'run.sh')).mode & 0o111) !== 0);
  await page.check('input[name="aiTool"][value="script:exemplo-cores-js"]');
  await page.click('#aiGo');
  await page.waitForFunction(() => !__giflib.aiUI.busy && document.querySelector('#aiStatus').textContent !== '', null, { timeout: 120000 });
  ok('Script de exemplo roda com o Node embutido do app empacotado ({node})', await page.isVisible('#aiResult'), (await page.innerText('#aiStatus')) + ' | ' + (await page.innerText('#aiResultInfo')));
  const proc = app.process(); const ex = new Promise((r) => proc.once('exit', r));
  await app.close().catch(() => {}); await Promise.race([ex, new Promise((r) => setTimeout(r, 15000))]);
  ok('Sem erros no console', errors.length === 0, errors.slice(0, 3).join(' | '));
  fs.rmSync(TMP, { recursive: true, force: true });
  console.log(`${res.filter(Boolean).length}/${res.length} [${LABEL}]`);
  process.exit(res.every(Boolean) ? 0 : 1);
})().catch((e) => { console.error('FALHA', e); process.exit(1); });
