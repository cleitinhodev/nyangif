/*
 * Teste ponta a ponta (Playwright + Electron). Rode sob um display X, de preferência com um gerenciador de janelas
 * (para o teste de tela cheia):
 *   Xvfb :99 -screen 0 1440x900x24 & DISPLAY=:99 xfwm4 & DISPLAY=:99 node tests/e2e.js
 * Requer Pillow (python3) para gerar as amostras e conferir os quadros exportados.
 */
const { _electron } = require('playwright-core');
const path = require('path'), fs = require('fs'), { execSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const UD = '/tmp/giflib-e2e-userdata';
const SMALL = '/tmp/giflib-e2e-small';
const BIG = '/tmp/giflib-e2e-big';
const SHOTS = path.join(ROOT, 'screenshots');
fs.mkdirSync(SHOTS, { recursive: true });
fs.rmSync(UD, { recursive: true, force: true });

const results = [], errors = [];
const ok = (name, cond, extra = '') => { results.push({ name, pass: !!cond }); console.log(`${cond ? '✔' : '✘'} ${name}${extra ? ' — ' + extra : ''}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function launch() {
  const app = await _electron.launch({ executablePath: require('electron'), args: [ROOT, '--no-sandbox'], env: { ...process.env, GIFLIB_USERDATA: UD } });
  app.process().stderr.on('data', (d) => { const s = String(d); if (/error/i.test(s) && !/dbus|gles|viz|gpu|vaapi|egl|gbm|DevTools|angle|libva/i.test(s)) errors.push('[main] ' + s.trim()); });
  const page = await app.firstWindow();
  page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') errors.push(`[${m.type()}] ${m.text()} @${(m.location().url || '').slice(0, 90)}`); });
  page.on('pageerror', (e) => errors.push('[pageerror] ' + e.message));
  await page.waitForSelector('#btnSelect');
  return { app, page };
}
const stubOpen = (app, folder) => app.evaluate(({ dialog }, f) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [f] }); }, folder);
const stats = (page) => page.evaluate(() => __giflib.lib.stats());
const mem = async (app) => app.evaluate(({ app }) => app.getAppMetrics().map((m) => ({ type: m.type, ws: m.memory.workingSetSize, priv: m.memory.privateBytes || 0 })));
const rendererMB = async (app) => { const m = (await mem(app)).filter((x) => x.type === 'Tab'); return Math.round(m.reduce((a, x) => a + (x.priv || x.ws), 0) / 1024); };

// Conta quais tiles realmente cruzam a área visível (+ margem de 120px do IntersectionObserver), de forma independente da lib.
const visibleTruth = (page) => page.evaluate(() => {
  const sc = document.querySelector('#scroll').getBoundingClientRect();
  let vis = 0, offWithGif = 0, offTotal = 0, visWithoutGif = 0;
  document.querySelectorAll('.tile:not(.leaving)').forEach((t) => {
    const r = t.getBoundingClientRect();
    const inter = r.bottom > sc.top - 120 && r.top < sc.bottom + 120;
    const strictOff = r.bottom < sc.top - 140 || r.top > sc.bottom + 140;
    const img = t.querySelector('img'); const s = img ? (img.getAttribute('src') || '') : '';
    if (inter) { vis++; if (!s.startsWith('gifapp:') && !t.classList.contains('bad')) visWithoutGif++; }
    if (strictOff) { offTotal++; if (s.startsWith('gifapp:')) offWithGif++; }
  });
  return { vis, offTotal, offWithGif, visWithoutGif };
});

// Verifica se o tile está de fato animando: tira capturas do elemento em instantes diferentes e compara.
const isAnimating = async (page, sel) => {
  const el = page.locator(sel); const seen = new Set();
  for (let i = 0; i < 6; i++) { seen.add((await el.screenshot()).toString('base64')); await sleep(110); }
  return seen.size > 1;
};

(async () => {
  // ---------- amostras ----------
  fs.rmSync(SMALL, { recursive: true, force: true }); fs.rmSync(BIG, { recursive: true, force: true });
  execSync(`python3 ${ROOT}/tools/gerar_amostras.py ${SMALL} 40`);
  // pasta grande: ~1500 GIFs (cópias dos pequenos, com cabeçalhos de tamanhos variados) + subpasta
  fs.mkdirSync(BIG + '/sub', { recursive: true });
  const base = fs.readdirSync(SMALL).filter((f) => /^amostra_/.test(f));
  for (let i = 0; i < 1500; i++) fs.copyFileSync(path.join(SMALL, base[i % base.length]), path.join(BIG, `g${String(i).padStart(5, '0')}_${base[i % base.length]}`));
  for (let i = 0; i < 20; i++) fs.copyFileSync(path.join(SMALL, base[i]), path.join(BIG, 'sub', `s${i}.gif`));

  // ---------- 1. tela inicial ----------
  let { app, page } = await launch();
  await page.setViewportSize ? null : null;
  const homeText = await page.innerText('#home');
  ok('Tela inicial em português com botão de selecionar pasta', /Selecionar pasta/.test(homeText) && /NyanGIF/.test(homeText));
  ok('Ícone do app carrega na tela inicial', await page.locator('#home .logo').evaluate((img) => img.complete && img.naturalWidth > 16));
  await page.click('#btnHomeAbout');
  await page.waitForSelector('#about:not(.hidden)');
  const aboutUrls = await page.evaluate(() => ['aboutSite','aboutRepo','aboutDonate'].map((id) => document.getElementById(id).dataset.url));
  ok('Janela Sobre tem Site, Repositório e Donate nessa ordem', aboutUrls[0] === 'https://www.bugzinho.com/' && aboutUrls[1] === 'https://github.com/cleitinhodev/nyangif' && aboutUrls[2] === 'https://www.bugzinho.com/donate', JSON.stringify(aboutUrls));
  ok('Sobre mostra o nome NyanGIF', /NyanGIF/.test(await page.innerText('#about')));
  await page.screenshot({ path: path.join(SHOTS, '08-sobre.png') });
  await page.click('#aboutClose');
  ok('Sobre fecha', await page.isHidden('#about'));
  ok('Sem "última pasta" na primeira execução', await page.isHidden('#lastBox'));
  await page.screenshot({ path: path.join(SHOTS, '01-inicio.png') });

  // ---------- 2. biblioteca ----------
  await stubOpen(app, SMALL);
  await page.click('#btnSelect');
  await page.waitForSelector('.tile img', { timeout: 10000 });
  await sleep(1500);
  let s = await stats(page);
  ok('Biblioteca lista os 44 .gif da pasta (43 válidos + 1 inválido)', s.total === 44, JSON.stringify(s));
  ok('Layout em linhas justificadas: tiles preenchem a largura', await page.evaluate(() => {
    const W = document.querySelector('#canvas').clientWidth; const rows = {};
    document.querySelectorAll('.tile').forEach((t) => { const k = t.style.top; (rows[k] ||= []).push(t); });
    const keys = Object.keys(rows).sort((a, b) => parseFloat(a) - parseFloat(b)); keys.pop(); // ignora a última linha
    return keys.length > 2 && keys.every((k) => { const r = rows[k]; const right = Math.max(...r.map((t) => parseFloat(t.style.left) + parseFloat(t.style.width))); return Math.abs(right - W) <= 1; });
  }));
  ok('Tiles mantêm a proporção do GIF (cabeçalho lido corretamente)', await page.evaluate(() => {
    let bad = 0, n = 0; document.querySelectorAll('.tile:not(.bad)').forEach((t) => { const [w, h] = t._item ? [t._item.w, t._item.h] : [0, 0]; const tw = parseFloat(t.style.width), th = parseFloat(t.style.height); n++; if (Math.abs(tw / th - w / h) / (w / h) > 0.04) bad++; });
    return n > 5 && bad === 0;
  }));
  await page.fill('#filter', 'invalido'); await sleep(300);
  ok('Tile do GIF inválido é mostrado como inválido', (await page.locator('.tile.bad').count()) === 1 && /inválido/.test(await page.locator('.tile.bad').innerText()));
  await page.fill('#filter', ''); await sleep(300);
  const tv = await visibleTruth(page);
  ok('Todos os tiles visíveis estão com o GIF real carregado', tv.visWithoutGif === 0, JSON.stringify(tv));
  ok('GIF visível está realmente animando', (await isAnimating(page, '.tile[data-i="0"]')) === true);
  await page.screenshot({ path: path.join(SHOTS, '02-biblioteca.png') });
  await page.selectOption('#themeSel', 'light');
  await sleep(200);
  ok('Tema claro aplica data-theme=light', await page.evaluate(() => document.body.dataset.theme) === 'light');
  await page.screenshot({ path: path.join(SHOTS, '09-tema-claro.png') });
  await page.selectOption('#themeSel', 'dark');
  await page.click('#scroll');
  await page.click('.tile:not(.bad) .fav-btn');
  await sleep(200);
  const favs = await page.evaluate(() => (__giflib.settings.favorites || []).length);
  ok('Marcar favorito pelo botão da miniatura', favs >= 1, 'n=' + favs);
  await page.click('#sideFav'); await sleep(250);
  ok('Filtro de favoritos reduz a lista', (await stats(page)).total > 0 && (await stats(page)).total < 44);
  await page.click('#sideAll'); await sleep(200);
  ok('Voltar a toda a biblioteca restaura os 44 itens', (await stats(page)).total === 44);

  // ---------- 3. pasta grande: virtualização + pausa fora da tela ----------
  const t0 = Date.now();
  await stubOpen(app, BIG);
  await page.click('#btnChange'); await page.click('#btnSelect');
  await page.waitForFunction(() => __giflib.lib.items.length > 0, null, { timeout: 30000 });
  const tScan = Date.now() - t0;
  await page.waitForSelector('.tile img'); await sleep(1200);
  s = await stats(page);
  ok('Pasta com 1500 GIFs abre rápido', s.total === 1500 && tScan < 4000, `${tScan} ms`);
  ok('Virtualização: só uma fração dos 1500 tiles existe no DOM', s.rendered < 150 && s.rendered > 5, JSON.stringify(s));
  const mem0 = await rendererMB(app);
  // rola pela biblioteca inteira em passos, conferindo a cada passo
  const total = s.totalHeight; let worst = { gif: 0, offWithGif: 0, visWithoutGif: 0 }; let maxRendered = 0, maxGif = 0;
  const memSamples = [];
  for (let y = 0, step = 0; y < total; y += 900, step++) {
    await page.evaluate((y) => { document.querySelector('#scroll').scrollTop = y; }, y);
    await sleep(160);
    const st = await stats(page), t = await visibleTruth(page);
    maxRendered = Math.max(maxRendered, st.rendered); maxGif = Math.max(maxGif, st.gifSrc);
    worst.offWithGif = Math.max(worst.offWithGif, t.offWithGif); worst.visWithoutGif = Math.max(worst.visWithoutGif, t.visWithoutGif);
    if (step % 12 === 0) memSamples.push(await rendererMB(app));
  }
  ok('Nenhum tile fora da tela mantém o GIF animado carregado (varredura completa)', worst.offWithGif === 0, JSON.stringify(worst));
  ok('Todo tile visível tem o GIF real (sem tile parado na tela)', worst.visWithoutGif === 0);
  ok('Máximo de elementos no DOM e GIFs ativos ao mesmo tempo ficou pequeno', maxRendered < 150 && maxGif < 80, `DOM máx=${maxRendered}, GIFs ativos máx=${maxGif}`);
  const memPeak = await rendererMB(app);
  await sleep(3000); // aguarda a liberação automática de cache ao parar de rolar
  const mem1 = await rendererMB(app);
  ok('Memória do renderizador não cresce com o tamanho da pasta e é liberada ao parar de rolar', mem1 < mem0 + 250 && mem1 < memPeak, `início=${mem0} MB, pico=${memPeak} MB, após parar=${mem1} MB, amostras=${memSamples.join('/')} MB`);
  // um tile visível que sai da tela perde o GIF
  await page.evaluate(() => { document.querySelector('#scroll').scrollTop = 0; }); await sleep(500);
  const idxBefore = await page.evaluate(() => { const t = document.querySelector('.tile[data-i="0"]'); return t && t.querySelector('img').getAttribute('src').slice(0, 7); });
  ok('Tile 0 visível no topo carrega o GIF (gifapp:)', idxBefore === 'gifapp:');
  ok('Depois da varredura e da liberação de cache, o GIF visível continua animando', (await isAnimating(page, '.tile[data-i="0"]')) === true);
  await page.evaluate(() => { document.querySelector('#scroll').scrollTop = 40000; }); await sleep(600);
  ok('Ao rolar para longe, o tile 0 sai do DOM (src liberado)', (await page.locator('.tile[data-i="0"]').count()) === 0);
  // zona de folga (renderizado mas fora da tela): sem GIF, com miniatura estática ou vazio
  const buf = await page.evaluate(() => { const sc = document.querySelector('#scroll').getBoundingClientRect(); const out = []; document.querySelectorAll('.tile').forEach((t) => { const r = t.getBoundingClientRect(); if (r.bottom < sc.top - 140 || r.top > sc.bottom + 140) { const s = (t.querySelector('img').getAttribute('src') || '-').slice(0, 5); out.push(s); } }); return { n: out.length, kinds: [...new Set(out)] }; });
  ok('Tiles na zona de folga usam miniatura estática (blob:) ou nada — nunca o GIF', buf.n > 0 && buf.kinds.every((k) => k === 'blob:' || k === '-'), JSON.stringify(buf));
  // CDP: contagem de nós/listeners para checar vazamento
  const cdp = await app.context().newCDPSession(page);
  await cdp.send('Performance.enable');
  const m = (await cdp.send('Performance.getMetrics')).metrics.reduce((a, x) => (a[x.name] = x.value, a), {});
  ok('DOM do renderizador pequeno (sem vazamento de tiles)', m.Nodes < 5000, `Nodes=${m.Nodes}, JSHeap=${Math.round(m.JSHeapUsedSize / 1048576)} MB`);
  await cdp.detach();
  await page.evaluate(() => { document.querySelector('#scroll').scrollTop = 0; }); await sleep(500);
  await page.screenshot({ path: path.join(SHOTS, '03-biblioteca-1500.png') });

  // filtro e ordenação
  await page.fill('#filter', 'nada-corresponde'); await sleep(300);
  ok('Filtro sem resultados mostra mensagem', (await stats(page)).total === 0 && /Nenhum GIF corresponde/.test(await page.innerText('#empty')));
  await page.fill('#filter', '300x225'); await sleep(300);
  const nFilt = (await stats(page)).total; ok('Filtro retorna apenas os GIFs correspondentes', nFilt > 0 && nFilt < 1500, 'n=' + nFilt);
  await page.fill('#filter', '');
  await page.selectOption('#sort', 'size-desc'); await sleep(300);
  const first = await page.evaluate(() => __giflib.lib.items[0].size), last = await page.evaluate(() => __giflib.lib.items.at(-1).size);
  ok('Ordenação por tamanho', first >= last);
  await page.check('#libRecursive'); await page.waitForFunction(() => __giflib.lib.items.length === 1520, null, { timeout: 15000 });
  ok('Opção "Subpastas" inclui GIFs de subpastas (1520)', true);
  await page.uncheck('#libRecursive'); await page.waitForFunction(() => __giflib.lib.items.length === 1500, null, { timeout: 15000 });
  await page.selectOption('#sort', 'name-asc');

  // ---------- 4. visualizador ----------
  await stubOpen(app, SMALL);
  await page.click('#btnChange'); await page.click('#btnSelect');
  await page.waitForSelector('.tile img'); await sleep(800);
  await page.fill('#filter', 'teste_quadros'); await sleep(300);
  await page.click('.tile[data-i="0"]');
  await page.waitForFunction(() => __giflib.viewer.n > 0, null, { timeout: 8000 });
  const v1 = await page.evaluate(() => ({ n: __giflib.viewer.n, w: __giflib.viewer.w, h: __giflib.viewer.h, cw: document.querySelector('#vCanvas').width, name: document.querySelector('#vName').textContent }));
  ok('Visualizador abre e decodifica quadros (12 quadros, 200×120)', v1.n === 12 && v1.w === 200 && v1.h === 120 && v1.cw === 200, JSON.stringify(v1));
  ok('Biblioteca para todas as animações enquanto o visualizador está aberto', (await stats(page)).gifSrc === 0);
  await page.screenshot({ path: path.join(SHOTS, '04-visualizador.png') });
  // temporização: 12 quadros de 100/200 ms = 1800 ms por volta
  const lapTime = (speed) => page.evaluate(async () => {
    const v = __giflib.viewer; return await new Promise((resolve) => {
      let last = v.idx, t0 = null, seen = 0; const t = performance.now();
      const loop = () => { if (v.idx !== last) { if (v.idx === 0 && seen > 0) { resolve(performance.now() - t0); return; } if (v.idx === 1 && t0 === null) { t0 = performance.now(); seen = 1; } last = v.idx; } if (performance.now() - t > 9000) { resolve(-1); return; } requestAnimationFrame(loop); };
      loop();
    });
  });
  // 1× : mede de 1 -> 0 (volta de 11 quadros... usa tempo total até reiniciar)
  const lap1 = await page.evaluate(async () => {
    const v = __giflib.viewer; const times = []; let last = -1; const t0 = performance.now();
    await new Promise((res) => { const loop = () => { if (v.idx !== last) { times.push([v.idx, performance.now()]); last = v.idx; } if (performance.now() - t0 > 4200) return res(); requestAnimationFrame(loop); }; loop(); });
    const starts = times.filter((x) => x[0] === 0); return starts.length >= 2 ? starts[1][1] - starts[0][1] : -1;
  });
  ok('Atrasos por quadro respeitados em 1× (volta ≈ 1800 ms)', lap1 > 1650 && lap1 < 2050, `${Math.round(lap1)} ms`);
  await page.click('#vFaster'); await page.click('#vFaster'); // 1× -> 1,5× -> 2×
  ok('Rótulo de velocidade mostra 2×', (await page.innerText('#vSpeed')) === '2×');
  const lap2 = await page.evaluate(async () => {
    const v = __giflib.viewer; const times = []; let last = -1; const t0 = performance.now();
    await new Promise((res) => { const loop = () => { if (v.idx !== last) { times.push([v.idx, performance.now()]); last = v.idx; } if (performance.now() - t0 > 3000) return res(); requestAnimationFrame(loop); }; loop(); });
    const starts = times.filter((x) => x[0] === 0); return starts.length >= 2 ? starts[1][1] - starts[0][1] : -1;
  });
  ok('Velocidade 2× reduz a volta pela metade (≈ 900 ms)', lap2 > 800 && lap2 < 1050, `${Math.round(lap2)} ms`);
  await page.click('#vSpeed'); ok('Clicar no rótulo volta a 1×', (await page.innerText('#vSpeed')) === '1×');
  for (let i = 0; i < 3; i++) await page.click('#vSlower'); ok('Velocidade mínima 0,25×', (await page.innerText('#vSpeed')) === '0,25×' && (await page.isDisabled('#vSlower')));
  for (let i = 0; i < 7; i++) await page.click('#vFaster'); ok('Velocidade máxima 4×', (await page.innerText('#vSpeed')) === '4×' && (await page.isDisabled('#vFaster')));
  await page.click('#vSpeed');
  // pausar / quadro a quadro
  await page.click('#vPlay'); await sleep(200);
  let i0 = await page.evaluate(() => __giflib.viewer.idx); await sleep(500);
  ok('Pausar interrompe a animação', (await page.evaluate(() => __giflib.viewer.idx)) === i0 && !(await page.evaluate(() => __giflib.viewer.playing)));
  await page.click('#vFrameFwd'); await sleep(100);
  ok('Próximo quadro avança 1', (await page.evaluate(() => __giflib.viewer.idx)) === (i0 + 1) % 12);
  await page.click('#vFrameBack'); await page.click('#vFrameBack'); await sleep(100);
  ok('Quadro anterior recua (com volta circular)', (await page.evaluate(() => __giflib.viewer.idx)) === (i0 + 11) % 12);
  await page.keyboard.press('ArrowRight'); await sleep(100);
  ok('Seta → avança quadro', (await page.evaluate(() => __giflib.viewer.idx)) === i0);
  await page.keyboard.press('ArrowLeft'); await sleep(100);
  ok('Seta ← recua quadro', (await page.evaluate(() => __giflib.viewer.idx)) === (i0 + 11) % 12);
  await page.fill('#vSlider', '7'); await sleep(150);
  ok('Slider vai ao quadro 8 e o contador mostra "Quadro 8 / 12"', /Quadro 8 \/ 12/.test(await page.innerText('#vCounter')));

  // exportar quadro e comparar com Pillow
  const outPng = '/tmp/giflib-e2e-frame8.png'; fs.rmSync(outPng, { force: true });
  await app.evaluate(({ dialog }, p) => { dialog.showSaveDialog = async (_w, o) => { globalThis.__saveOpts = o; return { canceled: false, filePath: p }; }; }, outPng);
  await page.click('#vExport'); await page.waitForFunction(() => /exportado/.test(document.querySelector('#toast').textContent), null, { timeout: 5000 });
  const defName = await app.evaluate(() => globalThis.__saveOpts.defaultPath);
  ok('Exportação grava PNG e sugere nome "..._quadro_008.png"', fs.existsSync(outPng) && /teste_quadros_quadro_008\.png$/.test(defName), defName);
  const cmp = execSync(`python3 - <<'PY'
from PIL import Image, ImageChops
g = Image.open('${SMALL}/teste_quadros.gif'); g.seek(7)
a = g.convert('RGBA'); b = Image.open('${outPng}').convert('RGBA')
print(b.size == a.size, sum(ImageChops.difference(a, b).convert('L').histogram()[8:]))
PY`).toString().trim();
  ok('PNG exportado é idêntico ao quadro 8 do GIF (conferido com Pillow)', cmp === 'True 0', cmp);

  // zoom
  const sc0 = await page.evaluate(() => __giflib.viewer.scale);
  await page.click('#v100'); ok('Botão 100% leva a escala a 1', (await page.evaluate(() => __giflib.viewer.scale)) === 1);
  await page.click('#vZoomIn'); ok('Zoom + aumenta', (await page.evaluate(() => __giflib.viewer.scale)) > 1.2);
  await page.click('#vFit'); ok('Ajustar volta ao modo ajustado', (await page.evaluate(() => __giflib.viewer.fit)) === true && Math.abs((await page.evaluate(() => __giflib.viewer.scale)) - sc0) < 0.01);
  const box = await page.locator('#vStage').boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2); await page.mouse.wheel(0, -400); await sleep(100);
  ok('Roda do mouse dá zoom', (await page.evaluate(() => __giflib.viewer.scale)) > sc0 * 1.3 && (await page.evaluate(() => __giflib.viewer.fit)) === false);
  const tx0 = await page.evaluate(() => __giflib.viewer.tx);
  await page.mouse.down(); await page.mouse.move(box.x + box.width / 2 + 80, box.y + box.height / 2 + 30, { steps: 4 }); await page.mouse.up();
  ok('Arrastar move a imagem', Math.abs((await page.evaluate(() => __giflib.viewer.tx)) - tx0 - 80) < 2);
  await page.keyboard.press('0');

  // tela cheia
  await page.click('#vFs'); await sleep(1200);
  const fs1 = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].isFullScreen());
  ok('Botão "Tela cheia" ativa a tela cheia', fs1 === true && (await page.evaluate(() => document.querySelector('#viewer').classList.contains('fullscreen'))));
  await page.screenshot({ path: path.join(SHOTS, '05-tela-cheia.png') });
  await sleep(3200);
  ok('Em tela cheia a barra some após alguns segundos parado', await page.evaluate(() => document.querySelector('#viewer').classList.contains('idle')));
  await page.keyboard.press('F11'); await sleep(1200);
  ok('F11 sai da tela cheia', (await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].isFullScreen())) === false);
  await page.keyboard.press('F11'); await sleep(1000);
  ok('F11 entra em tela cheia', (await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].isFullScreen())) === true);
  await page.keyboard.press('Escape'); await sleep(1000);
  ok('Esc fecha o visualizador (e sai da tela cheia)', (await page.isHidden('#viewer')) && (await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].isFullScreen())) === false);
  await sleep(600);
  ok('Ao fechar, os GIFs visíveis voltam a animar', (await stats(page)).gifSrc > 0);

  // navegação entre GIFs e GIF transparente / pesado
  await page.fill('#filter', ''); await sleep(300);
  await page.evaluate(() => { const i = __giflib.lib.items.findIndex((x) => x.name === 'transparente.gif'); __giflib.lib.onOpen(i); });
  await page.waitForFunction(() => __giflib.viewer.n === 20, null, { timeout: 8000 }); ok('GIF com transparência (20 quadros) abre', true);
  const nm = await page.innerText('#vName');
  ok('Último GIF da lista: botão "próximo GIF" desabilitado', await page.isDisabled('#vNextGif'));
  // quadro exportado de GIF com transparência/disposal=2 confere com o Pillow
  const outPng2 = '/tmp/giflib-e2e-transp.png'; fs.rmSync(outPng2, { force: true });
  await app.evaluate(({ dialog }, p) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath: p }); }, outPng2);
  await page.evaluate(async () => {
    if (document.activeElement) document.activeElement.blur();
    const el = document.querySelector('#toast'); el.textContent = ''; el.classList.add('hidden');
    await __giflib.viewer.seek(4);
  });
  await page.keyboard.press('s');
  await page.waitForFunction(() => /exportado/.test(document.querySelector('#toast').textContent) && !document.querySelector('#toast').classList.contains('hidden'), null, { timeout: 5000 });
  const fidx = await page.evaluate(() => __giflib.viewer.idx);
  const cmp2 = execSync(`python3 - <<'PY'
from PIL import Image, ImageChops
g = Image.open('${SMALL}/transparente.gif'); g.seek(${fidx})
a = g.convert('RGBA'); b = Image.open('${outPng2}').convert('RGBA')
d = ImageChops.difference(a, b)
print(b.size == a.size, sum(d.convert('L').histogram()[24:]))
PY`).toString().trim();
  ok('Quadro exportado de GIF transparente (disposal 2) confere com o Pillow (tecla S)', cmp2 === 'True 0', `quadro ${fidx + 1}: ${cmp2}`);
  await page.keyboard.press('ArrowUp'); await page.waitForFunction((n) => document.querySelector('#vName').textContent !== n, nm, { timeout: 8000 });
  ok('Seta ↑ vai ao GIF anterior', (await page.innerText('#vName')) !== nm);
  await page.keyboard.press('ArrowDown'); await page.waitForFunction((n) => document.querySelector('#vName').textContent === n, nm, { timeout: 8000 });
  ok('Seta ↓ vai ao próximo GIF', (await page.innerText('#vName')) === nm);
  await page.keyboard.press('Escape');
  await page.evaluate(() => { const i = __giflib.lib.items.findIndex((x) => x.name === 'pesado_1280x720.gif'); __giflib.lib.onOpen(i); });
  await page.waitForFunction(() => __giflib.viewer.n === 90, null, { timeout: 15000 });
  const memBefore = await rendererMB(app); await sleep(4000);
  const heavy = await page.evaluate(() => ({ cache: __giflib.viewer.cache.size, max: __giflib.viewer.maxCache }));
  const memHeavy = await rendererMB(app);
  ok('GIF pesado (90 quadros 1280×720) reproduz com cache limitado', heavy.cache <= heavy.max, `${JSON.stringify(heavy)}; memória ${memBefore}→${memHeavy} MB`);
  await page.screenshot({ path: path.join(SHOTS, '06-visualizador-pesado.png') });
  await page.keyboard.press('Escape');
  await page.evaluate(() => { const i = __giflib.lib.items.findIndex((x) => x.name === 'invalido.gif'); __giflib.viewer.open(__giflib.lib.items, i); });
  await sleep(800); ok('GIF inválido mostra mensagem de erro (sem travar)', /Não foi possível abrir/.test(await page.innerText('#vMsg')));
  await page.keyboard.press('Escape');

  // ---------- 5. lembrar última pasta ----------
  const cfg = JSON.parse(fs.readFileSync(path.join(UD, 'config.json'), 'utf8'));
  ok('Última pasta salva nas configurações', cfg.lastFolder === SMALL, cfg.lastFolder);
  await app.close();
  ({ app, page } = await launch());
  ok('Ao reabrir o app, oferece "Reabrir última pasta"', await page.isVisible('#lastBox') && (await page.innerText('#lastPath')).includes(SMALL));
  await page.screenshot({ path: path.join(SHOTS, '07-inicio-ultima-pasta.png') });
  await page.click('#btnReopen'); await page.waitForSelector('.tile img', { timeout: 10000 });
  ok('Reabrir última pasta funciona', (await stats(page)).total === 44);
  await app.close();

  // ---------- resultado ----------
  const real = errors.filter((e) => !/Autofill|Electron Security Warning/i.test(e));
  ok('Nenhum erro/aviso no console do app', real.length === 0, real.slice(0, 5).join(' | '));
  const fail = results.filter((r) => !r.pass);
  console.log(`\n${results.length - fail.length}/${results.length} verificações passaram.`);
  process.exit(fail.length ? 1 : 0);
})().catch((e) => { console.error('FALHA NO TESTE:', e); process.exit(2); });
