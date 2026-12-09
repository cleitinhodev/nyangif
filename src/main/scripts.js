// NyanGIF — scripts personalizados (contrato v1). Documentação completa: docs/SCRIPTS.md.
//
// Cada script mora em <userData>/scripts/<pasta>/ com um manifesto nyangif-script.json. O app:
//   1. grava os quadros em <tmp>/in/00000000.png, 00000001.png… (PNG RGBA 8 bits, mesmo tamanho) e um job.json
//      com tempos, tamanho, escala/fator e parâmetros;
//   2. roda o comando do manifesto (processo filho, nunca no renderer) com
//      --input <pasta> --output <pasta> --job <job.json> [--scale N] [--factor N]
//      e as mesmas informações em variáveis de ambiente (NYANGIF_*);
//   3. lê do stdout linhas "PROGRESS 3/10", "PROGRESS 0.4", "PROGRESS 40%", "MESSAGE texto", "ERROR texto";
//   4. confere a saída: <output>/00000000.png… contínuos, todos do mesmo tamanho, quantidade esperada
//      (filtro/ampliação = N; interpolação = N × fator) ou tempos próprios em <output>/result.json {"delays": [...]}.
// Código de saída: 0 = ok; 2 = entrada/parâmetros inválidos; 3 = dependência ausente; outro = falha.
// Scripts de terceiros podem ser perigosos: o app exige um aceite explícito (guardado uma vez) antes de rodar
// ou instalar qualquer script, e o processo principal confere esse aceite.
'use strict';
const path = require('path');
const fs = require('fs');
const fsp = fs.promises;
const os = require('os');
const { spawn } = require('child_process');
const png = require('./pngio');
const { extractZip } = require('./unzip');

const CONTRACT = 1;
const MANIFEST = 'nyangif-script.json';
const TYPES = ['upscale', 'interpolate', 'filter'];
const ACK_VERSION = 1;
const MAX_PIXELS = 4096 * 4096;
const MAX_OUT_FRAMES = 6000;
const MAX_INSTALL_BYTES = 512 * 1024 * 1024;
const SAFE_ID = /^[\w][\w.-]{0,63}$/;
const OUT_NAME = /^\d{8}\.png$/;
const pad = (i) => String(i).padStart(8, '0') + '.png';

const textOf = (v, lang) => {
  if (typeof v === 'string') return v;
  if (!v || typeof v !== 'object') return '';
  return v[lang] || v[String(lang).split('-')[0]] || v.en || v['pt-BR'] || Object.values(v).find((x) => typeof x === 'string') || '';
};
const isText = (v) => typeof v === 'string' ? v.trim().length > 0 : !!(v && typeof v === 'object' && Object.values(v).some((x) => typeof x === 'string' && x.trim()));
const intList = (v, lo, hi, def) => { const a = (Array.isArray(v) ? v : v == null ? def : [v]).map(Number).filter((n) => Number.isInteger(n) && n >= lo && n <= hi); return a.length ? [...new Set(a)].sort((x, y) => x - y) : null; };

// valida um manifesto; devolve { ok, manifest } ou { ok:false, error }
function validateManifest(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { ok: false, error: 'o manifesto não é um objeto JSON' };
  const contract = raw.contract == null ? 1 : raw.contract;
  if (contract !== CONTRACT) return { ok: false, error: `contrato ${contract} não suportado (esta versão entende o contrato ${CONTRACT})` };
  if (!isText(raw.name)) return { ok: false, error: 'falta "name"' };
  if (!TYPES.includes(raw.type)) return { ok: false, error: `"type" deve ser ${TYPES.join(', ')}` };
  const cmd = raw.command;
  const cmds = {};
  if (Array.isArray(cmd)) cmds.default = cmd;
  else if (cmd && typeof cmd === 'object') for (const k of ['win32', 'linux', 'darwin', 'default']) if (cmd[k] != null) cmds[k] = cmd[k];
  for (const [k, v] of Object.entries(cmds)) if (!Array.isArray(v) || !v.length || v.length > 32 || !v.every((x) => typeof x === 'string' && x.length && x.length < 1024)) return { ok: false, error: `"command.${k}" deve ser uma lista de textos` };
  if (!Object.keys(cmds).length) return { ok: false, error: 'falta "command"' };
  const m = {
    contract, name: raw.name, description: isText(raw.description) ? raw.description : '', type: raw.type,
    version: typeof raw.version === 'string' ? raw.version.slice(0, 32) : '', author: typeof raw.author === 'string' ? raw.author.slice(0, 80) : '',
    command: cmds, timeoutSec: Math.min(7200, Math.max(5, Number.isFinite(+raw.timeoutSec) ? Math.round(+raw.timeoutSec) : 600)),
    scales: null, factors: null, params: [],
  };
  if (raw.type === 'upscale') { m.scales = intList(raw.scales ?? raw.scale, 1, 8, [2]); if (!m.scales) return { ok: false, error: '"scales" deve ter inteiros de 1 a 8' }; }
  if (raw.type === 'interpolate') { m.factors = intList(raw.factors ?? raw.factor, 2, 8, [2]); if (!m.factors) return { ok: false, error: '"factors" deve ter inteiros de 2 a 8' }; }
  const ps = raw.params == null ? [] : raw.params;
  if (!Array.isArray(ps) || ps.length > 16) return { ok: false, error: '"params" deve ser uma lista (até 16)' };
  for (const p of ps) {
    if (!p || !/^[a-zA-Z_][\w]{0,31}$/.test(p.id || '')) return { ok: false, error: 'parâmetro sem "id" válido' };
    if (m.params.some((q) => q.id === p.id)) return { ok: false, error: `parâmetro repetido: ${p.id}` };
    const q = { id: p.id, type: p.type, label: isText(p.label) ? p.label : p.id };
    if (p.type === 'number') {
      q.min = Number.isFinite(+p.min) ? +p.min : 0; q.max = Number.isFinite(+p.max) ? +p.max : 100; q.step = Number.isFinite(+p.step) && +p.step > 0 ? +p.step : 1;
      if (q.max < q.min) return { ok: false, error: `parâmetro ${p.id}: max < min` };
      q.default = Math.min(q.max, Math.max(q.min, Number.isFinite(+p.default) ? +p.default : q.min));
    } else if (p.type === 'select') {
      if (!Array.isArray(p.options) || !p.options.length || p.options.length > 32) return { ok: false, error: `parâmetro ${p.id}: "options" inválido` };
      q.options = p.options.map((o) => (typeof o === 'object' && o ? { value: String(o.value), label: isText(o.label) ? o.label : String(o.value) } : { value: String(o), label: String(o) }));
      q.default = q.options.some((o) => o.value === String(p.default)) ? String(p.default) : q.options[0].value;
    } else if (p.type === 'boolean') q.default = !!p.default;
    else return { ok: false, error: `parâmetro ${p.id}: tipo "${p.type}" não suportado (number, select, boolean)` };
    m.params.push(q);
  }
  return { ok: true, manifest: m };
}
// valores dos parâmetros vindos da interface: só os declarados, dentro dos limites
function cleanParams(manifest, values) {
  const v = values && typeof values === 'object' ? values : {}; const out = {};
  for (const p of manifest.params) {
    const x = v[p.id];
    if (p.type === 'number') { const n = Number.isFinite(+x) ? +x : p.default; out[p.id] = Math.min(p.max, Math.max(p.min, n)); }
    else if (p.type === 'select') out[p.id] = p.options.some((o) => o.value === String(x)) ? String(x) : p.default;
    else out[p.id] = typeof x === 'boolean' ? x : p.default;
  }
  return out;
}
function commandFor(manifest, platform = process.platform) { return manifest.command[platform] || manifest.command.default || null; }

// Windows: .bat/.cmd precisam do cmd.exe; cada argumento entre aspas (caminhos com espaço)
const quoteWin = (a) => `"${String(a).replace(/"/g, '')}"`;
function buildSpawn(cmd, dir, extraArgs, platform = process.platform, execPath = process.execPath) {
  let [prog, ...rest] = cmd; const env = {};
  if (prog === '{node}') { prog = execPath; env.ELECTRON_RUN_AS_NODE = '1'; }
  else if (/[\\/]/.test(prog) || prog.startsWith('.') || fs.existsSync(path.join(dir, prog))) {
    const abs = path.resolve(dir, prog);
    if (abs !== dir && !abs.startsWith(dir + path.sep)) throw Object.assign(new Error('o comando aponta para fora da pasta do script'), { code: 'SCRIPT_MANIFESTO' });
    prog = abs;
  }
  const args = rest.map((a) => a.replace(/\{dir\}/g, dir)).concat(extraArgs);
  if (platform === 'win32' && /\.(bat|cmd)$/i.test(prog)) {
    return { file: process.env.ComSpec || 'cmd.exe', args: ['/d', '/s', '/c', `"${[prog, ...args].map(quoteWin).join(' ')}"`], env, verbatim: true };
  }
  return { file: prog, args, env, verbatim: false };
}
// linha do stdout -> evento
function parseLine(line) {
  const s = String(line).trim(); let m;
  if ((m = /^PROGRESS\s+(\d+)\s*\/\s*(\d+)\s*$/i.exec(s))) return { kind: 'progress', done: +m[1], total: +m[2] };
  if ((m = /^PROGRESS\s+(\d+(?:\.\d+)?)\s*%\s*$/i.exec(s))) return { kind: 'progress', frac: Math.min(1, +m[1] / 100) };
  if ((m = /^PROGRESS\s+(0(?:\.\d+)?|1(?:\.0+)?)\s*$/i.exec(s))) return { kind: 'progress', frac: +m[1] };
  if ((m = /^MESSAGE\s+(.+)$/i.exec(s))) return { kind: 'message', text: m[1].slice(0, 300) };
  if ((m = /^ERROR\s+(.+)$/i.exec(s))) return { kind: 'error', text: m[1].slice(0, 500) };
  return null;
}
// confere a pasta de saída; devolve { ok, count, w, h, delays } ou { ok:false, error, detail }
async function validateOutput(outDir, { type, n, factor, w0, h0, scale }) {
  let names = [];
  try { names = (await fsp.readdir(outDir)).filter((f) => f.toLowerCase().endsWith('.png')).sort(); } catch {}
  if (!names.length) return { ok: false, error: 'SCRIPT_SAIDA', detail: 'nenhum PNG na pasta de saída' };
  const bad = names.find((f, i) => !OUT_NAME.test(f) || f !== pad(i));
  if (bad) return { ok: false, error: 'SCRIPT_SAIDA', detail: `nomes devem ser 00000000.png, 00000001.png… contínuos (encontrado "${bad}")` };
  if (names.length > MAX_OUT_FRAMES) return { ok: false, error: 'SCRIPT_SAIDA', detail: `quadros demais (${names.length} > ${MAX_OUT_FRAMES})` };
  let delays = null;
  const resFile = path.join(outDir, 'result.json');
  if (fs.existsSync(resFile)) {
    let r; try { r = JSON.parse(await fsp.readFile(resFile, 'utf8')); } catch (e) { return { ok: false, error: 'SCRIPT_SAIDA', detail: 'result.json inválido: ' + e.message }; }
    const d = r && (r.delays || r.delaysMs);
    if (d != null) {
      if (!Array.isArray(d) || d.length !== names.length || !d.every((x) => Number.isFinite(+x) && +x >= 10 && +x <= 60000)) return { ok: false, error: 'SCRIPT_SAIDA', detail: `result.json: "delays" deve ter ${names.length} números entre 10 e 60000 ms` };
      delays = d.map((x) => Math.round(+x));
    }
  }
  if (!delays) {
    const want = type === 'interpolate' ? n * factor : n;
    if (names.length !== want) return { ok: false, error: 'SCRIPT_CONTAGEM', detail: `esperados ${want} quadros, o script gerou ${names.length} (ou informe "delays" em result.json)` };
  }
  let w = 0, h = 0;
  for (const f of names) {
    const fd = await fsp.open(path.join(outDir, f), 'r'); const b = Buffer.alloc(33);
    try { await fd.read(b, 0, 33, 0); } finally { await fd.close(); }
    const hd = png.pngHeader(b);
    if (!hd || !hd.w || !hd.h) return { ok: false, error: 'SCRIPT_SAIDA', detail: `${f} não é um PNG válido` };
    if (!w) { w = hd.w; h = hd.h; } else if (hd.w !== w || hd.h !== h) return { ok: false, error: 'SCRIPT_SAIDA', detail: `${f} tem ${hd.w}×${hd.h}, diferente de ${w}×${h}` };
  }
  if (w * h > MAX_PIXELS) return { ok: false, error: 'GRANDE_DEMAIS', detail: `${w}×${h}` };
  // decodifica o primeiro e o último por inteiro (pega PNG truncado/corrompido antes de montar o resultado)
  for (const f of [...new Set([names[0], names[names.length - 1]])]) {
    try { png.decodePng(await fsp.readFile(path.join(outDir, f))); } catch (e) { return { ok: false, error: 'SCRIPT_SAIDA', detail: `${f}: ${e.message}` }; }
  }
  let note = null;
  if (type === 'upscale' && scale && (w !== w0 * scale || h !== h0 * scale)) note = `tamanho ${w}×${h} (esperado ${w0 * scale}×${h0 * scale})`;
  return { ok: true, count: names.length, names, w, h, delays, note };
}

async function copyTree(src, dst, { limit = MAX_INSTALL_BYTES, filter } = {}) {
  let total = 0;
  const walk = async (s, d) => {
    await fsp.mkdir(d, { recursive: true });
    for (const e of await fsp.readdir(s, { withFileTypes: true })) {
      if (e.name === '.git' || e.name === '__pycache__') continue;
      const sp = path.join(s, e.name), dp = path.join(d, e.name);
      if (filter && !filter(sp)) continue;
      if (e.isDirectory()) await walk(sp, dp);
      else if (e.isFile()) {
        const buf = await fsp.readFile(sp); total += buf.length;
        if (total > limit) throw Object.assign(new Error('pasta grande demais'), { code: 'SCRIPT_GRANDE' });
        await fsp.writeFile(dp, buf);
        if (process.platform !== 'win32' && /\.(sh|py|js)$/i.test(e.name)) await fsp.chmod(dp, 0o755).catch(() => {});
      }
    }
  };
  await walk(src, dst);
  return total;
}

function setup({ app, ipcMain, shell, dialog, getWin, writeLog, readSettings, writeSettings, uiLang, L, examplesDir }) {
  const dir = () => path.join(app.getPath('userData'), 'scripts');
  const acknowledged = () => { const a = readSettings().scriptsAck; return !!(a && a.version >= ACK_VERSION); };

  async function list() {
    const out = []; const base = dir();
    let ents = [];
    try { ents = await fsp.readdir(base, { withFileTypes: true }); } catch {}
    const lang = uiLang();
    for (const e of ents) {
      if (!e.isDirectory() || e.name.startsWith('.')) continue;
      const d = path.join(base, e.name); const mf = path.join(d, MANIFEST);
      if (!fs.existsSync(mf)) continue;
      const id = e.name;
      if (!SAFE_ID.test(id)) { out.push({ id, ok: false, dir: d, error: 'nome de pasta inválido (use letras, números, ponto, hífen ou _)' }); continue; }
      let raw; try { raw = JSON.parse(await fsp.readFile(mf, 'utf8')); } catch (err) { out.push({ id, ok: false, dir: d, error: 'JSON inválido: ' + err.message }); continue; }
      const v = validateManifest(raw);
      if (!v.ok) { out.push({ id, ok: false, dir: d, error: v.error }); continue; }
      const m = v.manifest; const cmd = commandFor(m);
      out.push({
        id, ok: !!cmd, dir: d, error: cmd ? null : `sem comando para ${process.platform}`,
        name: textOf(m.name, lang), description: textOf(m.description, lang), type: m.type, version: m.version, author: m.author,
        scales: m.scales, factors: m.factors, timeoutSec: m.timeoutSec,
        params: m.params.map((p) => ({ ...p, label: textOf(p.label, lang), options: p.options ? p.options.map((o) => ({ value: o.value, label: textOf(o.label, lang) })) : undefined })),
      });
    }
    out.sort((a, b) => String(a.name || a.id).localeCompare(String(b.name || b.id)));
    return out;
  }
  async function get(id) {
    if (!SAFE_ID.test(String(id || ''))) return null;
    const d = path.join(dir(), id); const mf = path.join(d, MANIFEST);
    try { const v = validateManifest(JSON.parse(await fsp.readFile(mf, 'utf8'))); return v.ok ? { id, dir: d, manifest: v.manifest } : null; } catch { return null; }
  }

  ipcMain.handle('scripts:list', async () => ({ dir: dir(), acknowledged: acknowledged(), scripts: await list(), examples: !!(examplesDir && fs.existsSync(examplesDir)) }));
  ipcMain.handle('scripts:ack', (_e, yes) => {
    writeSettings({ scriptsAck: yes ? { version: ACK_VERSION, at: new Date().toISOString() } : null });
    writeLog('info', `scripts: aviso de responsabilidade ${yes ? 'aceito' : 'revogado'}`);
    return acknowledged();
  });
  ipcMain.handle('scripts:open-folder', async () => {
    const d = dir();
    try { await fsp.mkdir(d, { recursive: true }); } catch (e) { return { ok: false, error: e.message, path: d }; }
    if (process.env.NYANGIF_NO_SHELL_OPEN) { writeLog('info', 'scripts: abrir pasta (teste): ' + d); return { ok: true, path: d, test: true }; }
    const err = shell ? await shell.openPath(d) : 'shell indisponível';
    return { ok: !err, path: d, error: err || null };
  });
  // instala a partir de um manifesto (a pasta dele é copiada) ou de um .zip; testes passam "source" direto
  ipcMain.handle('scripts:install', async (_e, { source, overwrite = false } = {}) => {
    if (!acknowledged()) return { ok: false, error: 'SCRIPT_AVISO' };
    let src = source && process.env.NYANGIF_TEST_SCRIPTS ? String(source) : null;
    if (!src) {
      const r = await dialog.showOpenDialog(getWin(), { title: L('chooseScript'), properties: ['openFile'], filters: [{ name: 'NyanGIF script', extensions: ['json', 'zip'] }] });
      if (r.canceled || !r.filePaths[0]) return { ok: false, canceled: true };
      src = r.filePaths[0];
    }
    let tmp = null;
    try {
      let folder;
      if (/\.zip$/i.test(src)) {
        tmp = await fsp.mkdtemp(path.join(os.tmpdir(), 'nyangif-scr-'));
        await extractZip(src, tmp);
        const found = [];
        const scan = async (d, depth) => { for (const e of await fsp.readdir(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isFile() && e.name === MANIFEST) found.push(d); else if (e.isDirectory() && depth < 2) await scan(p, depth + 1); } };
        await scan(tmp, 0);
        if (found.length !== 1) return { ok: false, error: 'SCRIPT_MANIFESTO', detail: found.length ? 'o zip tem mais de um script' : `o zip não tem ${MANIFEST}` };
        folder = found[0];
      } else folder = path.basename(src) === MANIFEST ? path.dirname(src) : src;
      let raw; try { raw = JSON.parse(await fsp.readFile(path.join(folder, MANIFEST), 'utf8')); } catch (e) { return { ok: false, error: 'SCRIPT_MANIFESTO', detail: e.message }; }
      const v = validateManifest(raw); if (!v.ok) return { ok: false, error: 'SCRIPT_MANIFESTO', detail: v.error };
      let id = (typeof raw.id === 'string' && SAFE_ID.test(raw.id)) ? raw.id : path.basename(folder).replace(/[^\w.-]+/g, '-').replace(/^[^\w]+/, '').slice(0, 64) || 'script';
      const dest = path.join(dir(), id);
      if (path.resolve(folder) === path.resolve(dest)) return { ok: true, id, already: true };
      if (fs.existsSync(dest) && !overwrite) return { ok: false, error: 'SCRIPT_EXISTE', id };
      await fsp.mkdir(dir(), { recursive: true });
      const staging = dest + '.instalando';
      await fsp.rm(staging, { recursive: true, force: true });
      await copyTree(folder, staging);
      await fsp.rm(dest, { recursive: true, force: true });
      await fsp.rename(staging, dest);
      writeLog('info', `scripts: instalado "${id}" de ${src}`);
      return { ok: true, id };
    } catch (e) {
      return { ok: false, error: e.code && /^SCRIPT_/.test(e.code) ? e.code : 'SCRIPT_INSTALAR', detail: e.message };
    } finally { if (tmp) fsp.rm(tmp, { recursive: true, force: true }).catch(() => {}); }
  });
  ipcMain.handle('scripts:install-examples', async () => {
    if (!acknowledged()) return { ok: false, error: 'SCRIPT_AVISO' };
    if (!examplesDir || !fs.existsSync(examplesDir)) return { ok: false, error: 'SCRIPT_INSTALAR', detail: 'exemplos não encontrados' };
    const done = [];
    for (const e of await fsp.readdir(examplesDir, { withFileTypes: true })) {
      if (!e.isDirectory() || !fs.existsSync(path.join(examplesDir, e.name, MANIFEST))) continue;
      const dest = path.join(dir(), e.name);
      await fsp.rm(dest, { recursive: true, force: true });
      await copyTree(path.join(examplesDir, e.name), dest);
      done.push(e.name);
    }
    writeLog('info', 'scripts: exemplos instalados: ' + done.join(', '));
    return { ok: true, installed: done };
  });

  // ------------------------------- execução -------------------------------
  // j: trabalho do aitools (dir/in com os quadros RGBA); params: { scriptId, values, scale, factor, durs }
  async function run(j, params, { send, killTree }) {
    if (!acknowledged()) return { ok: false, error: 'SCRIPT_AVISO' };
    if (j.cancelled) return { ok: false, error: 'CANCELADO' };
    const sc = j.script; const m = sc.manifest;
    const n = j.n; const inDir = path.join(j.dir, 'in'); const outDir = path.join(j.dir, 'out');
    await fsp.rm(outDir, { recursive: true, force: true }); await fsp.mkdir(outDir);
    const first = png.pngHeader(await fsp.readFile(path.join(inDir, pad(0))));
    const durs = Array.isArray(params.durs) && params.durs.length === n ? params.durs.map((d) => Math.max(10, Math.round(+d) || 100)) : new Array(n).fill(100);
    const total = durs.reduce((a, b) => a + b, 0);
    const scale = m.type === 'upscale' ? (m.scales.includes(+params.scale) ? +params.scale : m.scales[0]) : null;
    const factor = m.type === 'interpolate' ? (m.factors.includes(+params.factor) ? +params.factor : m.factors[0]) : null;
    const values = cleanParams(m, params.values);
    const jobFile = path.join(j.dir, 'job.json');
    const job = {
      contract: CONTRACT, app: 'NyanGIF', appVersion: app.getVersion(), script: sc.id, type: m.type,
      input: inDir, output: outDir, resultFile: path.join(outDir, 'result.json'),
      frameCount: n, width: first.w, height: first.h, format: 'png-rgba8',
      frames: durs.map((d, i) => ({ file: pad(i), delayMs: d })), delaysMs: durs, totalMs: total, fps: +(n * 1000 / total).toFixed(3), loop: params.loop !== false,
      scale, factor, params: values, locale: uiLang(), platform: process.platform,
    };
    await fsp.writeFile(jobFile, JSON.stringify(job, null, 2));
    const extra = ['--input', inDir, '--output', outDir, '--job', jobFile].concat(scale ? ['--scale', String(scale)] : [], factor ? ['--factor', String(factor)] : []);
    let sp;
    try { sp = buildSpawn(commandFor(m), sc.dir, extra); } catch (e) { return { ok: false, error: e.code || 'SCRIPT_MANIFESTO', detail: e.message }; }
    const env = { ...process.env, ...sp.env, NYANGIF_CONTRACT: String(CONTRACT), NYANGIF_JOB: jobFile, NYANGIF_INPUT: inDir, NYANGIF_OUTPUT: outDir, NYANGIF_SCRIPT_DIR: sc.dir, PYTHONUNBUFFERED: '1', PYTHONIOENCODING: 'utf-8' };
    if (!sp.env.ELECTRON_RUN_AS_NODE) delete env.ELECTRON_RUN_AS_NODE;
    const expected = m.type === 'interpolate' ? n * factor : n;
    writeLog('info', `script "${sc.id}": ${sp.file} ${sp.args.join(' ')}`);
    const t0 = Date.now();
    const r = await new Promise((resolve) => {
      let proc; let errTail = '', outBuf = '', errMsg = null, lastMsg = null, timedOut = false, lastProg = null;
      try { proc = spawn(sp.file, sp.args, { cwd: sc.dir, env, windowsHide: true, windowsVerbatimArguments: sp.verbatim, stdio: ['ignore', 'pipe', 'pipe'] }); }
      catch (e) { resolve({ code: -1, spawnError: e }); return; }
      j.proc = proc;
      if (j.cancelled) killTree(proc); // cancelado enquanto o comando era preparado
      const progress = (o) => { lastProg = Date.now(); const el = Date.now() - t0; const frac = o.frac != null ? o.frac : o.total ? o.done / o.total : 0; send('ai:job-progress', { jobId: j.id, phase: 'run', done: o.done != null ? o.done : Math.round(frac * expected), total: o.total || expected, elapsed: el, eta: frac > 0.02 ? Math.round(el / frac * (1 - frac)) : null, message: lastMsg }); };
      proc.stdout.on('data', (d) => {
        outBuf += d; let i;
        while ((i = outBuf.indexOf('\n')) >= 0) {
          const line = outBuf.slice(0, i).replace(/\r$/, ''); outBuf = outBuf.slice(i + 1);
          const ev = parseLine(line);
          if (!ev) continue;
          if (ev.kind === 'progress') progress(ev);
          else if (ev.kind === 'message') { lastMsg = ev.text; send('ai:job-progress', { jobId: j.id, phase: 'message', message: ev.text }); }
          else if (ev.kind === 'error') errMsg = ev.text;
        }
        if (outBuf.length > 65536) outBuf = outBuf.slice(-4096);
      });
      proc.stderr.on('data', (d) => { errTail += d; if (errTail.length > 16000) errTail = errTail.slice(-16000); });
      // sem linhas PROGRESS: conta os PNGs de saída
      const tick = setInterval(async () => { if (lastProg && Date.now() - lastProg < 1500) return; let c = 0; try { c = (await fsp.readdir(outDir)).filter((f) => f.endsWith('.png')).length; } catch {} send('ai:job-progress', { jobId: j.id, phase: 'run', done: Math.min(c, expected), total: expected, elapsed: Date.now() - t0, message: lastMsg }); }, 500);
      const kt = setTimeout(() => { timedOut = true; killTree(proc); }, m.timeoutSec * 1000);
      proc.on('error', (e) => { clearInterval(tick); clearTimeout(kt); resolve({ code: -1, spawnError: e }); });
      proc.on('close', (code, sig) => { clearInterval(tick); clearTimeout(kt); if (j.proc === proc) j.proc = null; resolve({ code, sig, errTail, errMsg, timedOut }); });
    });
    const ms = Date.now() - t0;
    const tail = (s) => String(s || '').trim().split('\n').slice(-3).join(' ').slice(0, 400);
    if (j.cancelled) return { ok: false, error: 'CANCELADO' };
    if (r.spawnError) { writeLog('warn', `script "${sc.id}": não iniciou: ${r.spawnError.message}`); return { ok: false, error: 'SCRIPT_CMD', detail: `${path.basename(sp.file)}: ${r.spawnError.code || r.spawnError.message}` }; }
    if (r.timedOut) return { ok: false, error: 'SCRIPT_TEMPO', detail: `${m.timeoutSec} s` };
    if (r.code !== 0) {
      const code = r.code === 2 ? 'SCRIPT_ENTRADA' : r.code === 3 ? 'SCRIPT_DEPENDENCIA' : 'SCRIPT_FALHOU';
      writeLog('warn', `script "${sc.id}": saiu com código ${r.code}${r.sig ? ' ' + r.sig : ''}: ${r.errMsg || tail(r.errTail)}`);
      return { ok: false, error: code, detail: r.errMsg || tail(r.errTail) || `código ${r.code}`, exitCode: r.code };
    }
    send('ai:job-progress', { jobId: j.id, phase: 'verify' });
    const v = await validateOutput(outDir, { type: m.type, n, factor, w0: first.w, h0: first.h, scale });
    if (!v.ok) { writeLog('warn', `script "${sc.id}": saída inválida: ${v.error} ${v.detail}`); return v; }
    j.outDir = outDir; j.outs = v.names;
    writeLog('info', `script "${sc.id}": ${n} → ${v.count} quadros ${v.w}×${v.h} em ${ms} ms${v.note ? ' · ' + v.note : ''}`);
    return { ok: true, count: v.count, ms, delays: v.delays, alpha: true, type: m.type, factor, scale, note: v.note, script: sc.id };
  }

  return { dir, list, get, run, acknowledged };
}

module.exports = { setup, validateManifest, cleanParams, commandFor, buildSpawn, parseLine, validateOutput, CONTRACT, MANIFEST, ACK_VERSION };
