/*
 * NyanGIF 1.0.0 — testes de unidade: idioma (resolução e chaves entre idiomas), contrato dos scripts
 * (manifesto, parâmetros, comando, protocolo do stdout, validação da saída), exemplos de script rodando de verdade
 * e modelos extras (Real-ESRGAN / RIFE).
 *   node tests/unit-100.js
 */
'use strict';
const path = require('path'), fs = require('fs'), os = require('os'), { execFileSync, spawnSync } = require('child_process');
const ROOT = path.resolve(__dirname, '..');
const locale = require(path.join(ROOT, 'src/main/locale.js'));
const scripts = require(path.join(ROOT, 'src/main/scripts.js'));
const png = require(path.join(ROOT, 'src/main/pngio.js'));
const { _internal: ai } = require(path.join(ROOT, 'src/main/aitools.js'));

const results = [];
const ok = (name, cond, extra = '') => { results.push(!!cond); console.log(`${cond ? '✔' : '✘'} ${name}${extra ? ' — ' + extra : ''}`); };
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'nyangif-unit100-'));
const pad = (i) => String(i).padStart(8, '0') + '.png';

(async () => {
  // ---------------- idioma ----------------
  const R = locale.resolveLang;
  ok('Idioma: sistema pt-BR → pt-BR; pt-PT → pt-BR', R('auto', ['pt-BR']) === 'pt-BR' && R('auto', ['pt-PT']) === 'pt-BR' && R('auto', ['pt']) === 'pt-BR');
  ok('Idioma: sistema en-US/en-GB → en', R('auto', ['en-US']) === 'en' && R('auto', ['en_GB']) === 'en');
  ok('Idioma: sem tradução (fr, de, zh) → inglês', R('auto', ['fr-FR']) === 'en' && R('auto', ['de-DE', 'zh-CN']) === 'en' && R('auto', []) === 'en' && R(undefined, undefined) === 'en');
  ok('Idioma: usa o primeiro idioma do sistema que tem tradução', R('auto', ['fr-FR', 'es-MX', 'en-US']) === 'es' && R('auto', ['ko', 'ja-JP']) === 'ja');
  ok('Idioma: escolha manual vence o sistema; valor inválido = automático', R('pt-BR', ['en-US']) === 'pt-BR' && R('en', ['pt-BR']) === 'en' && R('xx', ['pt-BR']) === 'pt-BR');
  ok('Textos do processo principal existem em todos os idiomas', locale.SUPPORTED.every((l) => Object.keys(locale.MAIN_STRINGS.en).every((k) => locale.MAIN_STRINGS[l] && locale.MAIN_STRINGS[l][k])));

  // chaves do renderer: todas as línguas têm as mesmas chaves, sem texto vazio e com os mesmos marcadores {x}
  globalThis.document = { documentElement: {}, querySelectorAll: () => [] };
  const i18n = await import(path.join(ROOT, 'src/renderer/i18n.js'));
  const L = i18n.LOCALES; const ids = Object.keys(L);
  const base = new Set([...Object.keys(L['pt-BR']), ...Object.keys(L.en)]);
  const missing = {};
  for (const id of ids) for (const k of base) if (L[id][k] == null || L[id][k] === '') (missing[id] = missing[id] || []).push(k);
  ok('i18n: nenhuma chave faltando entre pt-BR, en, es e ja', ids.length === 4 && !Object.keys(missing).length, Object.entries(missing).map(([id, ks]) => `${id}: ${ks.slice(0, 8).join(', ')}${ks.length > 8 ? '…' : ''}`).join(' | ') || `${base.size} chaves × ${ids.length} idiomas`);
  const ph = (s) => [...String(s).matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join(',');
  const phBad = []; for (const k of base) { const p0 = ph(L['pt-BR'][k]); for (const id of ids) if (ph(L[id][k]) !== p0) phBad.push(`${id}.${k}`); }
  ok('i18n: marcadores {x} iguais em todos os idiomas', !phBad.length, phBad.slice(0, 8).join(', '));
  // chaves usadas no código (t('x'), data-i18n*) existem em todas as línguas
  const used = new Set();
  const rdir = path.join(ROOT, 'src/renderer');
  for (const f of fs.readdirSync(rdir).filter((x) => /\.(js|html)$/.test(x) && !/^i18n/.test(x)).concat(fs.readdirSync(path.join(rdir, 'workers')).map((x) => 'workers/' + x))) {
    const src = fs.readFileSync(path.join(rdir, f), 'utf8');
    for (const m of src.matchAll(/\bt\('([A-Za-z0-9_]+)'\)/g)) used.add(m[1]);
    for (const m of src.matchAll(/data-i18n(?:-placeholder|-title|-aria)?="([A-Za-z0-9_]+)"/g)) used.add(m[1]);
  }
  const notDefined = [...used].filter((k) => ids.some((id) => L[id][k] == null));
  ok('i18n: toda chave usada na interface (t(), data-i18n) existe em todos os idiomas', used.size > 300 && !notDefined.length, notDefined.length ? notDefined.slice(0, 10).join(', ') : `${used.size} chaves usadas`);
  ok('i18n: renderer resolve como o processo principal', i18n.resolveLang('auto', ['fr-FR']) === 'en' && i18n.resolveLang('auto', ['pt-PT']) === 'pt-BR' && i18n.resolveLang('ja', ['en']) === 'ja');
  i18n.setLang('fr'); ok('i18n: idioma desconhecido em setLang cai para inglês', i18n.getLang() === 'en' && i18n.t('scrGroup') === 'Custom scripts');

  // ---------------- manifesto ----------------
  const V = scripts.validateManifest;
  const good = { name: 'X', type: 'upscale', scales: [4, 2, 2, 9], command: { default: ['{node}', 'a.js'] } };
  const g = V(good);
  ok('Manifesto: válido mínimo; escalas filtradas e ordenadas; contrato padrão 1', g.ok && g.manifest.scales.join() === '2,4' && g.manifest.contract === 1 && g.manifest.timeoutSec === 600);
  ok('Manifesto: recusa sem nome, tipo inválido, sem comando, contrato 2', !V({ type: 'filter', command: ['a'] }).ok && !V({ name: 'x', type: 'blur', command: ['a'] }).ok && !V({ name: 'x', type: 'filter' }).ok && !V({ name: 'x', type: 'filter', command: ['a'], contract: 2 }).ok);
  ok('Manifesto: comando precisa ser lista de textos', !V({ name: 'x', type: 'filter', command: 'python a.py' }).ok && !V({ name: 'x', type: 'filter', command: { linux: [1, 2] } }).ok);
  ok('Manifesto: tempo limite entre 5 e 7200 s', V({ ...good, timeoutSec: 1 }).manifest.timeoutSec === 5 && V({ ...good, timeoutSec: 99999 }).manifest.timeoutSec === 7200);
  const pm = V({ name: 'x', type: 'filter', command: ['a'], params: [{ id: 'n', type: 'number', min: 0, max: 10, default: 50 }, { id: 's', type: 'select', options: ['a', { value: 'b', label: { en: 'B' } }], default: 'z' }, { id: 'b', type: 'boolean', default: 1 }] });
  ok('Manifesto: parâmetros number/select/boolean com padrões corrigidos', pm.ok && pm.manifest.params[0].default === 10 && pm.manifest.params[1].default === 'a' && pm.manifest.params[2].default === true);
  ok('Manifesto: recusa parâmetro repetido, tipo desconhecido ou id inválido', !V({ name: 'x', type: 'filter', command: ['a'], params: [{ id: 'a', type: 'boolean' }, { id: 'a', type: 'boolean' }] }).ok && !V({ name: 'x', type: 'filter', command: ['a'], params: [{ id: 'a', type: 'color' }] }).ok && !V({ name: 'x', type: 'filter', command: ['a'], params: [{ id: '1x', type: 'boolean' }] }).ok);
  const cp = scripts.cleanParams(pm.manifest, { n: 99, s: 'b', b: 'yes', extra: 1 });
  ok('Parâmetros: só os declarados, dentro dos limites e opções válidas', cp.n === 10 && cp.s === 'b' && cp.b === true && !('extra' in cp));
  ok('Comando por sistema: win32/linux/default', scripts.commandFor(V({ name: 'x', type: 'filter', command: { win32: ['a.bat'], default: ['sh', 'a.sh'] } }).manifest, 'win32')[0] === 'a.bat' && scripts.commandFor(V({ name: 'x', type: 'filter', command: { win32: ['a.bat'], default: ['sh', 'a.sh'] } }).manifest, 'linux')[0] === 'sh' && scripts.commandFor(V({ name: 'x', type: 'filter', command: { win32: ['a.bat'] } }).manifest, 'linux') === null);

  // ---------------- comando ----------------
  const sdir = path.join(TMP, 'meu script'); fs.mkdirSync(sdir); fs.writeFileSync(path.join(sdir, 'run.bat'), '@echo off');
  const b1 = scripts.buildSpawn(['run.bat', '{dir}'], sdir, ['--input', 'C:\\Users\\João Silva\\in'], 'win32');
  ok('Windows .bat: roda pelo cmd.exe com cada argumento entre aspas (caminhos com espaço)', /cmd/i.test(b1.file) && b1.verbatim && b1.args[3] === `""${path.join(sdir, 'run.bat')}" "${sdir}" "--input" "C:\\Users\\João Silva\\in""`, b1.args[3]);
  const b2 = scripts.buildSpawn(['{node}', 'a.js'], sdir, ['--job', 'j'], 'linux', '/opt/NyanGIF/nyangif');
  ok('{node} usa o próprio app como Node.js (ELECTRON_RUN_AS_NODE)', b2.file === '/opt/NyanGIF/nyangif' && b2.env.ELECTRON_RUN_AS_NODE === '1' && b2.args.join(' ') === 'a.js --job j');
  let outside = null; try { scripts.buildSpawn(['../../bin/sh'], sdir, [], 'linux'); } catch (e) { outside = e.code; }
  ok('Comando apontando para fora da pasta do script é recusado', outside === 'SCRIPT_MANIFESTO');
  ok('Programa do PATH (python3) fica como está', scripts.buildSpawn(['python3', 'x.py'], sdir, [], 'linux').file === 'python3');

  // ---------------- stdout ----------------
  const P = scripts.parseLine;
  ok('Protocolo: PROGRESS n/t, fração, porcentagem, MESSAGE, ERROR', P('PROGRESS 3/10').done === 3 && P('progress 3 / 10').total === 10 && P('PROGRESS 0.25').frac === 0.25 && P('PROGRESS 40%').frac === 0.4 && P('MESSAGE oi').text === 'oi' && P('ERROR falhou').kind === 'error' && P('qualquer coisa') === null && P('PROGRESS 7') === null);

  // ---------------- validação da saída ----------------
  const mk = (dir, n, w, h, names) => { fs.rmSync(dir, { recursive: true, force: true }); fs.mkdirSync(dir, { recursive: true }); for (let i = 0; i < n; i++) fs.writeFileSync(path.join(dir, names ? names[i] : pad(i)), png.encodePng(png.testPattern(w, h), { alpha: true })); };
  const od = path.join(TMP, 'out');
  mk(od, 3, 40, 24); let v = await scripts.validateOutput(od, { type: 'upscale', n: 3, scale: 2, w0: 20, h0: 12 });
  ok('Saída: 3 quadros 2× aceitos', v.ok && v.count === 3 && v.w === 40 && !v.note);
  mk(od, 3, 30, 24); v = await scripts.validateOutput(od, { type: 'upscale', n: 3, scale: 2, w0: 20, h0: 12 });
  ok('Saída: tamanho diferente do esperado é aceito com anotação', v.ok && /esperado/.test(v.note));
  mk(od, 2, 20, 12); v = await scripts.validateOutput(od, { type: 'filter', n: 3 });
  ok('Saída: quantidade errada sem result.json → SCRIPT_CONTAGEM', !v.ok && v.error === 'SCRIPT_CONTAGEM');
  mk(od, 3, 20, 12, ['00000000.png', '00000001.png', '00000003.png']); v = await scripts.validateOutput(od, { type: 'filter', n: 3 });
  ok('Saída: nomes com buraco → SCRIPT_SAIDA', !v.ok && v.error === 'SCRIPT_SAIDA' && /00000003/.test(v.detail));
  mk(od, 2, 20, 12); fs.writeFileSync(path.join(od, pad(2)), png.encodePng(png.testPattern(22, 12), { alpha: true })); v = await scripts.validateOutput(od, { type: 'filter', n: 3 });
  ok('Saída: quadros de tamanhos diferentes → SCRIPT_SAIDA', !v.ok && /diferente/.test(v.detail));
  mk(od, 5, 20, 12); fs.writeFileSync(path.join(od, 'result.json'), JSON.stringify({ delays: [10, 20, 30, 40, 50] })); v = await scripts.validateOutput(od, { type: 'filter', n: 3 });
  ok('Saída: result.json com delays aceita outra quantidade', v.ok && v.count === 5 && v.delays.join() === '10,20,30,40,50');
  fs.writeFileSync(path.join(od, 'result.json'), JSON.stringify({ delays: [10, 20] })); v = await scripts.validateOutput(od, { type: 'filter', n: 3 });
  ok('Saída: result.json com delays de tamanho errado → SCRIPT_SAIDA', !v.ok && /delays/.test(v.detail));
  mk(od, 3, 20, 12); fs.writeFileSync(path.join(od, pad(1)), Buffer.from('nada de png')); v = await scripts.validateOutput(od, { type: 'filter', n: 3 });
  ok('Saída: arquivo que não é PNG → SCRIPT_SAIDA', !v.ok && /PNG/.test(v.detail));
  fs.rmSync(od, { recursive: true, force: true }); fs.mkdirSync(od); v = await scripts.validateOutput(od, { type: 'filter', n: 3 });
  ok('Saída vazia → SCRIPT_SAIDA', !v.ok && v.error === 'SCRIPT_SAIDA');

  // ---------------- exemplos de verdade ----------------
  const EX = path.join(ROOT, 'examples/scripts');
  const exNames = fs.readdirSync(EX).filter((d) => fs.existsSync(path.join(EX, d, scripts.MANIFEST)));
  ok('Exemplos: 3 manifestos válidos com comando para Windows e Linux', exNames.length === 3 && exNames.every((d) => { const m = V(JSON.parse(fs.readFileSync(path.join(EX, d, scripts.MANIFEST), 'utf8'))); return m.ok && scripts.commandFor(m.manifest, 'win32') && scripts.commandFor(m.manifest, 'linux'); }), exNames.join(', '));
  const inDir = path.join(TMP, 'in'); fs.mkdirSync(inDir);
  const srcImgs = [];
  for (let i = 0; i < 3; i++) { const im = png.testPattern(16, 10); for (let p = 0; p < im.data.length; p += 4) { im.data[p] = (im.data[p] + i * 40) & 255; im.data[p + 3] = p % 3 ? 255 : 128; } srcImgs.push(im); fs.writeFileSync(path.join(inDir, pad(i)), png.encodePng(im, { alpha: true })); }
  const job = (name, extra) => { const o = path.join(TMP, 'o-' + name); fs.mkdirSync(o); const j = { contract: 1, input: inDir, output: o, resultFile: path.join(o, 'result.json'), frameCount: 3, width: 16, height: 10, frames: [0, 1, 2].map((i) => ({ file: pad(i), delayMs: 100 })), loop: true, params: {}, ...extra }; const f = path.join(TMP, name + '.json'); fs.writeFileSync(f, JSON.stringify(j)); return { o, f }; };
  const read = (f) => png.decodePng(fs.readFileSync(f));
  let J = job('cores', { params: { efeito: 'inverter', intensidade: 100 } });
  let r = spawnSync(process.execPath, [path.join(EX, 'exemplo-cores-js/cores.js'), '--input', inDir, '--output', J.o, '--job', J.f], { encoding: 'utf8' });
  let o0 = r.status === 0 && read(path.join(J.o, pad(1)));
  ok('Exemplo cores (inverter): RGB invertido e alfa preservado em todos os pixels', o0 && o0.data.every((x, k) => (k % 4 === 3 ? x === srcImgs[1].data[k] : x === 255 - srcImgs[1].data[k])) && /PROGRESS 3\/3/.test(r.stdout), r.stderr);
  J = job('cores-bad', { params: { efeito: 'nada' } });
  r = spawnSync(process.execPath, [path.join(EX, 'exemplo-cores-js/cores.js'), '--input', inDir, '--output', J.o, '--job', J.f], { encoding: 'utf8' });
  ok('Exemplo cores: efeito inválido sai com código 2 e linha ERROR', r.status === 2 && /^ERROR /m.test(r.stdout));
  J = job('mistura', { factor: 2 });
  r = spawnSync(process.execPath, [path.join(EX, 'exemplo-mistura-js/mistura.js'), '--input', inDir, '--output', J.o, '--job', J.f], { encoding: 'utf8' });
  const res = r.status === 0 && JSON.parse(fs.readFileSync(path.join(J.o, 'result.json'), 'utf8'));
  const mid = r.status === 0 && read(path.join(J.o, pad(1)));
  ok('Exemplo mistura 2×: 6 quadros, meio-termo exato e result.json somando a duração', res && res.delays.length === 6 && res.delays.reduce((a, b) => a + b, 0) === 300 && mid.data.every((x, k) => x === Math.round((srcImgs[0].data[k] + srcImgs[1].data[k]) / 2)));
  v = r.status === 0 && await scripts.validateOutput(J.o, { type: 'interpolate', n: 3, factor: 2 });
  ok('Exemplo mistura: saída passa na validação do contrato', v && v.ok && v.count === 6);
  const hasPy = spawnSync('python3', ['--version']).status === 0;
  if (hasPy) {
    J = job('nearest', { scale: 3 });
    r = spawnSync('sh', ['run.sh', '--input', inDir, '--output', J.o, '--job', J.f, '--scale', '3'], { cwd: path.join(EX, 'exemplo-nearest-python'), encoding: 'utf8' });
    const big = r.status === 0 && read(path.join(J.o, pad(2)));
    const okPix = big && big.width === 48 && big.height === 30 && [[0, 0], [7, 4], [15, 9], [3, 8]].every(([x, y]) => [0, 1, 2].every((dy) => [0, 1, 2].every((dx) => [0, 1, 2, 3].every((c) => big.data[((y * 3 + dy) * 48 + x * 3 + dx) * 4 + c] === srcImgs[2].data[(y * 16 + x) * 4 + c]))));
    ok('Exemplo Python (vizinho mais próximo 3×): 48×30 com blocos 3×3 idênticos ao original', okPix, r.stderr.slice(-200));
    J = job('nearest-bad', { scale: 5 });
    r = spawnSync('sh', ['run.sh', '--input', inDir, '--output', J.o, '--job', J.f, '--scale', '5'], { cwd: path.join(EX, 'exemplo-nearest-python'), encoding: 'utf8' });
    ok('Exemplo Python: escala inválida → código 2', r.status === 2 && /^ERROR /m.test(r.stdout));
  } else ok('Exemplo Python: python3 indisponível neste ambiente (pulado)', true);
  const emptyBin = path.join(TMP, 'sem-python'); fs.mkdirSync(emptyBin);
  r = spawnSync('/bin/sh', ['run.sh', '--input', inDir], { cwd: path.join(EX, 'exemplo-nearest-python'), encoding: 'utf8', env: { PATH: emptyBin } });
  ok('Exemplo Python: sem Python no PATH → código 3 (dependência ausente)', r.status === 3 && /ERROR/.test(r.stdout), String(r.status) + ' ' + (r.error ? r.error.code : ''));
  const bat = fs.readFileSync(path.join(EX, 'exemplo-nearest-python/run.bat'), 'utf8');
  ok('Exemplo Python: run.bat com fim de linha CRLF e saída 3 sem Python', /\r\n/.test(bat) && !/[^\r]\n/.test(bat) && /exit \/b 3/.test(bat));

  // ---------------- modelos extras ----------------
  const S = ai.scaleFromName;
  ok('Modelo extra: escala pelo nome (4x-Foo, foo_x2, 3x, sem indicação = 4)', S('4x-AnimeSharp') === 4 && S('RealESRGAN_x2plus') === 2 && S('my-3x-model') === 3 && S('UltraSharp') === 4 && S('x264-lol') === 4 && S('2xPlus') === 2);
  const exeDir = path.join(TMP, 'esr'); fs.mkdirSync(path.join(exeDir, 'models'), { recursive: true });
  fs.writeFileSync(path.join(exeDir, 'models', '2x-Meu.param'), ''); fs.writeFileSync(path.join(exeDir, 'models', '2x-Meu.bin'), '');
  const ma = ai.modelArgs('realesrgan', { model: 'custom:2x-Meu' }, exeDir);
  ok('Modelo extra do Real-ESRGAN vira -n <nome> -s <escala> e chave própria no cache', ma.args.join(' ').startsWith('-n 2x-Meu -s 2') && ma.key === 'custom-2x-Meux2' && ma.scale === 2);
  const mb = ai.modelArgs('realesrgan', { model: 'custom:../../etc/passwd' }, exeDir);
  const mc = ai.modelArgs('realesrgan', { model: 'custom:NaoExiste' }, exeDir);
  ok('Modelo extra com caminho ou inexistente cai no modelo padrão', mb.args[1] === 'realesr-animevideov3' && mc.args[1] === 'realesr-animevideov3');
  ok('RIFE: modelo extra rife-* aceito; outros nomes não', ai.rifeModel({ model: 'custom:rife-v4.7' }) === 'rife-v4.7' && ai.rifeModel({ model: 'custom:outro' }) === 'rife-v4.6' && ai.modelArgs('rife', { model: 'custom:rife-v4.7' }, exeDir).v4 === true);

  fs.rmSync(TMP, { recursive: true, force: true });
  const passed = results.filter(Boolean).length;
  console.log(`\n${passed}/${results.length} verificações passaram.`);
  process.exit(passed === results.length ? 0 : 1);
})().catch((e) => { console.error('FALHA', e); process.exit(1); });
