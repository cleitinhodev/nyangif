// NyanGIF — importação pela web (página única com grade de prévia, ou lote de links/sequência {n}).
// Tudo roda no processo principal: HTTP com User-Agent real, redirecionamentos validados, tempos limite e
// limites de tamanho. Nenhum script remoto é executado no app; o modo "renderizar página" abre o site numa
// janela oculta, isolada (sessão em memória, sandbox, sem permissões, sem downloads, sem pop-ups).
// Logins e captchas NÃO são contornados: a página é marcada como bloqueada e o usuário é orientado a usar o navegador.
const http = require('http');
const https = require('https');
const zlib = require('zlib');
const path = require('path');
const fs = require('fs');
const fsp = fs.promises;
const crypto = require('crypto');
const { extractCandidates, detectBlock } = require('./webextract');
const { sniffType, imageInfo } = require('./mediainfo');
const { safeName, uniquePath, sha256File, MEDIA_EXT } = require('./util');

const LIMITS = {
  htmlBytes: 8 * 1024 * 1024, maxImageBytes: 60 * 1024 * 1024, htmlTimeout: 30000, imgTimeout: 90000, idleTimeout: 20000,
  maxRedirects: 5, retries: 2, concurrency: 3, batchMax: 500, batchDelayMs: 120, batchGiveUp: 8, candidatesMax: 600,
  unsureMax: 120, renderTimeout: 30000, renderScrollMs: 6000,
};

function userAgent() {
  const v = (process.versions.chrome || '140.0.0.0').split('.')[0];
  return `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${v}.0.0.0 Safari/537.36`;
}
class HttpError extends Error { constructor(code, msg, status) { super(msg || code); this.code = code; this.status = status; } }
const retryable = (e) => !e || e.code === 'CANCELADO' ? false : ['ECONNRESET', 'ETIMEDOUT', 'TIMEOUT', 'EAI_AGAIN', 'ECONNREFUSED', 'EPIPE', 'ENETUNREACH', 'SOCKET'].includes(e.code) || (e.status >= 500 && e.status !== 501 && e.status !== 503);

// GET com redirecionamentos manuais (cada salto precisa ser http/https), descompressão e limite de bytes.
function httpGet(url, { maxBytes, timeout, accept, signal, referer, range, onData } = {}) {
  return new Promise((resolve, reject) => {
    let hops = 0, finished = false, req = null;
    const deadline = setTimeout(() => fail(new HttpError('TIMEOUT', 'tempo esgotado')), timeout || LIMITS.htmlTimeout);
    const fail = (e) => { if (finished) return; finished = true; clearTimeout(deadline); try { req && req.destroy(); } catch {} reject(e); };
    const done = (v) => { if (finished) return; finished = true; clearTimeout(deadline); resolve(v); };
    if (signal) { if (signal.aborted) return fail(new HttpError('CANCELADO', 'cancelado')); signal.addEventListener('abort', () => fail(new HttpError('CANCELADO', 'cancelado')), { once: true }); }
    const go = (u) => {
      let parsed; try { parsed = new URL(u); } catch { return fail(new HttpError('URL', 'endereço inválido')); }
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return fail(new HttpError('PROTOCOLO', 'protocolo não permitido: ' + parsed.protocol));
      const headers = {
        'User-Agent': userAgent(), Accept: accept || '*/*', 'Accept-Language': 'pt-BR,pt;q=0.9,en;q=0.8',
        'Accept-Encoding': 'gzip, deflate, br',
      };
      if (referer) headers.Referer = referer;
      if (range) headers.Range = range;
      const mod = parsed.protocol === 'https:' ? https : http;
      req = mod.request(parsed, { method: 'GET', headers }, (res) => {
        const st = res.statusCode || 0;
        if (st >= 300 && st < 400 && res.headers.location) {
          res.resume();
          if (++hops > LIMITS.maxRedirects) return fail(new HttpError('REDIRECTS', 'redirecionamentos demais'));
          let next; try { next = new URL(res.headers.location, u).href; } catch { return fail(new HttpError('URL', 'redirecionamento inválido')); }
          return go(next);
        }
        const len = +res.headers['content-length'] || 0;
        if (maxBytes && len > maxBytes) { res.resume(); return fail(new HttpError('TOO_BIG', 'arquivo grande demais', st)); }
        let stream = res;
        const enc = String(res.headers['content-encoding'] || '').toLowerCase();
        if (enc === 'gzip' || enc === 'x-gzip') stream = res.pipe(zlib.createGunzip());
        else if (enc === 'deflate') stream = res.pipe(zlib.createInflate());
        else if (enc === 'br') stream = res.pipe(zlib.createBrotliDecompress());
        const chunks = []; let size = 0;
        let idle = setTimeout(() => fail(new HttpError('TIMEOUT', 'sem resposta')), LIMITS.idleTimeout);
        stream.on('data', (c) => {
          clearTimeout(idle); idle = setTimeout(() => fail(new HttpError('TIMEOUT', 'sem resposta')), LIMITS.idleTimeout);
          size += c.length;
          if (maxBytes && size > maxBytes) { clearTimeout(idle); return fail(new HttpError('TOO_BIG', 'arquivo grande demais', st)); }
          chunks.push(c); if (onData) onData(size, len);
        });
        stream.on('error', (e) => { clearTimeout(idle); fail(new HttpError(e.code || 'SOCKET', e.message)); });
        stream.on('end', () => { clearTimeout(idle); done({ status: st, headers: res.headers, finalUrl: u, body: Buffer.concat(chunks) }); });
      });
      req.on('error', (e) => fail(new HttpError(e.code || 'SOCKET', e.message)));
      req.setTimeout(LIMITS.idleTimeout, () => fail(new HttpError('TIMEOUT', 'sem resposta')));
      req.end();
    };
    go(url);
  });
}
async function withRetries(fn, { signal, retries = LIMITS.retries } = {}) {
  let last;
  for (let k = 0; k <= retries; k++) {
    if (signal && signal.aborted) throw new HttpError('CANCELADO', 'cancelado');
    try { return await fn(); } catch (e) { last = e; if (!retryable(e) || k === retries) throw e; await new Promise((r) => setTimeout(r, 600 * (k + 1))); }
  }
  throw last;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function pool(items, n, fn, signal) {
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => {
    while (i < items.length) { if (signal && signal.aborted) return; const k = i++; await fn(items[k], k); }
  }));
}
function fileNameFor(url, type, fallback) {
  let base = '';
  try { base = decodeURIComponent(path.posix.basename(new URL(url).pathname)); } catch {}
  base = base.replace(/\.[a-z0-9]{1,5}$/i, '');
  return safeName((base || fallback || 'imagem') + '.' + type, 'imagem.' + type);
}

module.exports = function setupWebImport({ app, ipcMain, BrowserWindow, session, shell, getWin, getLibraryRoot, isAllowedDest, addAllowedDest, writeLog }) {
  const cacheRoot = () => path.join(app.getPath('userData'), 'web-cache');
  const stateFile = () => path.join(app.getPath('userData'), 'web-batch.json');
  const send = (ch, payload) => { const w = getWin(); if (w && !w.isDestroyed()) w.webContents.send(ch, payload); };
  const jobs = new Map(); // jobId -> { ctrl, dir, items: Map(id -> item) }
  let batch = null;

  // limpa o cache de prévias de sessões anteriores
  try { fs.rmSync(cacheRoot(), { recursive: true, force: true }); } catch {}
  app.on('will-quit', () => { try { fs.rmSync(cacheRoot(), { recursive: true, force: true }); } catch {} });

  async function fetchPage(url, { render, signal }) {
    if (render) return renderPage(url, signal);
    const r = await withRetries(() => httpGet(url, { maxBytes: LIMITS.htmlBytes, timeout: LIMITS.htmlTimeout, accept: 'text/html,application/xhtml+xml,image/gif,image/webp,*/*;q=0.8', signal }), { signal });
    return { status: r.status, finalUrl: r.finalUrl, headers: r.headers, body: r.body };
  }

  // ---- modo "renderizar página": janela oculta e isolada; só lê o HTML final e as URLs de imagens carregadas ----
  async function renderPage(url, signal) {
    const part = 'nyangif-render-' + crypto.randomBytes(6).toString('hex'); // sem "persist:" = só em memória
    const ses = session.fromPartition(part, { cache: false });
    const seen = new Set();
    ses.setPermissionRequestHandler((_wc, _p, cb) => cb(false));
    ses.setPermissionCheckHandler(() => false);
    ses.on('will-download', (e, item) => { try { item.cancel(); } catch {} e.preventDefault(); });
    ses.webRequest.onBeforeRequest((d, cb) => cb({ cancel: !/^(https?|data|blob):/i.test(d.url) }));
    ses.webRequest.onHeadersReceived((d, cb) => {
      const ct = String((d.responseHeaders && (d.responseHeaders['content-type'] || d.responseHeaders['Content-Type']) || [''])[0] || '').toLowerCase();
      if (/image\/(gif|webp)/.test(ct)) seen.add(d.url);
      cb({});
    });
    const w = new BrowserWindow({
      show: false, width: 1280, height: 900, paintWhenInitiallyHidden: true,
      webPreferences: { partition: part, sandbox: true, contextIsolation: true, nodeIntegration: false, webSecurity: true, javascript: true, images: true, backgroundThrottling: false, spellcheck: false, autoplayPolicy: 'user-gesture-required' },
    });
    w.webContents.setAudioMuted(true);
    w.webContents.setUserAgent(userAgent());
    w.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    let loaded = false;
    w.webContents.on('will-navigate', (e) => { if (loaded) e.preventDefault(); });
    w.webContents.on('will-redirect', (e, u) => { if (!/^https?:/i.test(u)) e.preventDefault(); });
    let status = 200;
    w.webContents.on('did-navigate', (_e, _u, code) => { if (code) status = code; });
    const abort = () => { try { w.destroy(); } catch {} };
    if (signal) signal.addEventListener('abort', abort, { once: true });
    try {
      await Promise.race([
        w.loadURL(url),
        sleep(LIMITS.renderTimeout).then(() => { throw new HttpError('TIMEOUT', 'tempo esgotado ao renderizar'); }),
      ]).catch((e) => { if (e.code === 'TIMEOUT' || w.isDestroyed()) throw e; /* ERR_ABORTED etc.: usa o que carregou */ });
      loaded = true;
      if (signal && signal.aborted) throw new HttpError('CANCELADO', 'cancelado');
      // nosso script (não o do site): rola a página para disparar imagens preguiçosas e coleta as URLs
      const data = await Promise.race([
        w.webContents.executeJavaScript(`(async () => {
          const wait = (ms) => new Promise((r) => setTimeout(r, ms));
          const t0 = Date.now(); let last = -1;
          while (Date.now() - t0 < ${LIMITS.renderScrollMs}) {
            window.scrollBy(0, Math.max(400, innerHeight * 0.9)); await wait(250);
            const h = document.documentElement.scrollHeight;
            if (innerHeight + scrollY >= h - 2) { if (h === last) break; last = h; await wait(400); }
          }
          await wait(300);
          const imgs = [...document.images].map((i) => i.currentSrc || i.src).filter(Boolean);
          const res = performance.getEntriesByType('resource').map((e) => e.name);
          return { html: document.documentElement.outerHTML, imgs, res, title: document.title, url: location.href };
        })()`, true),
        sleep(LIMITS.renderScrollMs + 8000).then(() => { throw new HttpError('TIMEOUT', 'tempo esgotado ao rolar a página'); }),
      ]);
      const extra = [...new Set([...(data.imgs || []), ...(data.res || []), ...seen])];
      const html = String(data.html || '') + '\n<!-- nyangif-render -->\n' + extra.map((u) => `<img src="${String(u).replace(/"/g, '&quot;')}">`).join('\n');
      return { status, finalUrl: data.url || url, headers: { 'content-type': 'text/html' }, body: Buffer.from(html), rendered: true };
    } finally {
      if (signal) signal.removeEventListener('abort', abort);
      try { w.destroy(); } catch {}
      ses.clearStorageData().catch(() => {});
    }
  }

  function classifyResponse(r) {
    const type = sniffType(r.body.subarray(0, 600));
    const ct = String(r.headers['content-type'] || '').toLowerCase();
    if (type === 'gif' || type === 'webp') return { kind: 'image', type };
    if (type === 'html' || ct.includes('html') || ct.includes('xml')) return { kind: 'html' };
    return { kind: 'other', type: type || ct };
  }

  // Mapeia uma página (ou reconhece link direto para GIF/WebP).
  async function mapPage(url, { render, signal }) {
    const r = await fetchPage(url, { render, signal });
    const c = classifyResponse(r);
    if (c.kind === 'image') return { direct: true, status: r.status, finalUrl: r.finalUrl, body: r.body, type: c.type };
    const html = r.body.toString('utf8');
    const blocked = detectBlock(r.status, html);
    if (blocked) throw new HttpError('BLOQUEADO', blocked, r.status);
    if (r.status >= 400) throw new HttpError('HTTP', 'HTTP ' + r.status, r.status);
    if (c.kind !== 'html') throw new HttpError('NAO_SUPORTADO', 'o link não é uma página nem um GIF/WebP (' + (c.type || '?') + ')');
    const ex = extractCandidates(html, r.finalUrl);
    let cands = ex.candidates;
    const unsure = cands.filter((x) => x.certainty === 'unsure');
    if (unsure.length > LIMITS.unsureMax) { const drop = new Set(unsure.slice(LIMITS.unsureMax)); cands = cands.filter((x) => !drop.has(x)); }
    cands = cands.slice(0, LIMITS.candidatesMax);
    return { direct: false, status: r.status, finalUrl: r.finalUrl, title: ex.title, candidates: cands, rendered: !!r.rendered };
  }

  async function downloadImage(url, { referer, signal, dest }) {
    // quem não tem certeza do tipo: primeiro baixa só o começo (Range) para conferir a assinatura
    const r = await withRetries(() => httpGet(url, { maxBytes: LIMITS.maxImageBytes, timeout: LIMITS.imgTimeout, accept: 'image/gif,image/webp,image/*;q=0.8,*/*;q=0.5', referer, signal }), { signal });
    if (r.status >= 400) throw new HttpError('HTTP', 'HTTP ' + r.status, r.status);
    const type = sniffType(r.body.subarray(0, 64));
    if (type !== 'gif' && type !== 'webp') throw new HttpError('NAO_ANIMAVEL', 'não é GIF/WebP (' + (type || String(r.headers['content-type'] || '?')) + ')');
    const info = imageInfo(r.body);
    const hash = crypto.createHash('sha256').update(r.body).digest('hex');
    if (dest) { await fsp.writeFile(dest + '.part', r.body); await fsp.rename(dest + '.part', dest); }
    return { body: r.body, type, info, hash, finalUrl: r.finalUrl, size: r.body.length };
  }

  // ------------------------------- página única -------------------------------
  ipcMain.handle('web:scan', async (_e, { url, render } = {}) => {
    const jobId = crypto.randomBytes(6).toString('hex');
    const ctrl = new AbortController();
    const dir = path.join(cacheRoot(), jobId);
    // só uma varredura por vez: cancela as anteriores e libera o cache delas
    for (const [id, j] of jobs) { j.ctrl.abort(); jobs.delete(id); fsp.rm(j.dir, { recursive: true, force: true }).catch(() => {}); }
    const job = { ctrl, dir, items: new Map(), page: null };
    jobs.set(jobId, job);
    await fsp.mkdir(dir, { recursive: true });
    let page;
    try { page = await mapPage(String(url || '').trim(), { render: !!render, signal: ctrl.signal }); }
    catch (e) {
      jobs.delete(jobId);
      writeLog('warn', `web: falha ao mapear "${url}": ${e.code || ''} ${e.message}`);
      return { ok: false, error: e.code || 'ERRO', detail: e.message, status: e.status };
    }
    let list;
    if (page.direct) {
      const id = 'd0'; const file = path.join(dir, id);
      await fsp.writeFile(file, page.body);
      const info = imageInfo(page.body);
      const it = { id, url: page.finalUrl, source: 'direct', file, status: 'ok', type: page.type, size: page.body.length, ...info, hash: crypto.createHash('sha256').update(page.body).digest('hex') };
      job.items.set(id, it);
      list = [it];
    } else {
      list = page.candidates.map((c, k) => ({ id: 'c' + k, url: c.url, source: c.source, sources: c.sources, certainty: c.certainty, status: 'queued' }));
      for (const it of list) job.items.set(it.id, it);
    }
    job.page = { url, finalUrl: page.finalUrl, title: page.title || '', rendered: page.rendered };
    const pub = (it) => ({ id: it.id, url: it.url, source: it.source, sources: it.sources, certainty: it.certainty, status: it.status, type: it.type, w: it.w, h: it.h, frames: it.frames, animated: it.animated, size: it.size, dupOf: it.dupOf, error: it.error });
    if (!page.direct) {
      // baixa as prévias em segundo plano (concorrência limitada); a interface recebe item a item
      (async () => {
        const hashes = new Map();
        await pool(list, LIMITS.concurrency, async (it) => {
          it.status = 'loading'; send('web:item', { jobId, item: pub(it) });
          try {
            const file = path.join(dir, it.id);
            const d = await downloadImage(it.url, { referer: page.finalUrl, signal: ctrl.signal, dest: file });
            Object.assign(it, { file, status: 'ok', type: d.type, size: d.size, hash: d.hash, w: d.info.w, h: d.info.h, frames: d.info.frames, animated: d.info.animated });
            if (hashes.has(d.hash)) it.dupOf = hashes.get(d.hash); else hashes.set(d.hash, it.id);
          } catch (e) {
            it.status = e.code === 'NAO_ANIMAVEL' ? 'skip' : 'error'; it.error = e.code === 'HTTP' ? e.message : (e.code || e.message);
          }
          if (jobs.get(jobId) === job) send('web:item', { jobId, item: pub(it) });
          await sleep(LIMITS.batchDelayMs / 2);
        }, ctrl.signal);
        if (jobs.get(jobId) === job) send('web:scan-done', { jobId, cancelled: ctrl.signal.aborted });
      })().catch((e) => writeLog('error', 'web: prévia: ' + e.message, e.stack));
    } else setImmediate(() => send('web:scan-done', { jobId }));
    return { ok: true, jobId, page: job.page, items: list.map(pub) };
  });
  ipcMain.handle('web:cancel', (_e, jobId) => { const j = jobs.get(jobId); if (j) j.ctrl.abort(); return true; });
  ipcMain.handle('web:preview-path', (_e, jobId, id) => { const j = jobs.get(jobId); const it = j && j.items.get(id); return it && it.file && it.status === 'ok' ? it.file : null; });

  // Hashes dos arquivos já existentes na pasta de destino, calculados sob demanda (só para tamanhos que coincidem).
  function destIndex(dir) {
    const bySize = new Map(); const hashCache = new Map(); let ready = null;
    const load = async () => {
      let entries = []; try { entries = await fsp.readdir(dir, { withFileTypes: true }); } catch {}
      for (const e of entries) {
        if (!e.isFile() || !MEDIA_EXT.test(e.name)) continue;
        try { const st = await fsp.stat(path.join(dir, e.name)); const l = bySize.get(st.size) || []; l.push(path.join(dir, e.name)); bySize.set(st.size, l); } catch {}
      }
    };
    return {
      async has(size, hash) {
        if (!ready) ready = load(); await ready;
        for (const p of bySize.get(size) || []) {
          let h = hashCache.get(p); if (!h) { try { h = await sha256File(p); } catch { continue; } hashCache.set(p, h); }
          if (h === hash) return p;
        }
        return null;
      },
      add(p, size, hash) { const l = bySize.get(size) || []; l.push(p); bySize.set(size, l); hashCache.set(p, hash); },
    };
  }
  function resolveDest(dest) {
    const d = path.resolve(String(dest || getLibraryRoot() || ''));
    if (!dest && !getLibraryRoot()) return null;
    if (!isAllowedDest(d)) return null;
    return d;
  }

  ipcMain.handle('web:save', async (_e, { jobId, ids, dest, subfolder } = {}) => {
    const j = jobs.get(jobId); if (!j) return { ok: false, error: 'JOB' };
    let dir = resolveDest(dest); if (!dir) return { ok: false, error: 'DESTINO' };
    if (subfolder && j.page) { dir = path.join(dir, safeName(j.page.title || new URL(j.page.finalUrl).hostname, 'pagina')); }
    await fsp.mkdir(dir, { recursive: true });
    const idx = destIndex(dir); const saved = [], dups = [], failed = [];
    const want = ids === '*' ? [...j.items.values()] : (ids || []).map((id) => j.items.get(id)).filter(Boolean);
    for (const it of want) {
      if (it.status !== 'ok' || !it.file) { failed.push({ id: it.id, url: it.url, error: it.error || it.status }); continue; }
      const existing = await idx.has(it.size, it.hash);
      if (existing) { dups.push({ id: it.id, url: it.url, path: existing }); continue; }
      try {
        const target = await uniquePath(dir, fileNameFor(it.url, it.type, 'imagem'));
        await fsp.copyFile(it.file, target + '.part'); await fsp.rename(target + '.part', target);
        idx.add(target, it.size, it.hash); saved.push({ id: it.id, path: target });
      } catch (e) { failed.push({ id: it.id, url: it.url, error: e.code || e.message }); }
    }
    return { ok: true, dir, saved, dups, failed };
  });

  // ------------------------------- lote -------------------------------
  const readState = () => { try { return JSON.parse(fs.readFileSync(stateFile(), 'utf8')); } catch { return null; } };
  const writeState = (st) => { try { if (st) fs.writeFileSync(stateFile(), JSON.stringify(st)); else fs.rmSync(stateFile(), { force: true }); } catch {} };

  async function runBatch(state) {
    const ctrl = new AbortController();
    batch = { ctrl, state };
    const { options } = state; let consecutiveFails = 0;
    const baseDir = state.dest;
    const emit = (type, extra) => send('web:batch', { batchId: state.id, type, ...extra });
    emit('start', { total: state.entries.length });
    for (let k = 0; k < state.entries.length; k++) {
      const ent = state.entries[k];
      if (ctrl.signal.aborted) break;
      if (ent.status === 'done' || ent.status === 'failed') continue;
      ent.status = 'running'; ent.error = null; ent.found = 0; ent.saved = 0; ent.dups = 0;
      emit('link', { index: k, entry: ent });
      try {
        const page = await mapPage(ent.url, { render: !!options.render, signal: ctrl.signal });
        let dir = baseDir;
        if (options.subfolder && !page.direct) dir = path.join(baseDir, safeName(page.title || new URL(page.finalUrl).hostname, 'pagina'));
        await fsp.mkdir(dir, { recursive: true });
        const idx = destIndex(dir);
        const prefix = options.naming === 'numbered' ? String(k + 1).padStart(String(state.entries.length).length, '0') + '_' : '';
        const store = async (body, type, url) => {
          const hash = crypto.createHash('sha256').update(body).digest('hex');
          if (await idx.has(body.length, hash)) { ent.dups++; return; }
          const target = await uniquePath(dir, safeName(prefix + fileNameFor(url, type, 'imagem')));
          await fsp.writeFile(target + '.part', body); await fsp.rename(target + '.part', target);
          idx.add(target, body.length, hash); ent.saved++;
        };
        if (page.direct) { ent.found = 1; await store(page.body, page.type, page.finalUrl); }
        else {
          ent.found = page.candidates.length;
          const fails = [];
          await pool(page.candidates, LIMITS.concurrency, async (c) => {
            try { const d = await downloadImage(c.url, { referer: page.finalUrl, signal: ctrl.signal }); await store(d.body, d.type, c.url); }
            catch (e) { if (e.code !== 'NAO_ANIMAVEL' && e.code !== 'CANCELADO') fails.push(e.code || e.message); else if (e.code === 'NAO_ANIMAVEL') ent.found--; }
            emit('link', { index: k, entry: ent });
            await sleep(LIMITS.batchDelayMs);
          }, ctrl.signal);
          if (ctrl.signal.aborted) throw new HttpError('CANCELADO', 'cancelado');
          if (!ent.found) throw new HttpError('NENHUM', 'nenhum GIF/WebP encontrado');
          if (fails.length && !ent.saved && !ent.dups) throw new HttpError('FALHOU', fails[0]);
          if (fails.length) ent.partial = fails.length;
        }
        ent.status = 'done'; ent.dir = dir; consecutiveFails = 0;
      } catch (e) {
        ent.status = e.code === 'CANCELADO' ? 'cancelled' : 'failed';
        ent.error = e.code === 'HTTP' ? e.message : e.code === 'BLOQUEADO' ? 'BLOQUEADO:' + e.message : (e.code || e.message);
        if (ent.status === 'failed') consecutiveFails++;
      }
      writeState(state);
      emit('link', { index: k, entry: ent });
      if (consecutiveFails >= LIMITS.batchGiveUp && options.mode === 'sequence') { state.gaveUp = true; break; }
      await sleep(LIMITS.batchDelayMs);
    }
    const failures = state.entries.map((e, i) => ({ n: i + 1, url: e.url, error: e.error, status: e.status })).filter((e) => e.status === 'failed');
    const totals = state.entries.reduce((a, e) => ({ saved: a.saved + (e.saved || 0), dups: a.dups + (e.dups || 0) }), { saved: 0, dups: 0 });
    const pending = state.entries.some((e) => e.status !== 'done' && e.status !== 'failed');
    state.finished = !pending; writeState(state.finished && !failures.length ? null : state);
    batch = null;
    emit('done', { cancelled: ctrl.signal.aborted, gaveUp: !!state.gaveUp, failures, totals, dest: baseDir });
  }

  ipcMain.handle('web:batch-start', async (_e, { urls, dest, options } = {}) => {
    if (batch) return { ok: false, error: 'EM_ANDAMENTO' };
    const list = (urls || []).map(String).filter((u) => /^https?:\/\//i.test(u)).slice(0, LIMITS.batchMax);
    if (!list.length) return { ok: false, error: 'SEM_LINKS' };
    const dir = resolveDest(dest); if (!dir) return { ok: false, error: 'DESTINO' };
    const state = { id: crypto.randomBytes(5).toString('hex'), createdAt: Date.now(), dest: dir, options: options || {}, entries: list.map((url) => ({ url, status: 'queued' })) };
    writeState(state);
    runBatch(state).catch((e) => { writeLog('error', 'web: lote: ' + e.message, e.stack); batch = null; });
    return { ok: true, batchId: state.id, total: list.length, dest: dir };
  });
  ipcMain.handle('web:batch-cancel', () => { if (batch) batch.ctrl.abort(); return true; });
  ipcMain.handle('web:batch-state', () => {
    const st = readState(); if (!st) return null;
    return { id: st.id, dest: st.dest, options: st.options, running: !!batch, total: st.entries.length, done: st.entries.filter((e) => e.status === 'done').length, failed: st.entries.filter((e) => e.status === 'failed').length, entries: st.entries };
  });
  ipcMain.handle('web:batch-resume', (_e, { retryFailed } = {}) => {
    if (batch) return { ok: false, error: 'EM_ANDAMENTO' };
    const st = readState(); if (!st) return { ok: false, error: 'NADA' };
    try { fs.mkdirSync(st.dest, { recursive: true }); } catch { return { ok: false, error: 'DESTINO' }; }
    addAllowedDest(st.dest);
    for (const e of st.entries) if (e.status !== 'done' && (retryFailed || e.status !== 'failed')) e.status = 'queued';
    st.gaveUp = false;
    runBatch(st).catch((e) => { writeLog('error', 'web: lote: ' + e.message, e.stack); batch = null; });
    return { ok: true, batchId: st.id, total: st.entries.length, dest: st.dest };
  });
  ipcMain.handle('web:batch-clear', () => { if (!batch) writeState(null); return true; });
  ipcMain.handle('web:open-folder', (_e, dir) => { const d = path.resolve(String(dir || '')); if (!isAllowedDest(d) && !isAllowedDest(path.dirname(d))) return false; return shell.openPath(d).then((r) => !r); });

  return { previewFile: (jobId, id) => { const j = jobs.get(jobId); const it = j && j.items.get(id); return it && it.status === 'ok' ? { file: it.file, type: it.type } : null; }, LIMITS, httpGet, mapPage };
};
