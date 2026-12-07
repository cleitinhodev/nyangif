// NyanGIF — interface das ferramentas de IA: instala sob demanda (download verificado), envia os quadros,
// roda o processo filho e remonta a animação (GIF/WebP) no worker, com prévia antes/depois.
import { $, toast, fmtSize, escapeHtml } from './util.js';
import { t } from './i18n.js';
import { encodeAnimation } from './media.js';
import { openSheet, closeSheet, setProgress, fmtEta, baseName } from './ui.js';
import { log } from './log.js';

const MIN_DELAY = 20;

export function aiErrorText(code, detail) {
  const map = { NO_VULKAN: 'aiErrNoVulkan', VERIFICACAO: 'aiErrVerify', PLATAFORMA: 'aiErrPlatform', HTTP: 'aiErrDownload', TIMEOUT: 'aiErrDownload', TAMANHO: 'aiErrVerify', PACOTE: 'aiErrPackage', CANCELADO: 'cancelled', NAO_INSTALADO: 'aiErrNotInstalled', EM_ANDAMENTO: 'aiErrBusy' };
  return map[code] ? t(map[code]) + (code === 'HTTP' && detail ? ' (' + detail + ')' : '') : t('aiErrFailed') + (detail ? ': ' + detail : '');
}

// mapeia os quadros de saída para os de entrada e calcula as durações
export function outputTiming(tool, durs, outCount, factor) {
  if (tool !== 'rife') return durs.slice(0, outCount);
  const n = durs.length; const out = [];
  for (let j = 0; j < outCount; j++) { const src = Math.min(n - 1, Math.floor(j / factor)); out.push(Math.max(MIN_DELAY, durs[src] / factor)); }
  return out;
}

export class AiUI {
  constructor(api, { onSaved }) {
    this.api = api; this.onSaved = onSaved; this.status = null; this.busy = false; this.result = null;
    document.querySelectorAll('input[name="aiTool"]').forEach((r) => r.addEventListener('change', () => this.renderInstall()));
    $('#aiModel').addEventListener('change', () => this.syncModel());
    $('#aiGo').addEventListener('click', () => this.go());
    $('#aiCancel').addEventListener('click', () => this.cancel());
    $('#aiDiscard').addEventListener('click', () => this.discard());
    $('#aiSave').addEventListener('click', () => this.save());
    $('#aiInstall').addEventListener('click', (e) => {
      const a = e.target.closest('a.ext'); if (a) { e.preventDefault(); this.api.openExternal(a.getAttribute('href')); return; }
      const b = e.target.closest('button'); if (!b) return;
      if (b.dataset.act === 'install') this.install(this.tool());
      if (b.dataset.act === 'cancel-install') this.api.ai.cancelInstall(this.tool());
      if (b.dataset.act === 'uninstall') this.uninstall(this.tool());
    });
    api.ai.onInstallProgress((m) => this.onInstallProgress(m));
    api.ai.onJobProgress((m) => this.onJobProgress(m));
  }
  tool() { return (document.querySelector('input[name="aiTool"]:checked') || {}).value || 'rife'; }
  syncModel() { const gen = $('#aiModel').value === 'general'; $('#aiScale').disabled = gen; if (gen) $('#aiScale').value = '4'; }
  async open(viewer) {
    this.viewer = viewer; this.item = viewer.item;
    $('#aiFile').textContent = this.item ? this.item.name + ` · ${viewer.w}×${viewer.h} · ${viewer.n} ${t('framesShort')}` : '';
    $('#aiFormat').value = /\.webp$/i.test(this.item.name) ? 'webp' : 'gif';
    this.discard(); this.syncModel();
    $('#aiStatus').textContent = ''; setProgress($('#aiProgress'), null);
    openSheet('aiDlg', () => {
      if (this.busy) { if (!confirm(t('aiCancelConfirm'))) return false; this.cancel(); }
      this.discard(); return true;
    });
    await this.refresh();
  }
  async refresh() { try { this.status = await this.api.ai.status(); } catch { this.status = null; } this.renderInstall(); }
  renderInstall(progress) {
    const box = $('#aiInstall'); const st = this.status;
    if (!st || !st.supported) { box.innerHTML = escapeHtml(t('aiErrPlatform')); box.classList.add('warn'); $('#aiGo').disabled = true; return; }
    box.classList.remove('warn');
    const info = st.tools[this.tool()];
    const link = `<a href="${escapeHtml(info.home)}" class="ext">${escapeHtml(info.label)}</a>`;
    if (progress) {
      const pct = progress.total ? Math.floor(progress.done / progress.total * 100) : 0;
      const phase = progress.phase === 'download' ? t('aiDownloading').replace('{d}', fmtSize(progress.done)).replace('{t}', fmtSize(progress.total || info.downloadSize)).replace('{p}', pct) : progress.phase === 'verify' ? t('aiVerifying') : progress.phase === 'extract' ? t('aiExtracting') : t('aiInstalled');
      box.innerHTML = `${link} — ${escapeHtml(phase)} <button type="button" class="ghost" data-act="cancel-install">${escapeHtml(t('cancel'))}</button>`;
    } else if (info.installed) {
      box.innerHTML = `${link} ${escapeHtml(info.version)} (${escapeHtml(info.license)}) — ${escapeHtml(t('aiReady'))}${info.cpuFallback ? ' · ' + escapeHtml(t('aiCpuOk')) : ''} <button type="button" class="ghost" data-act="uninstall">${escapeHtml(t('aiRemove'))}</button>`;
    } else {
      box.innerHTML = `${link} ${escapeHtml(info.version)} (${escapeHtml(info.license)}) — ${escapeHtml(t('aiNeedsDownload').replace('{size}', fmtSize(info.downloadSize)))} <button type="button" data-act="install">${escapeHtml(t('aiDownloadNow'))}</button>`;
    }
    $('#aiGo').disabled = this.busy || !!progress;
  }
  onInstallProgress(m) { if (m.tool === this.tool() && m.phase !== 'done') this.renderInstall(m); }
  async install(tool) {
    this.renderInstall({ phase: 'download', done: 0, total: 0 });
    const r = await this.api.ai.install(tool);
    await this.refresh();
    if (!r.ok) { toast(aiErrorText(r.error, r.detail), r.error !== 'CANCELADO', 7000); return false; }
    toast(t('aiInstalled'));
    return true;
  }
  async uninstall(tool) { if (!confirm(t('aiRemoveConfirm'))) return; await this.api.ai.uninstall(tool); await this.refresh(); }
  params() {
    const tool = this.tool();
    if (tool === 'rife') return { factor: +$('#aiFactor').value, loop: true };
    if (tool === 'realesrgan') return { model: $('#aiModel').value, scale: $('#aiModel').value === 'general' ? 4 : +$('#aiScale').value };
    return { noise: +$('#aiNoise').value };
  }
  setStep(label, frac, eta) {
    $('#aiStatus').textContent = label + (eta != null ? ' · ' + t('etaShort') + ' ' + fmtEta(eta) : '');
    setProgress($('#aiProgress'), frac);
  }
  onJobProgress(m) {
    if (!this.jobId || m.jobId !== this.jobId) return;
    if (m.cpu && !m.done) { this.cpu = true; toast(t('aiCpuFallback'), false, 6000); }
    const frac = m.total ? m.done / m.total : 0;
    this.setStep(t('aiRunning').replace('{d}', m.done).replace('{t}', m.total) + (this.cpu ? ' (CPU)' : ''), 0.1 + 0.75 * frac, m.eta);
  }
  cancel() {
    this.cancelled = true;
    if (this.jobId) this.api.ai.jobCancel(this.jobId);
  }
  async go() {
    if (this.busy || !this.viewer || !this.item) return;
    const tool = this.tool(), params = this.params(), v = this.viewer, n = v.n;
    let info = this.status && this.status.tools[tool];
    if (!info || !info.installed) { if (!(await this.install(tool))) return; info = this.status.tools[tool]; }
    this.discard();
    this.busy = true; this.cancelled = false; this.cpu = false;
    $('#aiGo').disabled = true; $('#aiCancel').classList.remove('hidden');
    const t0 = performance.now();
    let jobId = null;
    try {
      const c = await this.api.ai.jobCreate({ tool, count: n });
      if (!c.ok) throw Object.assign(new Error(c.error), { code: c.error });
      jobId = this.jobId = c.jobId;
      const durs = [];
      for (let i = 0; i < n; i++) {
        if (this.cancelled) throw Object.assign(new Error('CANCELADO'), { code: 'CANCELADO' });
        const f = await v.getFrame(i); durs.push(f.dur);
        await this.api.ai.jobFrame(jobId, i, await v.frameToPng(i));
        this.setStep(t('aiPreparing').replace('{d}', i + 1).replace('{t}', n), 0.1 * (i + 1) / n);
      }
      this.setStep(t('aiStarting'), 0.1);
      const r = await this.api.ai.jobRun(jobId, params);
      if (this.cancelled) throw Object.assign(new Error('CANCELADO'), { code: 'CANCELADO' });
      if (!r.ok) throw Object.assign(new Error(r.detail || r.error), { code: r.error, detail: r.detail });
      if (r.cpu && !this.cpu) { this.cpu = true; toast(t('aiCpuFallback'), false, 6000); }
      const timing = outputTiming(tool, durs, r.count, params.factor || 1);
      const format = $('#aiFormat').value;
      // dimensões de saída: lê o primeiro quadro
      const first = await createImageBitmap(new Blob([await this.api.ai.jobRead(jobId, 0)], { type: 'image/png' }));
      const outW = first.width, outH = first.height; first.close();
      const { bytes, info: enc } = await encodeAnimation({
        api: this.api, format, outW, outH, count: r.count, colors: 256, quality: 90, lossless: false,
        getFrame: async (k) => ({ bitmap: await createImageBitmap(new Blob([await this.api.ai.jobRead(jobId, k)], { type: 'image/png' })), dur: timing[k] }),
        onProgress: (d, total) => this.setStep(t('aiEncoding').replace('{d}', d).replace('{t}', total), 0.85 + 0.15 * d / total),
        isCancelled: () => this.cancelled,
      });
      const ms = performance.now() - t0;
      const type = format === 'webp' ? 'image/webp' : 'image/gif';
      this.result = { bytes, format, url: URL.createObjectURL(new Blob([bytes], { type })), tool, params };
      log('info', `IA: ${tool} ${JSON.stringify(params)} ${n}→${enc.written} quadros, ${outW}×${outH}, ${bytes.length} bytes, ${Math.round(ms)} ms${r.cpu ? ' (CPU)' : ''}`);
      $('#aiBefore').src = this.api.gifUrl(this.item.path);
      $('#aiAfter').src = this.result.url;
      $('#aiResultInfo').textContent = t('aiResultInfo').replace('{w0}', v.w).replace('{h0}', v.h).replace('{n0}', n).replace('{w}', outW).replace('{h}', outH).replace('{n}', enc.written).replace('{size}', fmtSize(bytes.length)).replace('{time}', fmtEta(ms)) + (r.cpu ? ' · CPU' : '');
      $('#aiResult').classList.remove('hidden');
      this.setStep(t('aiDone'), null);
    } catch (e) {
      const code = e.code || (e.message === 'CANCELADO' ? 'CANCELADO' : null);
      const msg = aiErrorText(code, e.detail || (code ? null : e.message));
      $('#aiStatus').textContent = msg; setProgress($('#aiProgress'), null);
      if (code !== 'CANCELADO') { log('warn', `IA: ${tool} falhou: ${code || ''} ${e.message}`); toast(msg, true, 8000); }
    } finally {
      this.busy = false; this.jobId = null;
      if (jobId) this.api.ai.jobCleanup(jobId);
      $('#aiCancel').classList.add('hidden'); $('#aiGo').disabled = false;
    }
  }
  discard() {
    if (this.result) { URL.revokeObjectURL(this.result.url); this.result = null; }
    $('#aiBefore').removeAttribute('src'); $('#aiAfter').removeAttribute('src');
    $('#aiResult').classList.add('hidden');
  }
  async save() {
    if (!this.result) return;
    const { format, tool, params } = this.result;
    const suffix = tool === 'rife' ? `_rife${params.factor}x` : tool === 'realesrgan' ? `_esrgan${params.scale}x` : '_waifu2x';
    const ext = format === 'webp' ? 'webp' : 'gif';
    const target = await this.api.saveTarget({ defaultName: `${baseName(this.item.name)}${suffix}.${ext}`, filters: [{ name: ext.toUpperCase(), extensions: [ext] }] });
    if (!target.ok) return;
    const r = await this.api.writeOut(target.path, this.result.bytes);
    if (!r.ok) { toast(t('exportFail') + ': ' + r.error, true); return; }
    toast(t('exportOk') + ': ' + target.path, false, 5000);
    this.discard(); closeSheet('aiDlg');
    if (this.onSaved) this.onSaved(target.path);
  }
}
