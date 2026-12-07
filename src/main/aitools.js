// NyanGIF — ferramentas de IA (RIFE: interpolação de quadros; Real-ESRGAN e waifu2x: aumento de resolução).
// Os executáveis ncnn-vulkan NÃO vêm com o app: são baixados no primeiro uso das releases oficiais no GitHub,
// conferidos por tamanho e SHA-256 fixados aqui, extraídos em userData/ai-tools e executados como processos
// filhos sobre PNGs numa pasta temporária. GPU: Vulkan. Sem Vulkan, o RIFE cai para a CPU (-g -1, lento);
// Real-ESRGAN/waifu2x mostram uma mensagem clara.
const path = require('path');
const fs = require('fs');
const fsp = fs.promises;
const os = require('os');
const http = require('http');
const https = require('https');
const crypto = require('crypto');
const { spawn } = require('child_process');
const { extractZip } = require('./unzip');

const GH = 'https://github.com';
const TOOLS = {
  rife: {
    label: 'RIFE ncnn-vulkan', license: 'MIT', home: `${GH}/nihui/rife-ncnn-vulkan`, version: '20221029', exe: 'rife-ncnn-vulkan', cpuFallback: true,
    assets: {
      win32: { url: `${GH}/nihui/rife-ncnn-vulkan/releases/download/20221029/rife-ncnn-vulkan-20221029-windows.zip`, size: 431540241, sha256: 'd8e4d772d26cd8006ef0ad0bc82eb191b53c68677d1ae2f42506d74cbbbea606' },
      linux: { url: `${GH}/nihui/rife-ncnn-vulkan/releases/download/20221029/rife-ncnn-vulkan-20221029-ubuntu.zip`, size: 431302796, sha256: '1e2c7ee7fa7daa326542d50622f0afedc80cf6f1858bda411d16385ffa5cdf68' },
    },
    // o zip traz 12 modelos (~430 MB); só o rife-v4.6 é extraído (~20 MB em disco)
    keep: (n) => /(^|\/)(rife-ncnn-vulkan(\.exe)?|vcomp140d?\.dll|LICENSE|README\.md)$/i.test(n) || /(^|\/)rife-v4\.6\/[^/]+$/.test(n),
  },
  realesrgan: {
    label: 'Real-ESRGAN ncnn-vulkan', license: 'BSD-3-Clause', home: `${GH}/xinntao/Real-ESRGAN`, version: '0.2.5.0', exe: 'realesrgan-ncnn-vulkan', cpuFallback: false,
    assets: {
      win32: { url: `${GH}/xinntao/Real-ESRGAN/releases/download/v0.2.5.0/realesrgan-ncnn-vulkan-20220424-windows.zip`, size: 45474481, sha256: 'abc02804e17982a3be33675e4d471e91ea374e65b70167abc09e31acb412802d' },
      linux: { url: `${GH}/xinntao/Real-ESRGAN/releases/download/v0.2.5.0/realesrgan-ncnn-vulkan-20220424-ubuntu.zip`, size: 46931474, sha256: 'e5aa6eb131234b87c0c51f82b89390f5e3e642b7b70f2b9bbe95b6a285a40c96' },
    },
    keep: (n) => /(^|\/)(realesrgan-ncnn-vulkan(\.exe)?|vcomp140d?\.dll|README_\w+\.md)$/i.test(n) || /(^|\/)models\/[^/]+$/.test(n),
  },
  waifu2x: {
    label: 'waifu2x ncnn-vulkan', license: 'MIT', home: `${GH}/nihui/waifu2x-ncnn-vulkan`, version: '20250915', exe: 'waifu2x-ncnn-vulkan', cpuFallback: false,
    assets: {
      win32: { url: `${GH}/nihui/waifu2x-ncnn-vulkan/releases/download/20250915/waifu2x-ncnn-vulkan-20250915-windows.zip`, size: 35497352, sha256: '7425be94b94e4c8f37a1e433ac0e0100c43790e2c37418f4b65d8235adfbdc87' },
      linux: { url: `${GH}/nihui/waifu2x-ncnn-vulkan/releases/download/20250915/waifu2x-ncnn-vulkan-20250915-linux.zip`, size: 36658685, sha256: '848e0fba55657d34da90b775b8139e9806dc754798b029f95e106ba8850a731f' },
    },
    keep: (n) => /(^|\/)(waifu2x-ncnn-vulkan(\.exe)?|vcomp140d?\.dll|LICENSE|README\.md)$/i.test(n) || /(^|\/)models-cunet\/[^/]+$/.test(n),
  },
};
const NO_VULKAN = /vkCreateInstance failed|invalid gpu device|vkEnumeratePhysicalDevices failed|failed to create gpu instance|no vulkan device|vulkan.*not found|vkCreateDevice failed/i;

function platformKey() { return process.platform === 'win32' ? 'win32' : process.platform === 'linux' ? 'linux' : null; }

module.exports = function setupAiTools({ app, ipcMain, getWin, writeLog }) {
  const root = () => path.join(app.getPath('userData'), 'ai-tools');
  const send = (ch, p) => { const w = getWin(); if (w && !w.isDestroyed()) w.webContents.send(ch, p); };
  const installs = new Map(); // tool -> AbortController
  const jobs = new Map();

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
    let installed = false, exe = null;
    try { const mark = JSON.parse(await fsp.readFile(path.join(installDir(tool), '.nyangif-ok'), 'utf8')); exe = mark.exe && fs.existsSync(mark.exe) ? mark.exe : null; installed = !!exe; } catch {}
    return { id: tool, label: t.label, license: t.license, home: t.home, version: t.version, installed, exe, downloadSize: a ? a.size : 0, url: a ? a.url : null, cpuFallback: t.cpuFallback, installing: installs.has(tool) };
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
    const out = { platform: platformKey(), supported: !!platformKey(), tools: {} };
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
      await fsp.writeFile(path.join(dir, '.nyangif-ok'), JSON.stringify({ exe, sha256: a.sha256, url: a.url, files: files.length, at: Date.now() }));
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
  ipcMain.handle('ai:cancel-install', (_e, tool) => { const c = installs.get(tool); if (c) c.abort(); return !!c; });
  ipcMain.handle('ai:uninstall', async (_e, tool) => { if (!TOOLS[tool]) return false; await fsp.rm(installDir(tool), { recursive: true, force: true }); return true; });

  // ------------------------------- trabalhos -------------------------------
  const pad = (i) => String(i).padStart(8, '0') + '.png';
  ipcMain.handle('ai:job-create', async (_e, { tool, count } = {}) => {
    if (!TOOLS[tool]) return { ok: false, error: 'TOOL' };
    const info = await toolInfo(tool); if (!info.installed) return { ok: false, error: 'NAO_INSTALADO' };
    const id = crypto.randomBytes(6).toString('hex');
    const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'nyangif-ai-'));
    await fsp.mkdir(path.join(dir, 'in')); await fsp.mkdir(path.join(dir, 'out'));
    jobs.set(id, { id, tool, dir, exe: info.exe, count: +count || 0, proc: null, cancelled: false });
    return { ok: true, jobId: id };
  });
  ipcMain.handle('ai:job-frame', async (_e, { jobId, i, png } = {}) => {
    const j = jobs.get(jobId); if (!j || !Number.isInteger(i) || i < 0 || i > 100000) return false;
    await fsp.writeFile(path.join(j.dir, 'in', pad(i)), Buffer.from(png)); return true;
  });

  function run(j, args, expected, env) {
    return new Promise((resolve) => {
      const t0 = Date.now(); let err = ''; let last = -1;
      const proc = spawn(j.exe, args, { cwd: path.dirname(j.exe), windowsHide: true, env: { ...process.env, ...env } });
      j.proc = proc;
      const outDir = path.join(j.dir, 'out');
      const timer = setInterval(async () => {
        let n = 0; try { n = (await fsp.readdir(outDir)).filter((f) => f.endsWith('.png')).length; } catch {}
        if (n !== last) { last = n; const el = Date.now() - t0; send('ai:job-progress', { jobId: j.id, done: n, total: expected, elapsed: el, eta: n > 0 ? Math.round(el / n * (expected - n)) : null }); }
      }, 400);
      proc.stdout.on('data', () => {});
      proc.stderr.on('data', (d) => { err += d; if (err.length > 20000) err = err.slice(-20000); });
      proc.on('error', (e) => { clearInterval(timer); resolve({ code: -1, err: e.message }); });
      proc.on('close', (code, sig) => { clearInterval(timer); j.proc = null; resolve({ code, sig, err, ms: Date.now() - t0 }); });
    });
  }

  ipcMain.handle('ai:job-run', async (_e, { jobId, params = {} } = {}) => {
    const j = jobs.get(jobId); if (!j) return { ok: false, error: 'JOB' };
    const inDir = path.join(j.dir, 'in'), outDir = path.join(j.dir, 'out');
    const n = (await fsp.readdir(inDir)).filter((f) => f.endsWith('.png')).length;
    if (!n) return { ok: false, error: 'SEM_QUADROS' };
    const exeDir = path.dirname(j.exe);
    const env = process.env.GIFLIB_AI_NO_GPU ? { VK_ICD_FILENAMES: path.join(os.tmpdir(), 'nyangif-sem-vulkan.json'), VK_DRIVER_FILES: path.join(os.tmpdir(), 'nyangif-sem-vulkan.json') } : {};
    let args, expected, wrap = false;
    if (j.tool === 'rife') {
      const k = [2, 4, 8].includes(+params.factor) ? +params.factor : 2;
      wrap = params.loop !== false && n > 1;
      if (wrap) await fsp.copyFile(path.join(inDir, pad(0)), path.join(inDir, pad(n))); // fecha o laço: último -> primeiro
      const nin = wrap ? n + 1 : n;
      expected = (nin - 1) * k + 1;
      args = ['-i', inDir, '-o', outDir, '-m', path.join(exeDir, 'rife-v4.6'), '-n', String(expected), '-f', '%08d.png'];
    } else if (j.tool === 'realesrgan') {
      const model = params.model === 'general' ? 'realesrgan-x4plus' : params.model === 'anime-x4plus' ? 'realesrgan-x4plus-anime' : 'realesr-animevideov3';
      const scale = model === 'realesr-animevideov3' ? ([2, 3, 4].includes(+params.scale) ? +params.scale : 2) : 4;
      args = ['-i', inDir, '-o', outDir, '-n', model, '-s', String(scale), '-m', path.join(exeDir, 'models'), '-f', 'png'];
      expected = n;
    } else {
      const noise = [-1, 0, 1, 2, 3].includes(+params.noise) ? +params.noise : 1;
      args = ['-i', inDir, '-o', outDir, '-n', String(noise), '-s', '2', '-m', path.join(exeDir, 'models-cunet'), '-f', 'png'];
      expected = n;
    }
    if (params.tta) args.push('-x');
    await fsp.rm(outDir, { recursive: true, force: true }); await fsp.mkdir(outDir);
    writeLog('info', `IA: ${j.tool} ${args.join(' ')}`);
    let r = await run(j, args, expected, env);
    let usedCpu = false;
    const outCount = async () => (await fsp.readdir(outDir)).filter((f) => f.endsWith('.png')).length;
    const noVk = NO_VULKAN.test(r.err || '') && (await outCount()) < expected;
    // alguns builds (RIFE) já caem sozinhos para a CPU quando não há Vulkan: concluem, mas avisam no stderr
    if (!noVk && r.code === 0 && NO_VULKAN.test(r.err || '')) { usedCpu = true; writeLog('warn', `IA: ${j.tool}: sem Vulkan, processado na CPU`); }
    if (!j.cancelled && (r.code !== 0 || noVk)) {
      if (NO_VULKAN.test(r.err || '')) {
        if (TOOLS[j.tool].cpuFallback) {
          writeLog('warn', `IA: ${j.tool}: Vulkan indisponível, tentando na CPU (-g -1)`);
          send('ai:job-progress', { jobId: j.id, done: 0, total: expected, cpu: true });
          await fsp.rm(outDir, { recursive: true, force: true }); await fsp.mkdir(outDir);
          r = await run(j, args.concat(['-g', '-1']), expected, env); usedCpu = true;
          if (r.code !== 0 && !j.cancelled) return { ok: false, error: 'FALHOU', detail: (r.err || '').trim().split('\n').slice(-3).join(' ') };
        } else {
          writeLog('warn', `IA: ${j.tool}: Vulkan indisponível — ${String(r.err).trim().split('\n').slice(-2).join(' ')}`);
          return { ok: false, error: 'NO_VULKAN' };
        }
      } else if (!j.cancelled) {
        writeLog('warn', `IA: ${j.tool} falhou (código ${r.code}): ${String(r.err || '').slice(-600)}`);
        return { ok: false, error: 'FALHOU', detail: (r.err || '').trim().split('\n').slice(-3).join(' ') };
      }
    }
    if (j.cancelled) return { ok: false, error: 'CANCELADO' };
    let outs = (await fsp.readdir(outDir)).filter((f) => f.endsWith('.png')).sort();
    if (wrap && outs.length === expected) outs = outs.slice(0, -1); // o último é o primeiro quadro repetido
    j.outs = outs;
    return { ok: true, count: outs.length, ms: r.ms, cpu: usedCpu };
  });
  ipcMain.handle('ai:job-read', async (_e, { jobId, i } = {}) => {
    const j = jobs.get(jobId); if (!j || !j.outs || !j.outs[i]) return null;
    const b = await fsp.readFile(path.join(j.dir, 'out', j.outs[i]));
    return new Uint8Array(b.buffer, b.byteOffset, b.byteLength);
  });
  function killTree(proc) {
    if (!proc) return;
    if (process.platform === 'win32') { try { spawn('taskkill', ['/pid', String(proc.pid), '/T', '/F'], { windowsHide: true }); } catch {} }
    else { try { proc.kill('SIGKILL'); } catch {} }
  }
  ipcMain.handle('ai:job-cancel', (_e, jobId) => { const j = jobs.get(jobId); if (!j) return false; j.cancelled = true; killTree(j.proc); return true; });
  ipcMain.handle('ai:job-cleanup', async (_e, jobId) => {
    const j = jobs.get(jobId); if (!j) return false;
    j.cancelled = true; killTree(j.proc); jobs.delete(jobId);
    await fsp.rm(j.dir, { recursive: true, force: true }).catch(() => {}); return true;
  });
  app.on('will-quit', () => { for (const j of jobs.values()) { killTree(j.proc); try { fs.rmSync(j.dir, { recursive: true, force: true }); } catch {} } });
  return { TOOLS };
};
