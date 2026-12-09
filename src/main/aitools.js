// NyanGIF — ferramentas de IA (RIFE: interpolação de quadros; Real-ESRGAN, Real-CUGAN e waifu2x: aumento de resolução)
// e interpolação por ffmpeg (minterpolate).
// Os executáveis ncnn-vulkan NÃO vêm com o app: são baixados no primeiro uso das releases oficiais no GitHub,
// conferidos por tamanho e SHA-256 fixados aqui, extraídos em userData/ai-tools e executados como processos
// filhos sobre PNGs numa pasta temporária.
//
// Placas problemáticas (0.3.1): em algumas GPUs (relatado em Intel integrada) o ncnn-vulkan devolve imagens
// distorcidas, em preto e branco ou pretas — bugs de driver com fp16/int8, blocos grandes demais que estouram o
// tempo limite do driver (TDR) ou a GPU errada escolhida em notebooks híbridos. Os binários oficiais não têm
// opção para desligar fp16, então o app se defende assim:
//   1. autoteste: antes do trabalho roda a ferramenta numa imagem conhecida (64×48, cores saturadas) e compara
//      com a referência (cor colapsada = "preto e branco"; diferença grande = "distorcido"). Resultado guardado
//      por ferramenta/modelo/placa/driver/configuração em userData/ai-gpu-tests.json;
//   2. escada de alternativas: blocos menores (-t 64 -j 1:1:1) → outra placa (-g N) → processador (-g -1, quando
//      o binário suporta: RIFE e Real-CUGAN);
//   3. verificação da saída: amostras dos quadros processados são comparadas com a entrada; se a cor colapsou
//      ou a imagem ficou vazia/distorcida, a configuração é marcada como ruim e o trabalho é refeito com a próxima.
// Os quadros entregues aos binários são sempre PNG 8 bits RGB/RGBA (nunca paleta, cinza ou 16 bits).
'use strict';
const path = require('path');
const fs = require('fs');
const fsp = fs.promises;
const os = require('os');
const http = require('http');
const https = require('https');
const crypto = require('crypto');
const { spawn } = require('child_process');
const { extractZip } = require('./unzip');
const png = require('./pngio');

const GH = 'https://github.com';
const RIFE_MODELS = ['rife-v4.6', 'rife-v4', 'rife-anime'];
const TOOLS = {
  rife: {
    label: 'RIFE ncnn-vulkan', license: 'MIT', home: `${GH}/nihui/rife-ncnn-vulkan`, version: '20221029', exe: 'rife-ncnn-vulkan', cpu: true, tile: false, layout: 2,
    assets: {
      win32: { url: `${GH}/nihui/rife-ncnn-vulkan/releases/download/20221029/rife-ncnn-vulkan-20221029-windows.zip`, size: 431540241, sha256: 'd8e4d772d26cd8006ef0ad0bc82eb191b53c68677d1ae2f42506d74cbbbea606' },
      linux: { url: `${GH}/nihui/rife-ncnn-vulkan/releases/download/20221029/rife-ncnn-vulkan-20221029-ubuntu.zip`, size: 431302796, sha256: '1e2c7ee7fa7daa326542d50622f0afedc80cf6f1858bda411d16385ffa5cdf68' },
    },
    // o zip traz 12 modelos (~430 MB); só rife-v4.6, rife-v4 e rife-anime são extraídos (~90 MB em disco)
    keep: (n) => /(^|\/)(rife-ncnn-vulkan(\.exe)?|vcomp140d?\.dll|LICENSE|README\.md)$/i.test(n) || /(^|\/)(rife-v4\.6|rife-v4|rife-anime)\/[^/]+$/.test(n),
  },
  realesrgan: {
    label: 'Real-ESRGAN ncnn-vulkan', license: 'BSD-3-Clause', home: `${GH}/xinntao/Real-ESRGAN`, version: '0.2.5.0', exe: 'realesrgan-ncnn-vulkan', cpu: false, tile: true, layout: 1,
    assets: {
      win32: { url: `${GH}/xinntao/Real-ESRGAN/releases/download/v0.2.5.0/realesrgan-ncnn-vulkan-20220424-windows.zip`, size: 45474481, sha256: 'abc02804e17982a3be33675e4d471e91ea374e65b70167abc09e31acb412802d' },
      linux: { url: `${GH}/xinntao/Real-ESRGAN/releases/download/v0.2.5.0/realesrgan-ncnn-vulkan-20220424-ubuntu.zip`, size: 46931474, sha256: 'e5aa6eb131234b87c0c51f82b89390f5e3e642b7b70f2b9bbe95b6a285a40c96' },
    },
    keep: (n) => /(^|\/)(realesrgan-ncnn-vulkan(\.exe)?|vcomp140d?\.dll|README_\w+\.md)$/i.test(n) || /(^|\/)models\/[^/]+$/.test(n),
  },
  realcugan: {
    label: 'Real-CUGAN ncnn-vulkan', license: 'MIT', home: `${GH}/nihui/realcugan-ncnn-vulkan`, version: '20220728', exe: 'realcugan-ncnn-vulkan', cpu: true, tile: true, layout: 1,
    assets: {
      win32: { url: `${GH}/nihui/realcugan-ncnn-vulkan/releases/download/20220728/realcugan-ncnn-vulkan-20220728-windows.zip`, size: 45977449, sha256: 'c6e08d46c11704b1e3a1ada9ddd591cb5005f52f132136c8633ba25def400e01' },
      linux: { url: `${GH}/nihui/realcugan-ncnn-vulkan/releases/download/20220728/realcugan-ncnn-vulkan-20220728-ubuntu.zip`, size: 46704187, sha256: 'd745174bd04c0232c89d935b74799311008fda06bea4195f61be5f0f3cc087cb' },
    },
    keep: (n) => /(^|\/)(realcugan-ncnn-vulkan(\.exe)?|vcomp140d?\.dll|LICENSE|README\.md)$/i.test(n) || /(^|\/)models-se\/[^/]+$/.test(n),
  },
  waifu2x: {
    // o modo processador (-g -1) do build 20250915 fecha com falha de segmentação (testado no Linux): só GPU
    label: 'waifu2x ncnn-vulkan', license: 'MIT', home: `${GH}/nihui/waifu2x-ncnn-vulkan`, version: '20250915', exe: 'waifu2x-ncnn-vulkan', cpu: false, tile: true, layout: 1,
    assets: {
      win32: { url: `${GH}/nihui/waifu2x-ncnn-vulkan/releases/download/20250915/waifu2x-ncnn-vulkan-20250915-windows.zip`, size: 35497352, sha256: '7425be94b94e4c8f37a1e433ac0e0100c43790e2c37418f4b65d8235adfbdc87' },
      linux: { url: `${GH}/nihui/waifu2x-ncnn-vulkan/releases/download/20250915/waifu2x-ncnn-vulkan-20250915-linux.zip`, size: 36658685, sha256: '848e0fba55657d34da90b775b8139e9806dc754798b029f95e106ba8850a731f' },
    },
    keep: (n) => /(^|\/)(waifu2x-ncnn-vulkan(\.exe)?|vcomp140d?\.dll|LICENSE|README\.md)$/i.test(n) || /(^|\/)models-cunet\/[^/]+$/.test(n),
  },
};
const NO_VULKAN = /vkCreateInstance failed|invalid gpu device|vkEnumeratePhysicalDevices failed|failed to create gpu instance|no vulkan device|vulkan.*not found|vkCreateDevice failed/i;
const DEV_LINE = /^\[(\d+) (.+?)\]\s+queueC=/gm;
const FP16_LINE = /^\[(\d+) .+?\]\s+fp16-p\/s\/a=(\d)\/(\d)\/(\d)/gm;
const TEST_TTL = 30 * 24 * 3600e3;
const SELFTEST_MAD = 22; // a imagem de teste é suave: saídas corretas ficam entre 1 e 14
const JOB_MAD = 40;

function platformKey() { return process.platform === 'win32' ? 'win32' : process.platform === 'linux' ? 'linux' : null; }

// ------------------------------- parâmetros por ferramenta -------------------------------
// Modelos adicionados à mão pelo usuário (pasta dos modelos): nomes simples, sem caminho
const SAFE_NAME = /^[\w][\w.+-]{0,80}$/;
const ESRGAN_BUILTIN = /^(realesr-animevideov3-x[234]|realesrgan-x4plus|realesrgan-x4plus-anime)$/;
// escala pelo nome do modelo ("4x-Foo", "foo_x2", "2x"); sem indicação = 4× (o mais comum nos modelos ESRGAN)
function scaleFromName(name) { const m = /(?:^|[^a-z0-9])(?:x([234])|([234])x)(?![0-9])/i.exec(String(name)); return m ? +(m[1] || m[2]) : 4; }
function customOf(p, prefix = 'custom:') { const v = p && typeof p.model === 'string' && p.model.startsWith(prefix) ? p.model.slice(prefix.length) : null; return v && SAFE_NAME.test(v) ? v : null; }
function rifeModel(p) { const c = customOf(p); if (c && /^rife/i.test(c)) return c; return RIFE_MODELS.includes(p && p.model) ? p.model : 'rife-v4.6'; }
function esrganModel(p) { return p.model === 'general' ? 'realesrgan-x4plus' : (p.model === 'anime-x4plus' || p.model === 'x4plus-anime') ? 'realesrgan-x4plus-anime' : 'realesr-animevideov3'; }
function cuganParams(p) {
  const scale = [2, 3, 4].includes(+p.scale) ? +p.scale : 2;
  let noise = [-1, 0, 1, 2, 3].includes(+p.noise) ? +p.noise : -1;
  if (scale !== 2 && (noise === 1 || noise === 2)) noise = 3; // up3x/up4x só têm conservative, no-denoise e denoise3x
  return { scale, noise };
}
function waifuParams(p) {
  const scale = [1, 2].includes(+p.scale) ? +p.scale : 2;
  let noise = [-1, 0, 1, 2, 3].includes(+p.noise) ? +p.noise : 1;
  if (scale === 1 && noise < 0) noise = 0; // 1× sem redução de ruído não faria nada
  return { scale, noise };
}
// argumentos do modelo (sem -i/-o/-g/-t/-j); devolve também a chave do modelo para o cache do autoteste
function modelArgs(tool, p, exeDir) {
  if (tool === 'realesrgan') {
    const custom = customOf(p);
    if (custom && fs.existsSync(path.join(exeDir, 'models', custom + '.param')) && fs.existsSync(path.join(exeDir, 'models', custom + '.bin'))) {
      const scale = scaleFromName(custom);
      return { args: ['-n', custom, '-s', String(scale), '-m', path.join(exeDir, 'models'), '-f', 'png'], key: `custom-${custom}x${scale}`, scale };
    }
    const model = esrganModel(p); const scale = model === 'realesr-animevideov3' ? ([2, 3, 4].includes(+p.scale) ? +p.scale : 2) : 4;
    return { args: ['-n', model, '-s', String(scale), '-m', path.join(exeDir, 'models'), '-f', 'png'], key: `${model}x${scale}`, scale };
  }
  if (tool === 'realcugan') {
    const { scale, noise } = cuganParams(p);
    return { args: ['-n', String(noise), '-s', String(scale), '-m', path.join(exeDir, 'models-se'), '-f', 'png'], key: `se-x${scale}-n${noise}`, scale };
  }
  if (tool === 'waifu2x') {
    const { scale, noise } = waifuParams(p);
    return { args: ['-n', String(noise), '-s', String(scale), '-m', path.join(exeDir, 'models-cunet'), '-f', 'png'], key: `cunet-x${scale}-n${noise}`, scale };
  }
  const m = rifeModel(p);
  return { args: ['-m', path.join(exeDir, m), '-f', '%08d.png'], key: m, scale: 1, model: m, v4: /^rife-v4/i.test(m) };
}
function cfgArgs(cfg) {
  const a = [];
  if (cfg.g != null) a.push('-g', String(cfg.g));
  if (cfg.t) a.push('-t', String(cfg.t));
  if (cfg.j) a.push('-j', cfg.j);
  if (cfg.x) a.push('-x');
  return a;
}
const cfgKey = (c) => `g${c.g == null ? 'a' : c.g}|t${c.t || 0}|j${c.j || '-'}|x${c.x ? 1 : 0}`;
// ordem automática: placa dedicada, depois integrada, por último renderizadores por software
function devRank(name) {
  if (/llvmpipe|lavapipe|swiftshader|microsoft basic|software/i.test(name)) return 3;
  if (/intel|uhd|iris|hd graphics|arc\(tm\) graphics$/i.test(name) && !/arc\(tm\) a\d/i.test(name)) return 2;
  return 1;
}
function vendorOf(name) { return /intel/i.test(name) ? 0x8086 : /nvidia|geforce|quadro|rtx|gtx/i.test(name) ? 0x10de : /amd|radeon|ati /i.test(name) ? 0x1002 : 0; }

module.exports = function setupAiTools({ app, ipcMain, getWin, writeLog, findFfmpeg, shell, scripts }) {
  const root = () => path.join(app.getPath('userData'), 'ai-tools');
  const send = (ch, p) => { const w = getWin(); if (w && !w.isDestroyed()) w.webContents.send(ch, p); };
  const installs = new Map(); // tool -> AbortController
  const jobs = new Map();
  const fakeDir = process.env.GIFLIB_AI_FAKE_DIR || null; // testes: binários falsos que simulam placas com defeito

  const assetFor = (tool) => {
    const t = TOOLS[tool]; const k = platformKey(); if (!t || !k) return null;
    const a = { ...t.assets[k] };
    if (process.env.GIFLIB_AI_MIRROR) a.url = process.env.GIFLIB_AI_MIRROR.replace(/\/?$/, '/') + path.posix.basename(a.url); // testes: servidor local
    return a;
  };
  const installDir = (tool) => path.join(root(), `${tool}-${TOOLS[tool].version}`);
  async function findExe(dir, name) {
    const want = process.platform === 'win32' ? name + '.exe' : name;
    const stack = [dir];
    while (stack.length) {
      const d = stack.pop(); let list = [];
      try { list = await fsp.readdir(d, { withFileTypes: true }); } catch { continue; }
      for (const e of list) { const p = path.join(d, e.name); if (e.isDirectory()) stack.push(p); else if (e.name === want) return p; }
    }
    return null;
  }
  async function toolInfo(tool) {
    const t = TOOLS[tool]; const a = assetFor(tool);
    let installed = false, exe = null, layout = 0;
    if (fakeDir && fs.existsSync(path.join(fakeDir, t.exe))) { exe = path.join(fakeDir, t.exe); installed = true; layout = t.layout; }
    else {
      try { const mark = JSON.parse(await fsp.readFile(path.join(installDir(tool), '.nyangif-ok'), 'utf8')); exe = mark.exe && fs.existsSync(mark.exe) ? mark.exe : null; installed = !!exe; layout = mark.layout || 1; } catch {}
    }
    return { id: tool, label: t.label, license: t.license, home: t.home, version: t.version, installed, exe, downloadSize: a ? a.size : 0, url: a ? a.url : null, cpuFallback: t.cpu, needsUpdate: installed && layout < t.layout, installing: installs.has(tool) };
  }

  // Download em streaming com redirecionamentos (GitHub -> CDN), hash calculado durante a transferência.
  function download(url, dest, { signal, onProgress, expectSize }) {
    return new Promise((resolve, reject) => {
      let hops = 0, req = null, out = null, settled = false;
      const fail = (e) => { if (settled) return; settled = true; try { req && req.destroy(); } catch {} try { out && out.destroy(); } catch {} reject(e); };
      if (signal) signal.addEventListener('abort', () => fail(Object.assign(new Error('cancelado'), { code: 'CANCELADO' })), { once: true });
      const go = (u) => {
        const p = new URL(u);
        if (p.protocol !== 'https:' && !(process.env.GIFLIB_AI_MIRROR && p.protocol === 'http:')) return fail(new Error('protocolo não permitido'));
        req = (p.protocol === 'https:' ? https : http).get(p, { headers: { 'User-Agent': 'NyanGIF/' + app.getVersion(), Accept: 'application/octet-stream' } }, (res) => {
          if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) { res.resume(); if (++hops > 8) return fail(new Error('redirecionamentos demais')); return go(new URL(res.headers.location, u).href); }
          if (res.statusCode !== 200) { res.resume(); return fail(Object.assign(new Error('HTTP ' + res.statusCode), { code: 'HTTP' })); }
          const total = +res.headers['content-length'] || expectSize || 0;
          const h = crypto.createHash('sha256'); let got = 0, lastSent = 0;
          out = fs.createWriteStream(dest);
          res.on('data', (c) => {
            h.update(c); got += c.length;
            if (expectSize && got > expectSize) return fail(Object.assign(new Error('tamanho inesperado'), { code: 'TAMANHO' }));
            const now = Date.now(); if (now - lastSent > 200) { lastSent = now; onProgress && onProgress(got, total); }
          });
          res.on('error', fail);
          res.pipe(out);
          out.on('finish', () => { if (settled) return; settled = true; onProgress && onProgress(got, total); resolve({ size: got, sha256: h.digest('hex') }); });
          out.on('error', fail);
        });
        req.on('error', fail);
        req.setTimeout(60000, () => fail(Object.assign(new Error('sem resposta do servidor'), { code: 'TIMEOUT' })));
      };
      go(url);
    });
  }

  ipcMain.handle('ai:status', async () => {
    const out = { platform: platformKey(), supported: !!platformKey(), tools: {}, ffmpeg: !!(findFfmpeg && findFfmpeg()) };
    for (const k of Object.keys(TOOLS)) out.tools[k] = await toolInfo(k);
    return out;
  });
  ipcMain.handle('ai:install', async (_e, tool) => {
    if (!TOOLS[tool]) return { ok: false, error: 'TOOL' };
    const a = assetFor(tool); if (!a) return { ok: false, error: 'PLATAFORMA' };
    if (installs.has(tool)) return { ok: false, error: 'EM_ANDAMENTO' };
    const ctrl = new AbortController(); installs.set(tool, ctrl);
    const dir = installDir(tool); const zip = path.join(root(), `${tool}.zip.part`);
    const prog = (phase, done, total) => send('ai:install-progress', { tool, phase, done, total });
    try {
      await fsp.mkdir(root(), { recursive: true });
      prog('download', 0, a.size);
      const r = await download(a.url, zip, { signal: ctrl.signal, expectSize: a.size, onProgress: (d, t) => prog('download', d, t) });
      prog('verify', r.size, a.size);
      if (r.size !== a.size) throw Object.assign(new Error(`tamanho ${r.size} ≠ ${a.size}`), { code: 'VERIFICACAO' });
      if (r.sha256 !== a.sha256) throw Object.assign(new Error('SHA-256 não confere'), { code: 'VERIFICACAO' });
      await fsp.rm(dir, { recursive: true, force: true });
      prog('extract', 0, 1);
      const files = await extractZip(zip, dir, { keep: TOOLS[tool].keep, signal: ctrl.signal });
      const exe = await findExe(dir, TOOLS[tool].exe);
      if (!exe) throw Object.assign(new Error('executável não encontrado no pacote'), { code: 'PACOTE' });
      if (process.platform !== 'win32') await fsp.chmod(exe, 0o755);
      await fsp.writeFile(path.join(dir, '.nyangif-ok'), JSON.stringify({ exe, sha256: a.sha256, url: a.url, files: files.length, layout: TOOLS[tool].layout, at: Date.now() }));
      devCache.delete(exe);
      prog('done', 1, 1);
      writeLog('info', `IA: ${tool} instalado em ${dir} (${files.length} arquivos)`);
      return { ok: true, info: await toolInfo(tool) };
    } catch (e) {
      writeLog('warn', `IA: instalação de ${tool} falhou: ${e.code || ''} ${e.message}`);
      await fsp.rm(dir, { recursive: true, force: true }).catch(() => {});
      return { ok: false, error: e.code || 'ERRO', detail: e.message };
    } finally {
      installs.delete(tool); await fsp.rm(zip, { force: true }).catch(() => {});
    }
  });
  // Pasta raiz das ferramentas/modelos: o usuário pode olhar ou acrescentar modelos à mão.
  ipcMain.handle('ai:open-models-folder', async () => {
    const dir = root();
    try { await fsp.mkdir(dir, { recursive: true }); } catch (e) { return { ok: false, error: e.message, path: dir }; }
    if (process.env.NYANGIF_NO_SHELL_OPEN) { writeLog('info', 'IA: abrir pasta dos modelos (teste): ' + dir); return { ok: true, path: dir, test: true }; }
    const err = shell ? await shell.openPath(dir) : 'shell indisponível';
    if (err) writeLog('warn', 'IA: não abriu a pasta dos modelos: ' + err);
    return { ok: !err, path: dir, error: err || null };
  });
  // Modelos extras colocados à mão: Real-ESRGAN (par .param/.bin em models/) e RIFE (pastas rife-* com flownet.param)
  ipcMain.handle('ai:models', async () => {
    const out = { root: root(), tools: {} };
    for (const tool of ['realesrgan', 'rife']) {
      const info = await toolInfo(tool); const ent = { installed: info.installed, dir: info.installed ? path.dirname(info.exe) : installDir(tool), custom: [] };
      if (info.installed) {
        const base = path.dirname(info.exe);
        try {
          if (tool === 'realesrgan') {
            const files = await fsp.readdir(path.join(base, 'models'));
            for (const f of files) {
              if (!f.endsWith('.param')) continue; const name = f.slice(0, -6);
              if (ESRGAN_BUILTIN.test(name) || !SAFE_NAME.test(name) || !files.includes(name + '.bin')) continue;
              ent.custom.push({ name, scale: scaleFromName(name) });
            }
          } else {
            for (const d of await fsp.readdir(base, { withFileTypes: true })) {
              if (!d.isDirectory() || RIFE_MODELS.includes(d.name) || !/^rife/i.test(d.name) || !SAFE_NAME.test(d.name)) continue;
              if (fs.existsSync(path.join(base, d.name, 'flownet.param')) && fs.existsSync(path.join(base, d.name, 'flownet.bin'))) ent.custom.push({ name: d.name, v4: /^rife-v4/i.test(d.name) });
            }
          }
        } catch {}
        ent.custom.sort((a, b) => a.name.localeCompare(b.name));
      }
      out.tools[tool] = ent;
    }
    return out;
  });
  ipcMain.handle('ai:cancel-install', (_e, tool) => { const c = installs.get(tool); if (c) c.abort(); return !!c; });
  ipcMain.handle('ai:uninstall', async (_e, tool) => { if (!TOOLS[tool]) return false; await fsp.rm(installDir(tool), { recursive: true, force: true }); return true; });

  // ------------------------------- processos -------------------------------
  const noGpuEnv = () => process.env.GIFLIB_AI_NO_GPU ? { VK_ICD_FILENAMES: path.join(os.tmpdir(), 'nyangif-sem-vulkan.json'), VK_DRIVER_FILES: path.join(os.tmpdir(), 'nyangif-sem-vulkan.json') } : {};
  // roda um processo; holder.proc guarda o filho para cancelar; onTick(nSaídas) a cada 400 ms
  function run(exe, args, { holder, outDir, onTick, timeout = 0, cwd } = {}) {
    return new Promise((resolve) => {
      const t0 = Date.now(); let err = ''; let last = -1, timedOut = false;
      let proc;
      try { proc = spawn(exe, args, { cwd: cwd || path.dirname(exe), windowsHide: true, env: { ...process.env, ...noGpuEnv() } }); }
      catch (e) { resolve({ code: -1, err: e.message, ms: 0 }); return; }
      if (holder) holder.proc = proc;
      const timer = outDir && onTick ? setInterval(async () => {
        let n = 0; try { n = (await fsp.readdir(outDir)).filter((f) => f.endsWith('.png')).length; } catch {}
        if (n !== last) { last = n; onTick(n, Date.now() - t0); }
      }, 400) : null;
      const kt = timeout ? setTimeout(() => { timedOut = true; killTree(proc); }, timeout) : null;
      proc.stdout.on('data', () => {});
      proc.stderr.on('data', (d) => { err += d; if (err.length > 20000) err = err.slice(-20000); });
      proc.on('error', (e) => { clearInterval(timer); clearTimeout(kt); resolve({ code: -1, err: e.message, ms: Date.now() - t0 }); });
      proc.on('close', (code, sig) => { clearInterval(timer); clearTimeout(kt); if (holder && holder.proc === proc) holder.proc = null; resolve({ code, sig, err, timedOut, ms: Date.now() - t0 }); });
    });
  }
  function killTree(proc) {
    if (!proc) return;
    if (process.platform === 'win32') { try { spawn('taskkill', ['/pid', String(proc.pid), '/T', '/F'], { windowsHide: true }); } catch {} }
    else { try { proc.kill('SIGKILL'); } catch {} }
  }
  const pngList = async (d) => { try { return (await fsp.readdir(d)).filter((f) => f.endsWith('.png')).sort(); } catch { return []; } };
  const lastLines = (s, n = 3) => String(s || '').trim().split('\n').filter((l) => !/^\[\d+ /.test(l)).slice(-n).join(' ');

  // ------------------------------- placas de vídeo -------------------------------
  // Os binários ncnn listam as placas no stderr ao iniciar ("[0 Intel(R) UHD Graphics]  queueC=..."). Rodar com
  // uma pasta de entrada vazia lista as placas sem carregar modelo (~0,3 s).
  const devCache = new Map(); // exe -> { at, list }
  const liveTmp = new Set(); // pastas temporárias em uso (apagadas também se o app fechar no meio)
  const dbgTmp = process.env.NYANGIF_DEBUG_TMP ? (m) => writeLog('info', 'temp: ' + m) : () => {};
  const rmTemp = (d) => fsp.rm(d, { recursive: true, force: true, maxRetries: 4, retryDelay: 80 }).then(() => dbgTmp('apagada ' + d), (e) => writeLog('warn', `IA: não apagou a pasta temporária ${d}: ${e.code || e.message}`));
  async function listDevices(tool, exe) {
    const hit = devCache.get(exe); if (hit && Date.now() - hit.at < 120000) return hit.list;
    const tmp = await fsp.mkdtemp(path.join(os.tmpdir(), 'nyangif-ai-')); liveTmp.add(tmp); dbgTmp(`placas ${tool} ${tmp}`);
    try {
      await fsp.mkdir(path.join(tmp, 'in')); await fsp.mkdir(path.join(tmp, 'out'));
      const args = ['-i', path.join(tmp, 'in'), '-o', path.join(tmp, 'out')].concat(tool === 'rife' ? ['-m', path.join(path.dirname(exe), 'rife-v4.6'), '-f', '%08d.png'] : ['-f', 'png']);
      const r = await run(exe, args, { timeout: 20000 }); dbgTmp(`placas ${tool} saiu ${r.code} ${r.sig || ''} ${r.ms} ms ${tmp}`);
      const list = []; const fp = {};
      for (const m of String(r.err).matchAll(FP16_LINE)) fp[m[1]] = `${m[2]}/${m[3]}/${m[4]}`;
      for (const m of String(r.err).matchAll(DEV_LINE)) if (!list.some((d) => d.id === +m[1])) list.push({ id: +m[1], name: m[2].trim(), fp16: fp[m[1]] || null });
      devCache.set(exe, { at: Date.now(), list });
      return list;
    } finally { rmTemp(tmp).finally(() => liveTmp.delete(tmp)); } // segue na lista até sumir (o app pode fechar antes)
  }
  // versão do driver (Chromium) para invalidar o cache do autoteste quando o driver muda
  let gpuInfo = null;
  async function driverFor(name) {
    if (/^CPU$/.test(name)) return 'cpu';
    if (!gpuInfo) { try { gpuInfo = await Promise.race([app.getGPUInfo('basic'), new Promise((r) => setTimeout(() => r({}), 3000))]); } catch { gpuInfo = {}; } }
    const devs = (gpuInfo && gpuInfo.gpuDevice) || []; const v = vendorOf(name);
    const d = devs.find((x) => v && x.vendorId === v) || null;
    return d ? `${d.driverVendor || ''} ${d.driverVersion || ''}`.trim() || '?' : '?';
  }
  const testsFile = () => path.join(app.getPath('userData'), 'ai-gpu-tests.json');
  let tests = null;
  function loadTests() {
    if (tests) return tests;
    try { tests = JSON.parse(fs.readFileSync(testsFile(), 'utf8')) || {}; } catch { tests = {}; }
    const now = Date.now(); for (const k of Object.keys(tests)) if (!tests[k] || now - tests[k].at > TEST_TTL) delete tests[k];
    return tests;
  }
  // Gravação síncrona e atômica: o resultado não se perde se o app fechar logo depois do trabalho.
  function saveTests() {
    const f = testsFile(), tmp = f + '.tmp';
    try { fs.writeFileSync(tmp, JSON.stringify(tests, null, 1)); fs.renameSync(tmp, f); } catch {}
  }
  async function testKey(tool, mkey, cfg) { return `${tool}@${TOOLS[tool].version}|${mkey}|${cfg.name}|${await driverFor(cfg.name)}|${cfgKey(cfg)}`; }
  async function remember(tool, mkey, cfg, res) { loadTests()[await testKey(tool, mkey, cfg)] = { ok: res.ok, reason: res.reason || null, mad: res.mad, chromaRatio: res.chromaRatio, at: Date.now() }; saveTests(); }

  // escada de configurações para uma ferramenta e preferência de dispositivo ('auto' | 'cpu' | 'gpu:<nome>')
  function ladder(tool, devices, pref) {
    const T = TOOLS[tool]; let devs = devices.slice(); let note = null;
    if (pref === 'cpu') devs = [];
    else if (typeof pref === 'string' && pref.startsWith('gpu:')) {
      const want = pref.slice(4); const d = devs.find((x) => x.name === want);
      if (d) devs = [d]; else note = 'DEVICE_GONE';
    }
    devs.sort((a, b) => devRank(a.name) - devRank(b.name) || a.id - b.id);
    const out = [];
    for (const d of devs) {
      const base = { g: d.id, name: d.name, fp16: d.fp16 };
      out.push({ ...base });
      out.push(T.tile ? { ...base, t: 64, j: '1:1:1' } : { ...base, j: '1:1:1', x: true });
    }
    if (T.cpu) out.push({ g: -1, name: 'CPU' });
    return { list: out, note };
  }

  // Autoteste: imagem conhecida (64×48) processada com a mesma ferramenta/modelo/configuração do trabalho.
  async function selfTest(tool, exe, params, cfg, holder) {
    const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'nyangif-ai-')); liveTmp.add(dir); dbgTmp(`autoteste ${tool} ${dir}`);
    try {
      const inDir = path.join(dir, 'in'), outDir = path.join(dir, 'out');
      await fsp.mkdir(inDir); await fsp.mkdir(outDir);
      const ref = png.testPattern(64, 48); const buf = png.encodePng(ref, { alpha: false, level: 1 });
      const ma = modelArgs(tool, params, path.dirname(exe));
      let args;
      if (tool === 'rife') {
        await fsp.writeFile(path.join(inDir, '00000000.png'), buf); await fsp.writeFile(path.join(inDir, '00000001.png'), buf);
        args = ['-i', inDir, '-o', outDir].concat(ma.args, ma.v4 ? ['-n', '3'] : []);
      } else {
        await fsp.writeFile(path.join(inDir, '00000000.png'), buf);
        args = ['-i', inDir, '-o', outDir].concat(ma.args);
      }
      args = args.concat(cfgArgs(cfg));
      const r = await run(exe, args, { holder, timeout: 180000 });
      const outs = await pngList(outDir);
      if (r.code !== 0 || !outs.length) {
        const noVk = NO_VULKAN.test(r.err || '');
        return { ok: false, reason: r.timedOut ? 'TEMPO' : noVk ? 'NO_VULKAN' : 'FALHOU', detail: lastLines(r.err), ms: r.ms };
      }
      const pick = tool === 'rife' ? outs[Math.min(1, outs.length - 1)] : outs[0];
      const out = png.decodePng(await fsp.readFile(path.join(outDir, pick)));
      const c = png.compareImages(ref, out, { maxMad: SELFTEST_MAD });
      // CPU "por engano": o binário pode cair sozinho para a CPU quando não há Vulkan
      return { ...c, ms: r.ms, cpu: cfg.g === -1 || (NO_VULKAN.test(r.err || '') && cfg.g !== -1) };
    } catch (e) {
      return { ok: false, reason: 'FALHOU', detail: e.message };
    } finally { rmTemp(dir).finally(() => liveTmp.delete(dir)); }
  }
  async function ensureTested(tool, exe, params, cfg, holder, force) {
    const mkey = modelArgs(tool, params, path.dirname(exe)).key;
    const k = await testKey(tool, mkey, cfg);
    const hit = !force && loadTests()[k];
    if (hit) return { ...hit, cached: true };
    const res = await selfTest(tool, exe, params, cfg, holder);
    // falhas de infraestrutura (sem Vulkan, tempo esgotado) não ficam no cache: podem mudar com driver/carga
    if (res.ok || ['CINZA', 'DISTORCIDO', 'VAZIO'].includes(res.reason)) await remember(tool, mkey, cfg, res);
    writeLog(res.ok ? 'info' : 'warn', `IA: autoteste ${tool} ${mkey} em "${cfg.name}" (${cfgKey(cfg)}, fp16=${cfg.fp16 || '-'}): ${res.ok ? 'ok' : res.reason} mad=${res.mad} croma=${res.chromaRatio} ${res.detail || ''}`);
    return res;
  }

  // Botão "Testar placa": testa a ferramenta nas placas pedidas (ignora o cache) e devolve um relatório.
  ipcMain.handle('ai:devices', async (_e, { tool } = {}) => {
    const order = [tool, ...Object.keys(TOOLS)].filter((t, i, a) => TOOLS[t] && a.indexOf(t) === i);
    for (const t of order) {
      const info = await toolInfo(t); if (!info.installed) continue;
      try { return { ok: true, from: t, devices: await listDevices(t, info.exe), cpu: TOOLS[tool] ? TOOLS[tool].cpu : false }; } catch {}
    }
    return { ok: false, devices: [], cpu: TOOLS[tool] ? TOOLS[tool].cpu : false };
  });
  const testHolders = new Set();
  ipcMain.handle('ai:gpu-test', async (_e, { tool, params = {}, device = 'auto' } = {}) => {
    if (!TOOLS[tool]) return { ok: false, error: 'TOOL' };
    const info = await toolInfo(tool); if (!info.installed) return { ok: false, error: 'NAO_INSTALADO' };
    const holder = {}; testHolders.add(holder);
    try {
      const devices = await listDevices(tool, info.exe);
      const { list, note } = ladder(tool, devices, device);
      if (!list.length) return { ok: false, error: device === 'cpu' ? 'SEM_CPU' : 'NO_VULKAN', devices };
      const results = []; let chosen = null;
      const tried = new Set();
      for (const cfg of list) {
        // por placa: se a configuração padrão passou, não precisa testar a de blocos menores
        if (tried.has(cfg.name) && results.some((r) => r.name === cfg.name && r.ok)) continue;
        tried.add(cfg.name);
        send('ai:test-progress', { tool, name: cfg.name, cfg: cfgKey(cfg) });
        const r = await ensureTested(tool, info.exe, params, cfg, holder, true);
        results.push({ name: cfg.name, g: cfg.g, t: cfg.t || 0, j: cfg.j || null, x: !!cfg.x, fp16: cfg.fp16 || null, ok: !!r.ok, reason: r.reason || null, mad: r.mad, chromaRatio: r.chromaRatio, ms: r.ms, detail: r.detail || null });
        if (r.ok && !chosen) chosen = results[results.length - 1];
      }
      return { ok: true, devices, results, chosen, note };
    } finally { testHolders.delete(holder); }
  });
  ipcMain.handle('ai:gpu-test-cancel', () => { for (const h of testHolders) killTree(h.proc); return true; });

  // ------------------------------- trabalhos -------------------------------
  const pad = (i) => String(i).padStart(8, '0') + '.png';
  ipcMain.handle('ai:job-create', async (_e, { tool, count, scriptId } = {}) => {
    let exe, script = null;
    if (tool === 'mi') { exe = findFfmpeg && findFfmpeg(); if (!exe) return { ok: false, error: 'NO_FFMPEG' }; }
    else if (tool === 'script') {
      if (!scripts) return { ok: false, error: 'TOOL' };
      if (!scripts.acknowledged()) return { ok: false, error: 'SCRIPT_AVISO' };
      script = await scripts.get(scriptId); if (!script) return { ok: false, error: 'SCRIPT_FALTA' };
      exe = null;
    }
    else {
      if (!TOOLS[tool]) return { ok: false, error: 'TOOL' };
      const info = await toolInfo(tool); if (!info.installed) return { ok: false, error: 'NAO_INSTALADO' };
      exe = info.exe;
    }
    const id = crypto.randomBytes(6).toString('hex');
    const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'nyangif-ai-')); dbgTmp(`trabalho ${tool} ${dir}`);
    await fsp.mkdir(path.join(dir, 'in')); await fsp.mkdir(path.join(dir, 'out'));
    jobs.set(id, { id, tool, dir, exe, script, count: +count || 0, proc: null, cancelled: false, alpha: false, rgbFrames: new Set(), n: 0 });
    return { ok: true, jobId: id };
  });
  // Normaliza cada quadro para PNG 8 bits: RIFE/ffmpeg sempre RGB (o alfa é reaplicado no app a partir do quadro
  // original); ampliadores recebem RGB quando o quadro é opaco e RGBA quando tem transparência (ver job-run).
  ipcMain.handle('ai:job-frame', async (_e, { jobId, i, png: data } = {}) => {
    const j = jobs.get(jobId); if (!j || !Number.isInteger(i) || i < 0 || i > 100000) return false;
    const buf = Buffer.from(data);
    let img;
    try { img = png.decodePng(buf); } catch (e) { writeLog('warn', `IA: quadro ${i} não é PNG válido: ${e.message}`); return false; }
    const alpha = png.hasAlpha(img);
    if (alpha) j.alpha = true;
    const rgbOnly = j.tool === 'rife' || j.tool === 'mi';
    const hd = png.pngHeader(buf);
    // scripts (contrato v1): sempre RGBA 8 bits, sem entrelaçamento
    if (j.tool === 'script') {
      const keep = hd.depth === 8 && !hd.interlace && hd.ct === 6;
      await fsp.writeFile(path.join(j.dir, 'in', pad(i)), keep ? buf : png.encodePng(img, { alpha: true, level: 1 }));
      j.n = Math.max(j.n, i + 1);
      return true;
    }
    const keepAsIs = hd.depth === 8 && !hd.interlace && ((rgbOnly || !alpha) ? hd.ct === 2 : hd.ct === 6);
    const outBuf = keepAsIs ? buf : png.encodePng(img, { alpha: !rgbOnly && alpha, level: 1 });
    if (!rgbOnly && !alpha) j.rgbFrames.add(i); else j.rgbFrames.delete(i);
    await fsp.writeFile(path.join(j.dir, 'in', pad(i)), outBuf);
    j.n = Math.max(j.n, i + 1);
    return true;
  });
  // animação com transparência: todos os quadros vão como RGBA (mistura RGB/RGBA muda o caminho dos binários)
  async function unifyChannels(j) {
    if (j.tool === 'rife' || j.tool === 'mi' || !j.alpha || !j.rgbFrames.size) return;
    for (const i of j.rgbFrames) {
      const f = path.join(j.dir, 'in', pad(i));
      const img = png.decodePng(await fsp.readFile(f));
      await fsp.writeFile(f, png.encodePng(img, { alpha: true, level: 1 }));
    }
    j.rgbFrames.clear();
  }

  // Executa a ferramenta com uma configuração; devolve { ok, outDir, outs, ms, err, noVk }
  async function execute(j, params, cfg, onTick) {
    const inDir = path.join(j.dir, 'in'), exeDir = path.dirname(j.exe);
    const ma = modelArgs(j.tool, params, exeDir);
    const extra = cfgArgs(cfg);
    const work = path.join(j.dir, 'w-' + crypto.randomBytes(3).toString('hex'));
    await fsp.mkdir(work);
    const n = j.n;
    if (j.tool !== 'rife') {
      const outDir = path.join(work, 'out'); await fsp.mkdir(outDir);
      const args = ['-i', inDir, '-o', outDir].concat(ma.args, extra);
      writeLog('info', `IA: ${j.tool} ${args.join(' ')}`);
      const r = await run(j.exe, args, { holder: j, outDir, onTick: (d, el) => onTick(d, n, el) });
      const outs = await pngList(outDir);
      return { ok: r.code === 0 && outs.length === n, outDir, outs, ms: r.ms, err: r.err, code: r.code, noVk: NO_VULKAN.test(r.err || '') && outs.length < n, cpuByErr: r.code === 0 && NO_VULKAN.test(r.err || '') };
    }
    // RIFE: v4/v4.6 geram qualquer quantidade de quadros (-n); o rife-anime só dobra (passos de 0,5), então 4× = 2 passadas
    const k = [2, 4].includes(+params.factor) ? +params.factor : 2;
    const loop = params.loop !== false && n > 1;
    let srcDir = inDir, m = n, total = 0, cpuByErr = false, last = null;
    const passes = ma.v4 ? [k] : (k === 4 ? [2, 2] : [2]);
    for (let p = 0; p < passes.length; p++) {
      const f = passes[p];
      const pin = path.join(work, 'in' + p); await fsp.mkdir(pin);
      for (let i = 0; i < m; i++) await linkOrCopy(path.join(srcDir, pad(i)), path.join(pin, pad(i)));
      if (loop) await linkOrCopy(path.join(srcDir, pad(0)), path.join(pin, pad(m))); // fecha o laço: último -> primeiro
      const nin = loop ? m + 1 : m;
      const expected = ma.v4 ? (nin - 1) * f + 1 : nin * 2;
      const pout = path.join(work, 'out' + p); await fsp.mkdir(pout);
      const args = ['-i', pin, '-o', pout].concat(ma.args, ma.v4 ? ['-n', String(expected)] : [], extra);
      writeLog('info', `IA: rife ${args.join(' ')}`);
      const r = await run(j.exe, args, { holder: j, outDir: pout, onTick: (d, el) => onTick(total + d, total + expected * (passes.length - p), el) });
      const outs = await pngList(pout);
      last = r;
      if (r.code !== 0 || outs.length < expected) return { ok: false, outs: [], ms: r.ms, err: r.err, code: r.code, noVk: NO_VULKAN.test(r.err || '') };
      if (NO_VULKAN.test(r.err || '')) cpuByErr = true;
      // quantos quadros manter: com laço, descarta a cópia final do primeiro quadro (e o extra do rife-anime)
      const keepN = ma.v4 ? (loop ? expected - 1 : expected) : (loop ? 2 * m : 2 * m - 1);
      const kept = path.join(work, 'k' + p); await fsp.mkdir(kept);
      for (let i = 0; i < keepN; i++) await fsp.rename(path.join(pout, outs[i]), path.join(kept, pad(i)));
      total += expected; srcDir = kept; m = keepN;
    }
    return { ok: true, outDir: srcDir, outs: await pngList(srcDir), ms: last ? last.ms : 0, err: last ? last.err : '', code: 0, cpuByErr };
  }
  async function linkOrCopy(a, b) { try { await fsp.link(a, b); } catch { await fsp.copyFile(a, b); } }

  // Verificação da saída: amostras comparadas com a entrada (cor colapsada, imagem vazia ou distorcida).
  async function verifyOutput(j, params, res) {
    const inDir = path.join(j.dir, 'in'); const n = j.n;
    const read = async (f) => png.decodePng(await fsp.readFile(f));
    const half = (img) => png.boxDownscale(img, Math.max(8, img.width >> 1), Math.max(8, img.height >> 1));
    const checks = [];
    if (j.tool === 'rife') {
      const k = [2, 4].includes(+params.factor) ? +params.factor : 2;
      // quadros interpolados (os exatos são cópias da entrada); comparação só de cor (o movimento muda os pixels)
      const idx = [...new Set([1, Math.floor(n / 2) * k + 1, (n - 2) * k + 1].filter((o) => o > 0 && o < res.outs.length && o % k))];
      for (const o of idx) {
        const a = Math.floor(o / k), b = (a + 1) % n;
        const A = await read(path.join(inDir, pad(a))), B = await read(path.join(inDir, pad(b)));
        const mix = { width: A.width, height: A.height, data: new Uint8Array(A.data.length) };
        for (let i = 0; i < A.data.length; i++) mix.data[i] = (A.data[i] + B.data[i]) >> 1;
        const O = await read(path.join(res.outDir, res.outs[o]));
        if (O.width !== A.width || O.height !== A.height) { checks.push({ ok: false, reason: 'DISTORCIDO', frame: o }); continue; }
        checks.push({ ...png.compareImages(mix, O, { maxMad: 255 }), frame: o });
      }
    } else {
      const idx = [...new Set([0, Math.floor(n / 2), n - 1])];
      for (const i of idx) {
        const I = await read(path.join(inDir, pad(i))); const O = await read(path.join(res.outDir, res.outs[i]));
        const scale = O.width / I.width;
        if (Math.abs(O.height / I.height - scale) > 0.05 || scale < 0.99) { checks.push({ ok: false, reason: 'DISTORCIDO', frame: i }); continue; }
        const Iq = half(I); const Oq = png.boxDownscale(O, Iq.width, Iq.height);
        checks.push({ ...png.compareImages(Iq, Oq, { maxMad: JOB_MAD }), frame: i });
      }
    }
    const bad = checks.find((c) => !c.ok);
    return bad ? { ok: false, reason: bad.reason, mad: bad.mad, chromaRatio: bad.chromaRatio, frame: bad.frame } : { ok: true };
  }

  ipcMain.handle('ai:job-run', async (_e, { jobId, params = {} } = {}) => {
    const j = jobs.get(jobId); if (!j) return { ok: false, error: 'JOB' };
    if (!j.n) return { ok: false, error: 'SEM_QUADROS' };
    if (j.tool === 'mi') return runMinterpolate(j, params);
    if (j.cancelled) return { ok: false, error: 'CANCELADO' };
    if (j.tool === 'script') return scripts.run(j, params, { send, killTree });
    const T = TOOLS[j.tool];
    if (j.tool === 'rife' && !fs.existsSync(path.join(path.dirname(j.exe), rifeModel(params)))) return { ok: false, error: 'MODELO_FALTA' };
    await unifyChannels(j);
    const devices = await listDevices(j.tool, j.exe).catch(() => []);
    const pref = params.device || 'auto';
    const { list, note } = ladder(j.tool, devices, pref);
    if (!list.length) {
      writeLog('warn', `IA: ${j.tool}: nenhuma placa Vulkan e sem modo processador (preferência ${pref})`);
      return { ok: false, error: pref === 'cpu' ? 'SEM_CPU' : 'NO_VULKAN' };
    }
    const fallbacks = []; let lastErr = null, allNoVk = true;
    const total = j.tool === 'rife' ? null : j.n;
    for (let s = 0; s < list.length; s++) {
      const cfg = list[s];
      if (j.cancelled) return { ok: false, error: 'CANCELADO' };
      send('ai:job-progress', { jobId: j.id, phase: 'selftest', device: cfg.name, cpu: cfg.g === -1, step: s });
      const test = await ensureTested(j.tool, j.exe, params, cfg, j, false);
      if (j.cancelled) return { ok: false, error: 'CANCELADO' };
      if (!test.ok) {
        if (test.reason !== 'NO_VULKAN') allNoVk = false;
        fallbacks.push({ name: cfg.name, t: cfg.t || 0, x: !!cfg.x, stage: 'test', reason: test.reason });
        continue;
      }
      send('ai:job-progress', { jobId: j.id, phase: 'run', done: 0, total: total || 0, device: cfg.name, cpu: cfg.g === -1, step: s });
      const res = await execute(j, params, cfg, (d, tot, el) => send('ai:job-progress', { jobId: j.id, phase: 'run', done: d, total: tot, elapsed: el, eta: d > 0 ? Math.round(el / d * (tot - d)) : null, device: cfg.name, cpu: cfg.g === -1 }));
      if (j.cancelled) return { ok: false, error: 'CANCELADO' };
      if (!res.ok) {
        if (!res.noVk) allNoVk = false;
        lastErr = lastLines(res.err);
        writeLog('warn', `IA: ${j.tool} falhou em "${cfg.name}" (${cfgKey(cfg)}, código ${res.code}): ${String(res.err || '').slice(-600)}`);
        fallbacks.push({ name: cfg.name, t: cfg.t || 0, x: !!cfg.x, stage: 'run', reason: res.noVk ? 'NO_VULKAN' : 'FALHOU' });
        continue;
      }
      allNoVk = false;
      send('ai:job-progress', { jobId: j.id, phase: 'verify', device: cfg.name, cpu: cfg.g === -1 });
      const v = await verifyOutput(j, params, res);
      if (!v.ok) {
        writeLog('warn', `IA: saída de ${j.tool} em "${cfg.name}" (${cfgKey(cfg)}) reprovada: ${v.reason} quadro ${v.frame} mad=${v.mad} croma=${v.chromaRatio}`);
        await remember(j.tool, modelArgs(j.tool, params, path.dirname(j.exe)).key, cfg, { ok: false, reason: v.reason, mad: v.mad, chromaRatio: v.chromaRatio });
        fallbacks.push({ name: cfg.name, t: cfg.t || 0, x: !!cfg.x, stage: 'verify', reason: v.reason });
        await fsp.rm(path.dirname(res.outDir), { recursive: true, force: true }).catch(() => {});
        send('ai:job-progress', { jobId: j.id, phase: 'retry', reason: v.reason, device: cfg.name });
        continue;
      }
      j.outDir = res.outDir; j.outs = res.outs;
      const cpu = cfg.g === -1 || !!res.cpuByErr;
      if (cpu) writeLog('warn', `IA: ${j.tool}: processado na CPU`);
      return { ok: true, count: res.outs.length, ms: res.ms, cpu, device: cpu ? 'CPU' : cfg.name, tile: cfg.t || 0, fallbacks, note, alpha: j.alpha };
    }
    if (allNoVk) {
      writeLog('warn', `IA: ${j.tool}: Vulkan indisponível`);
      return { ok: false, error: 'NO_VULKAN', fallbacks };
    }
    return { ok: false, error: 'GPU_RUIM', detail: lastErr, fallbacks, cpuAvailable: T.cpu };
  });

  // ffmpeg minterpolate (sem IA, compensação de movimento): normaliza para taxa constante, interpola e devolve PNGs
  async function runMinterpolate(j, params) {
    const n = j.n; const durs = Array.isArray(params.durs) ? params.durs.map((d) => Math.max(20, +d || 100)) : new Array(n).fill(100);
    const k = [2, 3, 4].includes(+params.factor) ? +params.factor : 2;
    const sorted = durs.slice().sort((a, b) => a - b); const med = sorted[Math.floor(sorted.length / 2)];
    const base = Math.max(2, Math.min(50, Math.round(1000 / med)));
    const outFps = Math.min(50, base * k); // GIF: menos de 20 ms por quadro não é respeitado pelos navegadores
    const totalMs = durs.reduce((a, b) => a + b, 0);
    const outCount = Math.max(1, Math.round(totalMs * outFps / 1000));
    if (outCount > 3000) return { ok: false, error: 'MUITOS_QUADROS' };
    const inDir = path.join(j.dir, 'in'), outDir = path.join(j.dir, 'out');
    const lines = ['ffconcat version 1.0'];
    for (let i = 0; i < n; i++) lines.push(`file '${pad(i)}'`, 'option framerate 1000', `duration ${(durs[i] / 1000).toFixed(3)}`);
    // cauda: o minterpolate precisa de quadros depois do último para gerar os intermediários finais
    // (com laço, o primeiro e o segundo quadros: interpola último -> primeiro); -frames:v corta no total exato
    const tail = params.loop !== false ? [0, Math.min(1, n - 1)] : [n - 1, n - 1];
    for (const i of tail) lines.push(`file '${pad(i)}'`, 'option framerate 1000', `duration ${(durs[i] / 1000).toFixed(3)}`);
    await fsp.writeFile(path.join(inDir, 'lista.txt'), lines.join('\n'));
    await fsp.rm(outDir, { recursive: true, force: true }); await fsp.mkdir(outDir);
    const vf = `fps=${base},minterpolate=fps=${outFps}:mi_mode=mci:mc_mode=aobmc:me_mode=bidir:vsbmc=1:scd=fdiff`;
    const args = ['-hide_banner', '-y', '-f', 'concat', '-safe', '0', '-i', 'lista.txt', '-vf', vf, '-frames:v', String(outCount), '-pix_fmt', 'rgb24', '-start_number', '0', path.join(outDir, '%08d.png')];
    writeLog('info', `ffmpeg minterpolate: ${args.join(' ')}`);
    const r = await run(j.exe, args, { holder: j, cwd: inDir, outDir, onTick: (d, el) => send('ai:job-progress', { jobId: j.id, phase: 'run', done: d, total: outCount, elapsed: el, eta: d > 0 ? Math.round(el / d * (outCount - d)) : null }) });
    if (j.cancelled) return { ok: false, error: 'CANCELADO' };
    const outs = await pngList(outDir);
    if (r.code !== 0 || !outs.length) return { ok: false, error: 'FALHOU', detail: lastLines(r.err) };
    j.outDir = outDir; j.outs = outs;
    return { ok: true, count: outs.length, ms: r.ms, fps: outFps, frameMs: 1000 / outFps, alpha: j.alpha };
  }

  ipcMain.handle('ai:job-read', async (_e, { jobId, i } = {}) => {
    const j = jobs.get(jobId); if (!j || !j.outs || !j.outs[i]) return null;
    const b = await fsp.readFile(path.join(j.outDir, j.outs[i]));
    return new Uint8Array(b.buffer, b.byteOffset, b.byteLength);
  });
  ipcMain.handle('ai:job-cancel', (_e, jobId) => { const j = jobs.get(jobId); if (!j) return false; j.cancelled = true; killTree(j.proc); return true; });
  ipcMain.handle('ai:job-cleanup', async (_e, jobId) => {
    const j = jobs.get(jobId); if (!j) return false;
    j.cancelled = true; killTree(j.proc); jobs.delete(jobId);
    liveTmp.add(j.dir); await rmTemp(j.dir); liveTmp.delete(j.dir); return true;
  });
  app.on('will-quit', () => {
    for (const j of jobs.values()) { killTree(j.proc); try { fs.rmSync(j.dir, { recursive: true, force: true }); } catch {} }
    dbgTmp(`fechando: ${jobs.size} trabalhos, ${liveTmp.size} temporárias`);
    for (const d of liveTmp) { try { fs.rmSync(d, { recursive: true, force: true }); } catch {} }
    for (const h of testHolders) killTree(h.proc);
  });
  return { TOOLS };
};
module.exports.TOOLS = TOOLS;
module.exports._internal = { modelArgs, cuganParams, waifuParams, devRank, cfgKey, scaleFromName, rifeModel };
