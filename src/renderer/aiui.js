// NyanGIF — painel "Melhorar": métodos com IA (binários ncnn-vulkan baixados sob demanda e conferidos) e métodos
// clássicos sem IA (worker, qualquer PC; ffmpeg minterpolate quando o ffmpeg existe). Prévia antes/depois,
// cancelamento e montagem do resultado em streaming (um quadro por vez).
import { $, toast, fmtSize, escapeHtml } from './util.js';
import { t } from './i18n.js';
import { encodeAnimation } from './media.js';
import { openSheet, closeSheet, setProgress, fmtEta, baseName } from './ui.js';
import { log } from './log.js';
import { outputSize, MAX_PIXELS } from './enhance-core.js';

const MIN_DELAY = 20;
export const AI_TOOLS = ['rife', 'realesrgan', 'realcugan', 'waifu2x'];
export const CPU_METHODS = ['resize', 'pixel', 'sharpen', 'denoise', 'deband', 'blend'];
const CANCEL = () => Object.assign(new Error('CANCELADO'), { code: 'CANCELADO' });

export function aiErrorText(code, detail) {
  const map = {
    NO_VULKAN: 'aiErrNoVulkan', VERIFICACAO: 'aiErrVerify', PLATAFORMA: 'aiErrPlatform', HTTP: 'aiErrDownload', TIMEOUT: 'aiErrDownload', TAMANHO: 'aiErrVerify',
    PACOTE: 'aiErrPackage', CANCELADO: 'cancelled', NAO_INSTALADO: 'aiErrNotInstalled', EM_ANDAMENTO: 'aiErrBusy', GPU_RUIM: 'enhErrGpuBad', SEM_CPU: 'enhErrNoCpu',
    MODELO_FALTA: 'enhErrModel', NO_FFMPEG: 'ffmpegMissing', MUITOS_QUADROS: 'enhErrTooMany', GRANDE_DEMAIS: 'enhErrTooBig',
    SCRIPT_AVISO: 'scrErrAck', SCRIPT_FALTA: 'scrErrMissing', SCRIPT_CMD: 'scrErrCmd', SCRIPT_TEMPO: 'scrErrTimeout', SCRIPT_ENTRADA: 'scrErrInput',
    SCRIPT_DEPENDENCIA: 'scrErrDependency', SCRIPT_FALHOU: 'scrErrFailed', SCRIPT_SAIDA: 'scrErrOutput', SCRIPT_CONTAGEM: 'scrErrCount',
    SCRIPT_MANIFESTO: 'scrErrManifest', SCRIPT_EXISTE: 'scrErrExists', SCRIPT_INSTALAR: 'scrErrInstall', SCRIPT_GRANDE: 'scrErrTooLarge',
  };
  if (!map[code]) return t('aiErrFailed') + (detail ? ': ' + detail : '');
  const withDetail = code === 'HTTP' || code === 'GPU_RUIM' || /^SCRIPT_/.test(code) || (code === 'GRANDE_DEMAIS' && detail);
  return t(map[code]) + (withDetail && detail ? ' (' + detail + ')' : '');
}
export function reasonText(r) {
  const map = { CINZA: 'enhReasonGray', DISTORCIDO: 'enhReasonDistorted', VAZIO: 'enhReasonEmpty', NO_VULKAN: 'enhReasonNoVulkan', TEMPO: 'enhReasonTimeout', FALHOU: 'enhReasonFailed' };
  return t(map[r] || 'enhReasonFailed');
}

// mapeia os quadros de saída para os de entrada e calcula as durações. Cada quadro original é dividido em
// "factor" partes com arredondamento acumulado na grade do formato (GIF: 10 ms), para a duração total não mudar.
export function outputTiming(tool, durs, outCount, factor, q = 1) {
  if (tool !== 'rife' && tool !== 'blend') return durs.slice(0, outCount);
  const n = durs.length; const out = [];
  for (let j = 0; j < outCount; j++) {
    const src = Math.min(n - 1, Math.floor(j / factor)), part = j % factor, d = durs[src];
    const at = (p) => Math.round(p * d / factor / q) * q;
    out.push(Math.max(MIN_DELAY, at(part + 1) - at(part)));
  }
  return out;
}
// taxa constante (ffmpeg): durações acumuladas arredondadas (GIF guarda centésimos) para não acumular erro
export function uniformTiming(count, frameMs, format) {
  const q = format === 'gif' ? 10 : 1; const at = (k) => Math.round(k * frameMs / q) * q;
  const out = []; for (let k = 0; k < count; k++) out.push(Math.max(MIN_DELAY, at(k + 1) - at(k)));
  return out;
}

// tempos devolvidos por um script: grade do formato (GIF: 10 ms) com arredondamento acumulado
export function quantizeDelays(delays, q = 1) {
  const out = []; let acc = 0, prev = 0;
  for (const d of delays) { acc += d; const at = Math.round(acc / q) * q; out.push(Math.max(MIN_DELAY, at - prev)); prev = at; }
  return out;
}

class EnhanceWorker {
  constructor() { this.w = new Worker(new URL('./workers/enhance-worker.js', import.meta.url), { type: 'module' }); this.seq = 0; this.wait = new Map(); this.w.onmessage = (e) => { const p = this.wait.get(e.data.id); if (!p) return; this.wait.delete(e.data.id); e.data.ok ? p.res(e.data) : p.rej(Object.assign(new Error(e.data.error), { code: /^[A-Z_]+$/.test(e.data.error) ? e.data.error : null })); }; this.w.onerror = (e) => { for (const p of this.wait.values()) p.rej(new Error(e.message || 'worker')); this.wait.clear(); }; }
  call(op, payload, transfer = []) { const id = ++this.seq; return new Promise((res, rej) => { this.wait.set(id, { res, rej }); this.w.postMessage({ id, op, ...payload }, transfer); }); }
  terminate() { this.w.terminate(); for (const p of this.wait.values()) p.rej(CANCEL()); this.wait.clear(); }
}

export class AiUI {
  constructor(api, { onSaved, getSettings, persist } = {}) {
    this.api = api; this.onSaved = onSaved; this.getSettings = getSettings || (() => ({})); this.persist = persist || (() => {});
    this.status = null; this.busy = false; this.result = null; this.testing = false;
    $('#aiDlg').addEventListener('change', (e) => { if (e.target.name === 'aiTool') { this.renderInstall(); this.syncDeviceRow(); this.remember(); } });
    $('#aiOpenModels').addEventListener('click', () => this.openModelsFolder());
    $('#scrOpenFolder').addEventListener('click', () => this.openScriptsFolder());
    $('#scrReload').addEventListener('click', () => this.loadScripts());
    $('#scrInstall').addEventListener('click', () => this.installScript());
    $('#scrExamples').addEventListener('click', () => this.installExamples());
    $('#scrAck').addEventListener('change', () => this.setAck($('#scrAck').checked));
    this.scripts = []; this.scriptsAck = false;
    $('#aiModel').addEventListener('change', () => this.syncModel());
    $('#aiCuganScale').addEventListener('change', () => this.syncModel());
    $('#aiRifeModel').addEventListener('change', () => this.syncModel());
    $('#aiDevice').addEventListener('change', () => { this.remember(); $('#aiTestResult').textContent = ''; });
    $('#aiTestGpu').addEventListener('click', () => this.testGpu());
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
    if (api.ai.onTestProgress) api.ai.onTestProgress((m) => { if (this.testing) $('#aiTestResult').textContent = t('enhTesting').replace('{name}', m.name === 'CPU' ? t('enhDeviceCpu') : m.name); });
  }
  tool() { return (document.querySelector('input[name="aiTool"]:checked') || {}).value || 'rife'; }
  isScript(tool = this.tool()) { return String(tool).startsWith('script:'); }
  scriptOf(tool = this.tool()) { return this.isScript(tool) ? this.scripts.find((x) => 'script:' + x.id === tool) || null : null; }
  isAi(tool = this.tool()) { return AI_TOOLS.includes(tool); }
  device() { return $('#aiDevice').value || 'auto'; }
  remember() { const s = this.getSettings() || {}; this.persist({ enhance: { ...(s.enhance || {}), method: this.tool(), device: this.device() } }); }
  syncModel() {
    const gen = $('#aiModel').value !== 'anime'; $('#aiScale').disabled = gen;
    const cOpt = $('#aiModel').selectedOptions[0];
    if (gen) $('#aiScale').value = cOpt && cOpt.dataset.scale ? cOpt.dataset.scale : '4';
    // Real-CUGAN 3×/4× só tem "conservador", "sem redução" e nível 3
    const cs = +$('#aiCuganScale').value; for (const o of $('#aiCuganNoise').options) o.disabled = cs !== 2 && (o.value === '1' || o.value === '2');
    if ($('#aiCuganNoise').selectedOptions[0] && $('#aiCuganNoise').selectedOptions[0].disabled) $('#aiCuganNoise').value = '3';
  }
  syncDeviceRow() { $('#aiDeviceRow').classList.toggle('hidden', !this.isAi()); const st = this.status && this.status.tools[this.tool()]; const cpuOpt = $('#aiDevice').querySelector('option[value="cpu"]'); if (cpuOpt) cpuOpt.disabled = !!(st && !st.cpuFallback); if (cpuOpt && cpuOpt.disabled && this.device() === 'cpu') $('#aiDevice').value = 'auto'; }
  async open(viewer) {
    this.viewer = viewer; this.item = viewer.item;
    $('#aiFile').textContent = this.item ? this.item.name + ` · ${viewer.w}×${viewer.h} · ${viewer.n} ${t('framesShort')}` : '';
    $('#aiFormat').value = /\.webp$/i.test(this.item.name) ? 'webp' : 'gif';
    await Promise.all([this.loadScripts(), this.loadModels()]);
    const s = (this.getSettings() || {}).enhance || {};
    if (!this.restored && s.method) { const r = document.querySelector(`input[name="aiTool"][value="${s.method}"]`); if (r) r.checked = true; }
    this.restored = true;
    this.discard(); this.syncModel();
    $('#aiStatus').textContent = ''; $('#aiTestResult').textContent = ''; setProgress($('#aiProgress'), null);
    openSheet('aiDlg', () => {
      if (this.busy) { if (!confirm(t('aiCancelConfirm'))) return false; this.cancel(); }
      if (this.testing) this.api.ai.gpuTestCancel();
      this.discard(); return true;
    });
    await this.refresh();
    this.refreshDevices();
  }
  // ---------------- pasta dos modelos / modelos extras ----------------
  async openModelsFolder() {
    const r = await this.api.ai.openModelsFolder();
    $('#aiModelsInfo').textContent = r && r.path ? t('modelsFolderAt').replace('{path}', r.path) : '';
    if (!r || !r.ok) toast(t('modelsOpenFail') + (r && r.error ? ': ' + r.error : ''), true, 7000);
    this.loadModels();
  }
  async loadModels() {
    let r = null; try { r = await this.api.ai.models(); } catch {}
    this.models = r;
    const fill = (sel, list, mk) => {
      const old = sel.value; sel.querySelectorAll('optgroup[data-custom]').forEach((g) => g.remove());
      if (list && list.length) {
        const g = document.createElement('optgroup'); g.label = t('modelsCustomGroup'); g.dataset.custom = '1';
        for (const m of list) { const o = document.createElement('option'); o.value = 'custom:' + m.name; mk(o, m); g.appendChild(o); }
        sel.appendChild(g);
      }
      sel.value = [...sel.options].some((o) => o.value === old) ? old : sel.options[0].value;
    };
    const tl = (r && r.tools) || {};
    fill($('#aiModel'), tl.realesrgan && tl.realesrgan.custom, (o, m) => { o.textContent = `${m.name} (${m.scale}×)`; o.dataset.scale = m.scale; });
    fill($('#aiRifeModel'), tl.rife && tl.rife.custom, (o, m) => { o.textContent = m.name; });
    const n = ((tl.realesrgan && tl.realesrgan.custom.length) || 0) + ((tl.rife && tl.rife.custom.length) || 0);
    if (r && r.root) $('#aiModelsInfo').textContent = t('modelsFolderAt').replace('{path}', r.root) + (n ? ' · ' + t('modelsCustomFound').replace('{n}', n) : '');
    this.syncModel();
  }
  // ---------------- scripts personalizados ----------------
  async loadScripts() {
    let r = null; try { r = await this.api.scripts.list(); } catch {}
    const keep = this.tool();
    this.scripts = (r && r.scripts) || []; this.scriptsAck = !!(r && r.acknowledged); this.scriptsDir = r && r.dir;
    $('#scrAck').checked = this.scriptsAck; $('#scrWarn').classList.toggle('acked', this.scriptsAck);
    $('#scrExamples').classList.toggle('hidden', !(r && r.examples));
    const list = $('#scrList'); list.innerHTML = '';
    const typeLabel = { upscale: t('scrTypeUpscale'), interpolate: t('scrTypeInterpolate'), filter: t('scrTypeFilter') };
    for (const sc of this.scripts) {
      const card = document.createElement('label'); card.className = 'ai-card' + (sc.ok ? '' : ' scr-bad'); card.dataset.script = sc.id;
      if (!sc.ok) {
        card.innerHTML = `<input type="radio" name="aiTool" value="script:${escapeHtml(sc.id)}" disabled><div><strong>${escapeHtml(sc.name || sc.id)}</strong> <span class="ai-tag script">${escapeHtml(t('scrTag'))}</span><p class="small scr-err">${escapeHtml(t('scrInvalid'))}: ${escapeHtml(sc.error || '')}</p><p class="muted scr-meta">${escapeHtml(sc.dir)}</p></div>`;
        list.appendChild(card); continue;
      }
      const opts = sc.type === 'upscale' ? sc.scales : sc.type === 'interpolate' ? sc.factors : null;
      const sizeSel = opts ? `<label class="field-inline"><span>${escapeHtml(t(sc.type === 'upscale' ? 'edScale' : 'aiFactor'))}</span><select data-scr-scale>${opts.map((x) => `<option value="${x}">${x}×</option>`).join('')}</select></label>` : '';
      const params = sc.params.map((p) => {
        const id = escapeHtml(p.id), label = escapeHtml(p.label);
        if (p.type === 'select') return `<label class="field-inline"><span>${label}</span><select data-scr-param="${id}">${p.options.map((o) => `<option value="${escapeHtml(o.value)}"${o.value === p.default ? ' selected' : ''}>${escapeHtml(o.label)}</option>`).join('')}</select></label>`;
        if (p.type === 'boolean') return `<label class="field-inline"><input type="checkbox" data-scr-param="${id}"${p.default ? ' checked' : ''}><span>${label}</span></label>`;
        return `<label class="field-inline"><span>${label}</span><input type="number" data-scr-param="${id}" min="${p.min}" max="${p.max}" step="${p.step}" value="${p.default}" style="width:80px"></label>`;
      }).join('');
      const meta = [sc.version && 'v' + sc.version, sc.author].filter(Boolean).join(' · ');
      card.innerHTML = `<input type="radio" name="aiTool" value="script:${escapeHtml(sc.id)}"><div><strong>${escapeHtml(sc.name)}</strong> <span class="ai-tag script">${escapeHtml(typeLabel[sc.type] || sc.type)}</span><p class="muted small">${escapeHtml(sc.description || '')}</p>${meta ? `<p class="muted scr-meta">${escapeHtml(meta)}</p>` : ''}${sizeSel}${params}</div>`;
      list.appendChild(card);
    }
    $('#scrEmpty').classList.toggle('hidden', this.scripts.length > 0);
    $('#scrHelpBody').innerHTML = t('scrHelpHtml');
    const again = keep && document.querySelector(`input[name="aiTool"][value="${CSS.escape(keep)}"]`);
    if (again && !again.disabled) again.checked = true;
    else if (this.isScript(keep)) { const r0 = document.querySelector('input[name="aiTool"][value="rife"]'); if (r0) r0.checked = true; }
    this.renderInstall(); this.syncDeviceRow();
  }
  async setAck(yes) {
    this.scriptsAck = await this.api.scripts.ack(yes);
    $('#scrAck').checked = this.scriptsAck; $('#scrWarn').classList.toggle('acked', this.scriptsAck);
    this.renderInstall();
  }
  async openScriptsFolder() {
    const r = await this.api.scripts.openFolder();
    if (!r || !r.ok) toast(t('modelsOpenFail') + (r && r.error ? ': ' + r.error : ''), true, 7000);
    else toast(t('modelsFolderAt').replace('{path}', r.path), false, 5000);
  }
  async installScript(source) {
    if (!this.scriptsAck) { toast(t('scrNeedAck'), true, 7000); $('#scrAck').focus(); return null; }
    if (!confirm(t('scrInstallConfirm'))) return null;
    let r = await this.api.scripts.install({ source });
    if (!r.ok && r.error === 'SCRIPT_EXISTE') { if (!confirm(t('scrReplaceConfirm').replace('{id}', r.id))) return null; r = await this.api.scripts.install({ source, overwrite: true }); }
    if (!r.ok) { if (!r.canceled) toast(aiErrorText(r.error, r.detail), true, 9000); return r; }
    toast(t('scrInstalled').replace('{id}', r.id), false, 5000);
    await this.loadScripts();
    const radio = document.querySelector(`input[name="aiTool"][value="script:${CSS.escape(r.id)}"]`); if (radio && !radio.disabled) { radio.checked = true; this.renderInstall(); this.syncDeviceRow(); this.remember(); }
    return r;
  }
  async installExamples() {
    if (!this.scriptsAck) { toast(t('scrNeedAck'), true, 7000); $('#scrAck').focus(); return; }
    const r = await this.api.scripts.installExamples();
    if (!r.ok) { toast(aiErrorText(r.error, r.detail), true, 9000); return; }
    toast(t('scrExamplesInstalled').replace('{n}', r.installed.length), false, 5000);
    await this.loadScripts();
  }
  async refresh() { try { this.status = await this.api.ai.status(); } catch { this.status = null; } this.renderInstall(); this.syncDeviceRow(); }
  async refreshDevices() {
    const sel = $('#aiDevice'); const want = ((this.getSettings() || {}).enhance || {}).device || sel.value || 'auto';
    let r = null; try { r = await this.api.ai.devices(this.isAi() ? this.tool() : 'rife'); } catch {}
    for (const o of [...sel.querySelectorAll('option[data-gpu]')]) o.remove();
    const cpuOpt = sel.querySelector('option[value="cpu"]');
    for (const d of (r && r.devices) || []) { const o = document.createElement('option'); o.value = 'gpu:' + d.name; o.textContent = d.name; o.dataset.gpu = '1'; sel.insertBefore(o, cpuOpt); }
    sel.value = [...sel.options].some((o) => o.value === want) ? want : 'auto';
    this.syncDeviceRow();
  }
  renderInstall(progress) {
    const box = $('#aiInstall'); const st = this.status; const tool = this.tool();
    box.classList.remove('warn');
    if (CPU_METHODS.includes(tool)) { box.textContent = t('enhLocalNote'); $('#aiGo').disabled = this.busy; return; }
    if (this.isScript(tool)) {
      const sc = this.scriptOf(tool);
      if (!this.scriptsAck) { box.textContent = t('scrNeedAck'); box.classList.add('warn'); $('#aiGo').disabled = true; return; }
      if (!sc || !sc.ok) { box.textContent = t('scrErrMissing'); box.classList.add('warn'); $('#aiGo').disabled = true; return; }
      box.textContent = t('scrReady').replace('{name}', sc.name).replace('{dir}', sc.dir).replace('{sec}', sc.timeoutSec);
      $('#aiGo').disabled = this.busy; return;
    }
    if (tool === 'mi') {
      const ok = !!(st && st.ffmpeg);
      box.innerHTML = ok ? escapeHtml(t('enhMiReady')) : `${escapeHtml(t('ffmpegMissing'))} <a href="https://ffmpeg.org/download.html" class="ext">ffmpeg.org</a>`;
      box.classList.toggle('warn', !ok); $('#aiGo').disabled = this.busy || !ok; return;
    }
    if (!st || !st.supported) { box.innerHTML = escapeHtml(t('aiErrPlatform')); box.classList.add('warn'); $('#aiGo').disabled = true; return; }
    const info = st.tools[tool];
    const link = `<a href="${escapeHtml(info.home)}" class="ext">${escapeHtml(info.label)}</a>`;
    if (progress) {
      const pct = progress.total ? Math.floor(progress.done / progress.total * 100) : 0;
      const phase = progress.phase === 'download' ? t('aiDownloading').replace('{d}', fmtSize(progress.done)).replace('{t}', fmtSize(progress.total || info.downloadSize)).replace('{p}', pct) : progress.phase === 'verify' ? t('aiVerifying') : progress.phase === 'extract' ? t('aiExtracting') : t('aiInstalled');
      box.innerHTML = `${link} — ${escapeHtml(phase)} <button type="button" class="ghost" data-act="cancel-install">${escapeHtml(t('cancel'))}</button>`;
    } else if (info.installed) {
      const upd = info.needsUpdate ? ` <span class="muted">${escapeHtml(t('enhNeedsUpdate'))}</span> <button type="button" data-act="install">${escapeHtml(t('enhRedownload'))}</button>` : '';
      box.innerHTML = `${link} ${escapeHtml(info.version)} (${escapeHtml(info.license)}) — ${escapeHtml(t('aiReady'))}${info.cpuFallback ? ' · ' + escapeHtml(t('aiCpuOk')) : ''}${upd} <button type="button" class="ghost" data-act="uninstall">${escapeHtml(t('aiRemove'))}</button>`;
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
    this.refreshDevices();
    return true;
  }
  async uninstall(tool) { if (!confirm(t('aiRemoveConfirm'))) return; await this.api.ai.uninstall(tool); await this.refresh(); }
  params(tool = this.tool()) {
    const device = this.device();
    if (tool === 'rife') return { factor: +$('#aiFactor').value, loop: true, model: $('#aiRifeModel').value, device };
    if (tool === 'realesrgan') {
      const opt = $('#aiModel').selectedOptions[0];
      if (opt && opt.dataset.scale) return { model: $('#aiModel').value, scale: +opt.dataset.scale, customScale: +opt.dataset.scale, device };
      return { model: $('#aiModel').value, scale: $('#aiModel').value !== 'anime' ? 4 : +$('#aiScale').value, device };
    }
    if (tool === 'realcugan') return { scale: +$('#aiCuganScale').value, noise: +$('#aiCuganNoise').value, device };
    if (tool === 'waifu2x') return { noise: +$('#aiNoise').value, scale: +$('#aiWaifuScale').value, device };
    if (tool === 'resize') return { scale: +$('#enhResizeScale').value, kernel: $('#enhKernel').value };
    if (tool === 'pixel') return { factor: +$('#enhPixelFactor').value };
    if (tool === 'sharpen') return { level: $('#enhSharpenLevel').value };
    if (tool === 'denoise') return { level: $('#enhDenoiseLevel').value };
    if (tool === 'deband') return { level: $('#enhDebandLevel').value };
    if (tool === 'blend') return { factor: +$('#enhBlendFactor').value };
    if (tool === 'mi') return { factor: +$('#enhMiFactor').value, loop: true };
    if (this.isScript(tool)) {
      const sc = this.scriptOf(tool); if (!sc) return {};
      const card = document.querySelector(`.ai-card[data-script="${CSS.escape(sc.id)}"]`); const values = {};
      for (const el of card ? card.querySelectorAll('[data-scr-param]') : []) values[el.dataset.scrParam] = el.type === 'checkbox' ? el.checked : el.tagName === 'SELECT' ? el.value : +el.value;
      const sel = card && card.querySelector('[data-scr-scale]');
      return { scriptId: sc.id, type: sc.type, values, loop: true, scale: sc.type === 'upscale' && sel ? +sel.value : undefined, factor: sc.type === 'interpolate' && sel ? +sel.value : undefined };
    }
    return {};
  }
  scaleOf(tool, p) {
    if (tool === 'realesrgan') return p.customScale || p.scale; if (tool === 'realcugan') return p.scale; if (tool === 'waifu2x') return p.scale;
    if (this.isScript(tool) && p.type === 'upscale') return p.scale || 1;
    return 1;
  }
  setStep(label, frac, eta) {
    $('#aiStatus').textContent = label + (eta != null ? ' · ' + t('etaShort') + ' ' + fmtEta(eta) : '');
    setProgress($('#aiProgress'), frac);
  }
  devName(name) { return name === 'CPU' ? t('enhDeviceCpu') : name; }
  onJobProgress(m) {
    if (!this.jobId || m.jobId !== this.jobId) return;
    if (m.phase === 'selftest') { this.setStep(t('enhTesting').replace('{name}', this.devName(m.device)), 0.1); return; }
    if (m.phase === 'verify') { this.setStep(t('enhVerifying'), 0.85); return; }
    if (m.phase === 'message') { this.scrMsg = m.message; $('#aiStatus').textContent = m.message; return; }
    if (m.phase === 'retry') { toast(t('enhRetry').replace('{name}', this.devName(m.device)).replace('{reason}', reasonText(m.reason)), false, 7000); return; }
    if (m.cpu && !this.cpu) {
      this.cpu = true;
      // escolhido pelo usuário: sem aviso; depois de reprovar a placa: explica; sem placa nenhuma: Vulkan indisponível
      if (this.device() !== 'cpu') toast(t(m.step > 0 ? 'enhCpuAfterGpu' : 'aiCpuFallback'), false, 7000);
    }
    if (m.phase === 'run' && m.device) this.curDevice = m.device;
    const frac = m.total ? m.done / m.total : 0;
    this.setStep(t('aiRunning').replace('{d}', m.done || 0).replace('{t}', m.total || 0) + (this.cpu ? ' (CPU)' : '') + (m.message ? ' · ' + m.message : ''), 0.1 + 0.75 * frac, m.eta);
  }
  cancel() {
    this.cancelled = true;
    if (this.jobId) this.api.ai.jobCancel(this.jobId);
    if (this.ew) this.ew.terminate();
  }
  // ---------------- Testar placa ----------------
  async testGpu() {
    if (this.testing || this.busy) return;
    const tool = this.isAi() ? this.tool() : 'rife';
    let info = this.status && this.status.tools[tool];
    if (!info || !info.installed) { if (!(await this.install(tool))) return; }
    this.testing = true; $('#aiTestGpu').disabled = true; const out = $('#aiTestResult'); out.classList.remove('bad');
    out.textContent = t('enhTesting').replace('{name}', '…');
    try {
      const r = await this.api.ai.gpuTest({ tool, params: this.params(tool), device: this.device() });
      if (!r.ok) { out.textContent = aiErrorText(r.error); out.classList.add('bad'); return; }
      const lines = r.results.map((x) => {
        const how = x.g === -1 ? '' : x.t ? ' · ' + t('enhSmallTiles') : x.x ? ' · TTA' : '';
        return `${x.ok ? '✔' : '✘'} ${this.devName(x.name)}${how}: ${x.ok ? t('enhTestOk').replace('{mad}', x.mad) : reasonText(x.reason)}`;
      });
      if (r.note === 'DEVICE_GONE') lines.unshift(t('enhDeviceGone'));
      lines.push(r.chosen ? t('enhWillUse').replace('{name}', this.devName(r.chosen.name) + (r.chosen.t ? ' · ' + t('enhSmallTiles') : '')) : t('enhNoGoodDevice'));
      out.textContent = lines.join('\n'); out.classList.toggle('bad', !r.chosen);
      log('info', `Melhorar: teste de placa ${tool}: ${lines.join(' | ')}`);
      this.refreshDevices();
    } catch (e) { out.textContent = t('aiErrFailed') + ': ' + (e.message || e); out.classList.add('bad'); }
    finally { this.testing = false; $('#aiTestGpu').disabled = false; }
  }
  // ---------------- Processar ----------------
  async go() {
    if (this.busy || !this.viewer || !this.item) return;
    const tool = this.tool(), params = this.params(), v = this.viewer, n = v.n;
    const scale = this.scaleOf(tool, params);
    const [cw, ch] = CPU_METHODS.includes(tool) ? outputSize(tool, params, v.w, v.h) : [v.w * scale, v.h * scale];
    if (cw * ch > MAX_PIXELS) { const msg = aiErrorText('GRANDE_DEMAIS'); $('#aiStatus').textContent = msg; toast(msg, true, 7000); return; }
    if (this.isAi(tool)) {
      let info = this.status && this.status.tools[tool];
      if (!info || !info.installed) { if (!(await this.install(tool))) return; }
    }
    if (this.isScript(tool) && !this.scriptsAck) { const msg = t('scrNeedAck'); $('#aiStatus').textContent = msg; toast(msg, true, 7000); $('#scrAck').focus(); return; }
    this.discard();
    this.busy = true; this.cancelled = false; this.cpu = false; this.curDevice = null;
    $('#aiGo').disabled = true; $('#aiCancel').classList.remove('hidden'); $('#aiTestGpu').disabled = true;
    const t0 = performance.now();
    let jobId = null; let r = null;
    const format = $('#aiFormat').value;
    try {
      let enc, outW, outH, count;
      if (CPU_METHODS.includes(tool)) ({ enc, outW, outH, count } = await this.runLocal(tool, params, format));
      else {
        const isScr = this.isScript(tool);
        const c = await this.api.ai.jobCreate(isScr ? { tool: 'script', scriptId: params.scriptId, count: n } : { tool, count: n });
        if (!c.ok) throw Object.assign(new Error(c.error), { code: c.error });
        jobId = this.jobId = c.jobId;
        const durs = [];
        for (let i = 0; i < n; i++) {
          if (this.cancelled) throw CANCEL();
          const f = await v.getFrame(i); durs.push(f.dur);
          await this.api.ai.jobFrame(jobId, i, await v.frameToPng(i));
          this.setStep(t('aiPreparing').replace('{d}', i + 1).replace('{t}', n), 0.1 * (i + 1) / n);
        }
        this.setStep(t('aiStarting'), 0.1);
        if (this.cancelled) throw CANCEL(); // cancelado entre o último quadro e o início
        r = await this.api.ai.jobRun(jobId, tool === 'mi' || isScr ? { ...params, durs } : params);
        if (this.cancelled) throw CANCEL();
        if (!r.ok) throw Object.assign(new Error(r.detail || r.error), { code: r.error, detail: r.detail });
        if (r.cpu && !this.cpu) { this.cpu = true; if (this.device() !== 'cpu') toast(t('aiCpuFallback'), false, 6000); }
        const q = format === 'gif' ? 10 : 1;
        const timing = tool === 'mi' ? uniformTiming(r.count, r.frameMs, format)
          : isScr ? (r.delays ? quantizeDelays(r.delays, q) : outputTiming(r.type === 'interpolate' ? 'rife' : 'script', durs, r.count, r.factor || 1, q))
          : outputTiming(tool, durs, r.count, params.factor || 1, q);
        // fonte do alfa (RIFE/ffmpeg trabalham em RGB): quadro original mais próximo no tempo
        const cum = []; durs.reduce((a, d, i) => (cum[i] = a + d), 0);
        const srcOf = (k) => {
          if (tool === 'rife') return Math.round(k / (params.factor || 2)) % n;
          const tm = (k + 0.5) * r.frameMs; const i = cum.findIndex((c) => c > tm); return i < 0 ? n - 1 : i;
        };
        const first = await createImageBitmap(new Blob([await this.api.ai.jobRead(jobId, 0)], { type: 'image/png' }));
        outW = first.width; outH = first.height; first.close(); count = r.count;
        ({ info: enc } = await encodeAnimation({
          api: this.api, format, outW, outH, count, colors: 256, quality: 90, lossless: false,
          getFrame: async (k) => {
            let bitmap = await createImageBitmap(new Blob([await this.api.ai.jobRead(jobId, k)], { type: 'image/png' }));
            if (r.alpha && (tool === 'rife' || tool === 'mi')) bitmap = await this.maskAlpha(bitmap, srcOf(k));
            return { bitmap, dur: timing[k] };
          },
          onProgress: (d, total) => this.setStep(t('aiEncoding').replace('{d}', d).replace('{t}', total), 0.85 + 0.15 * d / total),
          isCancelled: () => this.cancelled,
        }).then((x) => { this._bytes = x.bytes; return x; }));
      }
      const bytes = this._bytes; this._bytes = null;
      const ms = performance.now() - t0;
      const type = format === 'webp' ? 'image/webp' : 'image/gif';
      this.result = { bytes, format, url: URL.createObjectURL(new Blob([bytes], { type })), tool, params };
      const dev = r && r.device ? ' · ' + this.devName(r.device) + (r.tile ? ' (' + t('enhSmallTiles') + ')' : '') : '';
      const fb = r && r.fallbacks && r.fallbacks.length ? ' · ' + t('enhFallbackUsed') : '';
      log('info', `Melhorar: ${tool} ${JSON.stringify(params)} ${n}→${enc.written} quadros, ${outW}×${outH}, ${bytes.length} bytes, ${Math.round(ms)} ms${r && r.cpu ? ' (CPU)' : ''}${dev}${r && r.fallbacks && r.fallbacks.length ? ' alternativas: ' + JSON.stringify(r.fallbacks) : ''}`);
      $('#aiBefore').src = this.api.gifUrl(this.item.path);
      $('#aiAfter').src = this.result.url;
      $('#aiResultInfo').textContent = t('aiResultInfo').replace('{w0}', v.w).replace('{h0}', v.h).replace('{n0}', n).replace('{w}', outW).replace('{h}', outH).replace('{n}', enc.written).replace('{size}', fmtSize(bytes.length)).replace('{time}', fmtEta(ms)) + (r && r.cpu ? ' · CPU' : dev) + fb;
      $('#aiResult').classList.remove('hidden'); $('#aiDlg').classList.add('has-result');
      this.setStep(t('aiDone'), null);
    } catch (e) {
      const code = e.code || (e.message === 'CANCELADO' ? 'CANCELADO' : null);
      const msg = aiErrorText(code, e.detail || (code ? null : e.message)) + (code === 'GPU_RUIM' && r && !r.cpuAvailable ? ' ' + t('enhTryOther') : '');
      $('#aiStatus').textContent = msg; setProgress($('#aiProgress'), null);
      if (code !== 'CANCELADO') { log('warn', `Melhorar: ${tool} falhou: ${code || ''} ${e.message}${r && r.fallbacks ? ' ' + JSON.stringify(r.fallbacks) : ''}`); toast(msg, true, 9000); }
    } finally {
      this.busy = false; this.jobId = null;
      if (this.ew) { this.ew.terminate(); this.ew = null; }
      if (jobId) this.api.ai.jobCleanup(jobId);
      $('#aiCancel').classList.add('hidden'); $('#aiGo').disabled = false; $('#aiTestGpu').disabled = false;
      this.renderInstall();
    }
  }
  async maskAlpha(bitmap, srcIdx) {
    const src = (await this.viewer.getFrame(srcIdx)).bitmap;
    const c = new OffscreenCanvas(bitmap.width, bitmap.height); const x = c.getContext('2d');
    x.drawImage(bitmap, 0, 0); bitmap.close();
    x.globalCompositeOperation = 'destination-in'; x.drawImage(src, 0, 0, c.width, c.height);
    return c.transferToImageBitmap();
  }
  // métodos sem IA: worker próprio, um quadro por vez, direto para o codificador
  async runLocal(tool, params, format) {
    const v = this.viewer, n = v.n;
    const ew = this.ew = new EnhanceWorker();
    const [outW, outH] = outputSize(tool, params, v.w, v.h);
    const clone = async (i) => { const f = await v.getFrame(i); return { bitmap: await createImageBitmap(f.bitmap), dur: f.dur }; };
    let count, getFrame;
    if (tool === 'blend') {
      const k = [2, 4].includes(+params.factor) ? +params.factor : 2; const loop = n > 1;
      count = loop ? n * k : 1; const durs = [];
      for (let i = 0; i < n; i++) durs.push((await v.getFrame(i)).dur);
      const timing = outputTiming('blend', durs, count, k, format === 'gif' ? 10 : 1);
      getFrame = async (o) => {
        const a = Math.floor(o / k), r = o % k;
        if (!r || n < 2) return { bitmap: (await clone(a)).bitmap, dur: timing[o] };
        const A = (await clone(a)).bitmap, B = (await clone((a + 1) % n)).bitmap;
        const res = await ew.call('blend', { a: A, b: B, t: r / k }, [A, B]);
        return { bitmap: res.bitmap, dur: timing[o] };
      };
    } else {
      count = n;
      getFrame = async (i) => { const f = await clone(i); const res = await ew.call('process', { bitmap: f.bitmap, method: tool, params }, [f.bitmap]); return { bitmap: res.bitmap, dur: f.dur }; };
    }
    const r = await encodeAnimation({
      api: this.api, format, outW, outH, count, colors: 256, quality: 90, lossless: false,
      getFrame: async (k) => { if (this.cancelled) throw CANCEL(); return getFrame(k); },
      onProgress: (d, total) => this.setStep(t('enhProcessing').replace('{d}', d).replace('{t}', total), d / total),
      isCancelled: () => this.cancelled,
    }).catch((e) => { throw this.cancelled ? CANCEL() : e; });
    this._bytes = r.bytes;
    return { enc: r.info, outW, outH, count };
  }
  discard() {
    if (this.result) { URL.revokeObjectURL(this.result.url); this.result = null; }
    $('#aiBefore').removeAttribute('src'); $('#aiAfter').removeAttribute('src');
    $('#aiResult').classList.add('hidden'); $('#aiDlg').classList.remove('has-result');
  }
  async save() {
    if (!this.result) return;
    const { format, tool, params } = this.result;
    const suffix = {
      [tool]: this.isScript(tool) ? `_script-${params.scriptId}` : '_melhorado',
      rife: `_rife${params.factor}x`, realesrgan: `_esrgan${params.scale}x`, realcugan: `_cugan${params.scale}x`, waifu2x: params.scale === 1 ? '_waifu2x_limpo' : '_waifu2x',
      resize: `_${params.kernel}${params.scale}x`, pixel: `_pixel${params.factor}x`, sharpen: '_nitidez', denoise: '_sem-ruido', deband: '_limpo', blend: `_mistura${params.factor}x`, mi: `_movimento${params.factor}x`,
    }[tool] || '_melhorado';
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
