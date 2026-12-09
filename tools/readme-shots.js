/*
 * Gera as capturas do README (docs/screenshots/*.webp) com o app de verdade num display virtual.
 *   DISPLAY=:97 node tools/readme-shots.js <pasta-com-gifs>
 * Usa uma cópia temporária da pasta (nada é alterado nela) e perfis temporários (NyanGIF de verdade não é tocado).
 */
'use strict';
const { _electron } = require('playwright-core');
const path = require('path'), fs = require('fs'), { execFileSync } = require('child_process');
const ROOT = path.resolve(__dirname, '..');
const SRC = process.argv[2];
if (!SRC || !fs.existsSync(SRC)) { console.error('uso: node tools/readme-shots.js <pasta-com-gifs>'); process.exit(2); }
const TMP = '/tmp/nyangif-readme-shots', LIB = path.join(TMP, 'GIFs'), RAW = path.join(TMP, 'raw'), OUT = path.join(ROOT, 'docs', 'screenshots');
fs.rmSync(TMP, { recursive: true, force: true }); fs.mkdirSync(LIB, { recursive: true }); fs.mkdirSync(RAW); fs.mkdirSync(OUT, { recursive: true });
for (const f of fs.readdirSync(SRC).filter((x) => /\.(gif|webp)$/i.test(x)).sort()) fs.copyFileSync(path.join(SRC, f), path.join(LIB, f));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const W = 1280, H = 800;

async function launch(ud, locale, theme) {
  const ud0 = path.join(TMP, ud); fs.mkdirSync(ud0, { recursive: true });
  fs.writeFileSync(path.join(ud0, 'config.json'), JSON.stringify({ settingsVersion: 2, lang: 'auto', theme, rowHeight: 200 }));
  const app = await _electron.launch({ executablePath: require('electron'), args: [ROOT, '--no-sandbox'], env: { ...process.env, NYANGIF_FORCE_LOCALE: locale, GIFLIB_USERDATA: ud0, GIFLIB_NO_DIALOGS: '1', NYANGIF_NO_SHELL_OPEN: '1' } });
  const page = await app.firstWindow();
  await page.waitForFunction(() => !!window.__giflib);
  await app.evaluate(({ BrowserWindow }, [w, h]) => { const win = BrowserWindow.getAllWindows()[0]; win.unmaximize(); win.setContentSize(w, h); win.center(); }, [W, H]);
  await app.evaluate(({ dialog }, v) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [v] }); }, LIB);
  page.on('dialog', (d) => d.accept().catch(() => {}));
  await sleep(400);
  await page.click('#btnSelect'); await page.waitForSelector('.tile img');
  await page.waitForFunction(() => __giflib.lib.items.length > 10);
  await sleep(3500); // miniaturas e animações visíveis carregadas
  return { app, page };
}
// caminhos temporários do perfil de captura viram o caminho padrão do Linux (só na imagem)
const tidy = (page) => page.evaluate((tmp) => { for (const el of document.querySelectorAll('#aiModelsInfo, #aiInstall, .scr-meta')) for (const n of el.childNodes) if (n.nodeType === 3) n.textContent = n.textContent.split(tmp).join('~/.config/NyanGIF').replace(/~\/\.config\/NyanGIF\/ud-(pt|en)/g, '~/.config/NyanGIF'); for (const t of document.querySelectorAll('.toast')) t.style.visibility = 'hidden'; }, TMP);
async function shot(page, name) { await tidy(page); const f = path.join(RAW, name + '.png'); await page.screenshot({ path: f }); await page.evaluate(() => { for (const t of document.querySelectorAll('.toast')) t.style.visibility = ''; }); console.log('captura', name); }
async function closeApp(app) { const p = app.process(); const ex = new Promise((r) => (p.exitCode !== null ? r() : p.once('exit', r))); await app.close().catch(() => {}); await Promise.race([ex, sleep(15000)]); }

(async () => {
  let { app, page } = await launch('ud-pt', 'pt-BR', 'dark');
  await shot(page, 'biblioteca');
  await page.click('#sideCollapse'); await sleep(1500);
  await shot(page, 'barra-recolhida');
  await page.click('#sideExpand'); await sleep(800);
  const pick = (await page.evaluate(() => __giflib.lib.items.map((x) => x.name))).find((n) => /anime-girl-happy/.test(n)) || null;
  await page.evaluate((nm) => { const it = __giflib.lib.items; const i = Math.max(0, it.findIndex((x) => x.name === nm)); __giflib.viewer.open(it, i); }, pick);
  await page.waitForFunction(() => __giflib.viewer.item && __giflib.viewer.n > 0); await sleep(1800);
  await shot(page, 'visualizador');
  await page.click('#vAi'); await page.waitForSelector('#aiDlg:not(.hidden)'); await page.waitForFunction(() => !!__giflib.aiUI.status); await sleep(800);
  await shot(page, 'melhorar');
  await page.check('#scrAck'); await sleep(300);
  await page.click('#scrExamples'); await page.waitForSelector('.ai-card[data-script="exemplo-cores-js"]');
  await page.check('input[name="aiTool"][value="script:exemplo-cores-js"]'); await sleep(300);
  await page.evaluate(() => { const g = [...document.querySelectorAll('#aiDlg .ai-group')].find((h) => h.querySelector('[data-i18n="scrGroup"]')); g.scrollIntoView({ block: 'start' }); });
  await sleep(700);
  await shot(page, 'scripts');
  await closeApp(app);
  ({ app, page } = await launch('ud-en', 'en-US', 'light'));
  await shot(page, 'interface-ingles');
  await closeApp(app);
  // PNG -> WebP (qualidade 80): bem menor que PNG para capturas com animações coloridas
  for (const f of fs.readdirSync(RAW)) {
    const dst = path.join(OUT, f.replace(/\.png$/, '.webp'));
    execFileSync('python3', ['-c', 'import sys\nfrom PIL import Image\nIm=Image.open(sys.argv[1]).convert("RGB")\nIm.save(sys.argv[2],"WEBP",quality=80,method=6)', path.join(RAW, f), dst]);
    console.log(path.relative(ROOT, dst), Math.round(fs.statSync(dst).size / 1024) + ' KB');
  }
  fs.rmSync(TMP, { recursive: true, force: true });
})().catch((e) => { console.error('FALHA', e); process.exit(1); });
