// NyanGIF — interface da importação pela web (link único com grade de prévia + download em lote estilo Yomuchu).
import { $, toast, escapeHtml, fmtSize, fmtInt } from './util.js';
import { t } from './i18n.js';
import { openSheet, setupTabs, setProgress } from './ui.js';
import { parseList, buildSequence, BATCH_MAX } from './seq.js';

const BIG_BATCH = 100;

export function webErrorText(code, detail, status) {
  if (code === 'BLOQUEADO') {
    if (detail === 'CAPTCHA') return t('webErrCaptcha');
    if (detail === 'LOGIN') return t('webErrLogin');
    return t('webErrBlocked').replace('{s}', String(detail || '').replace('BLOCKED_', '') || status || '');
  }
  const map = { HTTP: 'webErrHttp', TIMEOUT: 'webErrTimeout', URL: 'webErrUrl', PROTOCOLO: 'webErrUrl', REDIRECTS: 'webErrRedirects', TOO_BIG: 'webErrTooBig', NAO_SUPORTADO: 'webErrNotPage', NAO_ANIMAVEL: 'webErrNotAnim', NENHUM: 'webErrNone', CANCELADO: 'cancelled', DESTINO: 'webErrDest', EM_ANDAMENTO: 'webErrBusy', SEM_LINKS: 'webErrNoLinks' };
  if (map[code]) return t(map[code]) + (code === 'HTTP' && (status || detail) ? ' (' + (status || detail) + ')' : '');
  if (typeof code === 'string' && code.startsWith('BLOQUEADO:')) return webErrorText('BLOQUEADO', code.slice(10));
  if (typeof code === 'string' && /^HTTP \d+/.test(code)) return t('webErrHttp') + ' (' + code.slice(5) + ')';
  return String(detail || code || t('webErrUnknown'));
}

export class WebImportUI {
  constructor(api, { getSettings, persist, libraryRoot, onImported }) {
    this.api = api; this.getSettings = getSettings; this.persist = persist; this.libraryRoot = libraryRoot; this.onImported = onImported;
    this.jobId = null; this.items = new Map(); this.cards = new Map(); this.batchRunning = false; this.dest = null; this.lastBatchDest = null;
    const root = $('#webDlg');
    this.selectTab = setupTabs(root, 'tab', (v) => { this.tab = v; });
    this.selectMode = setupTabs($('[data-body="batch"]'), 'mode', (v) => { this.mode = v; this.updateBatchPreview(); });
    $('#webDestLib').addEventListener('click', () => this.setDest(null, true));
    $('#webDestPick').addEventListener('click', async () => { const d = await this.api.pickDir(t('chooseFolder')); if (d) this.setDest(d, true); });
    for (const id of ['#webSub', '#webRender']) $(id).addEventListener('change', () => this.savePrefs());
    $('#webForm').addEventListener('submit', (e) => { e.preventDefault(); this.scan(); });
    $('#webStop').addEventListener('click', () => { if (this.jobId) this.api.web.cancel(this.jobId); });
    $('#webSelAll').addEventListener('change', (e) => { for (const [id, c] of this.cards) if (!c.hidden && this.items.get(id).status === 'ok') this.select(id, e.target.checked); this.syncSave(); });
    $('#webOnlyAnim').addEventListener('change', () => { this.applyFilter(); this.savePrefs(); });
    $('#webThumb').addEventListener('input', () => { $('#webGrid').style.setProperty('--thumb', $('#webThumb').value + 'px'); });
    $('#webSaveSel').addEventListener('click', () => this.save([...this.cards.keys()].filter((id) => this.cards.get(id).classList.contains('sel'))));
    $('#webSaveAll').addEventListener('click', () => this.save('*'));
    $('#webGrid').addEventListener('click', (e) => {
      const card = e.target.closest('.web-card'); if (!card) return;
      const it = this.items.get(card.dataset.id); if (!it || it.status !== 'ok') return;
      if (e.target.classList.contains('wc-check')) this.select(it.id, e.target.checked); else this.select(it.id, !card.classList.contains('sel'));
      this.syncSave();
    });
    // só as prévias visíveis ficam carregadas/animadas
    this.io = new IntersectionObserver((ents) => {
      for (const en of ents) {
        const img = en.target.querySelector('img'); if (!img) continue;
        if (en.isIntersecting) { if (!img.getAttribute('src') && img.dataset.src) img.src = img.dataset.src; }
        else if (img.getAttribute('src')) img.removeAttribute('src');
      }
    }, { root: $('#webGrid'), rootMargin: '120px' });
    // lote
    for (const id of ['#batchText', '#seqUrl', '#seqType', '#seqFrom', '#seqTo', '#seqStep', '#seqPad']) $(id).addEventListener('input', () => this.updateBatchPreview());
    $('#seqType').addEventListener('change', () => this.updateBatchPreview());
    $('#batchNaming').addEventListener('change', () => this.savePrefs());
    $('#batchStart').addEventListener('click', () => this.startBatch());
    $('#batchCancel').addEventListener('click', () => this.api.web.batchCancel());
    $('#batchOpen').addEventListener('click', () => this.lastBatchDest && this.api.web.openFolder(this.lastBatchDest));
    $('#batchRetry').addEventListener('click', () => this.resume(true));
    $('#batchResumeBtn').addEventListener('click', () => this.resume(false));
    $('#batchDiscard').addEventListener('click', async () => { await this.api.web.batchClear(); $('#batchResume').classList.add('hidden'); });
    api.web.onItem((m) => this.onItem(m));
    api.web.onScanDone((m) => this.onScanDone(m));
    api.web.onBatch((m) => this.onBatch(m));
  }
  prefs() { return this.getSettings().webImport || {}; }
  savePrefs() {
    this.persist({ webImport: { ...this.prefs(), dest: this.dest, subfolder: $('#webSub').checked, render: $('#webRender').checked, onlyAnim: $('#webOnlyAnim').checked, naming: $('#batchNaming').value } });
  }
  setDest(d, save) {
    this.dest = d || null;
    const lib = this.libraryRoot();
    $('#webDest').textContent = this.dest || lib || t('webNoDest');
    $('#webDest').title = this.dest || lib || '';
    $('#webDestLib').disabled = !lib;
    if (save) this.savePrefs();
  }
  async open(tab) {
    const p = this.prefs();
    this.setDest(p.dest || null, false);
    $('#webSub').checked = !!p.subfolder; $('#webRender').checked = !!p.render; $('#webOnlyAnim').checked = !!p.onlyAnim;
    $('#batchNaming').value = p.naming === 'numbered' ? 'numbered' : 'original';
    $('#webGrid').style.setProperty('--thumb', $('#webThumb').value + 'px');
    this.selectTab(tab || this.tab || 'page');
    if (!this.mode) this.selectMode('list');
    this.syncSave();
    openSheet('webDlg');
    await this.checkResume();
  }
  destArg() { return this.dest || undefined; }
  hasDest() { return !!(this.dest || this.libraryRoot()); }

  // ------------------------------- link único -------------------------------
  async scan() {
    const url = $('#webUrl').value.trim();
    if (!/^https?:\/\//i.test(url)) { this.status(t('webErrUrl'), true); return; }
    this.clearGrid();
    this.status(t('webMapping') + ($('#webRender').checked ? ' ' + t('webRendering') : ''));
    $('#webScan').disabled = true; $('#webStop').classList.remove('hidden');
    this.scanning = true; this.earlyItems = null; this.earlyDone = null;
    let r;
    try { r = await this.api.web.scan(url, $('#webRender').checked); }
    catch (e) { r = { ok: false, error: 'ERRO', detail: e.message }; }
    if (!r.ok) { this.scanning = false; $('#webScan').disabled = false; $('#webStop').classList.add('hidden'); this.status(webErrorText(r.error, r.detail, r.status), true); return; }
    this.jobId = r.jobId; this.page = r.page;
    for (const it of r.items) this.addCard(it);
    if (!r.items.length) { this.finishScan(); this.status(t('webNoneFound'), true); }
    else this.updateStatus();
    const early = (this.earlyItems || []).filter((m) => m.jobId === r.jobId); this.earlyItems = null;
    for (const m of early) this.onItem(m);
    // o aviso de "fim" pode chegar antes da resposta do scan (corrida entre evento e invoke)
    if (this.earlyDone && this.earlyDone.jobId === r.jobId) { const d = this.earlyDone; this.earlyDone = null; this.onScanDone(d); }
  }
  finishScan() { this.scanning = false; this.scanDone = true; $('#webScan').disabled = false; $('#webStop').classList.add('hidden'); }
  clearGrid() {
    if (this.jobId) this.api.web.cancel(this.jobId);
    this.jobId = null; this.items.clear(); this.cards.clear();
    this.io.disconnect(); $('#webGrid').textContent = ''; $('#webSelAll').checked = false; this.syncSave();
  }
  status(msg, err) { const el = $('#webStatus'); el.textContent = msg; el.classList.toggle('err-text', !!err); }
  updateStatus() {
    let ok = 0, loading = 0, bad = 0, dup = 0, anim = 0;
    for (const it of this.items.values()) {
      if (it.status === 'ok') { ok++; if (it.dupOf) dup++; if (it.animated) anim++; }
      else if (it.status === 'loading' || it.status === 'queued') loading++; else bad++;
    }
    const title = this.page && this.page.title ? `"${this.page.title}" · ` : '';
    let s = title + t('webFoundSummary').replace('{ok}', fmtInt(ok)).replace('{anim}', fmtInt(anim)).replace('{total}', fmtInt(this.items.size));
    if (dup) s += ' · ' + t('webDupCount').replace('{n}', dup);
    if (bad) s += ' · ' + t('webIgnored').replace('{n}', bad);
    if (loading && this.scanning) s += ' · ' + t('webLoadingN').replace('{n}', loading);
    this.status(s);
  }
  addCard(it) {
    this.items.set(it.id, it);
    const c = document.createElement('div'); c.className = 'web-card'; c.dataset.id = it.id;
    this.cards.set(it.id, c); $('#webGrid').appendChild(c); this.io.observe(c);
    this.renderCard(it);
  }
  renderCard(it) {
    const c = this.cards.get(it.id); if (!c) return;
    const sel = c.classList.contains('sel');
    c.className = 'web-card state-' + it.status + (it.dupOf ? ' dup' : '') + (sel && it.status === 'ok' ? ' sel' : '');
    c.title = it.url;
    if (it.status === 'ok') {
      const img = c.querySelector('img');
      const src = this.api.web.previewUrl(this.jobId, it.id);
      const parts = [it.type ? it.type.toUpperCase() : '', it.w && it.h ? `${it.w}×${it.h}` : '', it.frames > 1 ? `${it.frames} ${t('framesShort')}` : (it.animated === false ? t('webStatic') : ''), it.size ? fmtSize(it.size) : ''].filter(Boolean);
      const badge = it.dupOf ? t('webDup') : (it.source && it.source !== 'img' ? it.source : '');
      c.innerHTML = `<img alt="" decoding="async"><input type="checkbox" class="wc-check" ${sel ? 'checked' : ''} aria-label="${escapeHtml(t('select'))}">${badge ? `<span class="wc-src">${escapeHtml(badge)}</span>` : ''}<div class="wc-info">${escapeHtml(parts.join(' · '))}</div>`;
      const nimg = c.querySelector('img'); nimg.dataset.src = src;
      if (img && img.getAttribute('src')) nimg.src = src;
      // força reavaliação da visibilidade
      this.io.unobserve(c); this.io.observe(c);
    } else if (it.status === 'error' || it.status === 'skip') {
      c.innerHTML = `<div class="wc-err">${escapeHtml(it.status === 'skip' ? t('webErrNotAnim') : webErrorText(it.error, it.error))}</div>`;
    } else c.innerHTML = '';
    this.applyFilterTo(it);
  }
  applyFilterTo(it) {
    const c = this.cards.get(it.id); if (!c) return;
    const only = $('#webOnlyAnim').checked;
    c.hidden = (only && it.status === 'ok' && it.animated === false) || ((it.status === 'skip') && this.scanDone);
  }
  applyFilter() { for (const it of this.items.values()) this.applyFilterTo(it); this.syncSave(); }
  select(id, on) {
    const c = this.cards.get(id); if (!c) return;
    c.classList.toggle('sel', on); const cb = c.querySelector('.wc-check'); if (cb) cb.checked = on;
  }
  syncSave() {
    const nSel = [...this.cards.values()].filter((c) => c.classList.contains('sel') && !c.hidden).length;
    const nOk = [...this.items.values()].filter((it) => it.status === 'ok').length;
    $('#webSaveSel').disabled = !nSel || !this.hasDest();
    $('#webSaveSel').textContent = t('webDownloadSel') + (nSel ? ` (${nSel})` : '');
    $('#webSaveAll').disabled = !nOk || !this.hasDest();
  }
  onItem({ jobId, item }) {
    if (jobId !== this.jobId) { if (this.scanning && !this.jobId) (this.earlyItems || (this.earlyItems = [])).push({ jobId, item }); return; }
    const prev = this.items.get(item.id); this.items.set(item.id, { ...prev, ...item });
    this.renderCard(this.items.get(item.id));
    clearTimeout(this._st); this._st = setTimeout(() => { this.updateStatus(); this.syncSave(); }, 60);
  }
  onScanDone({ jobId, cancelled }) {
    if (jobId !== this.jobId) { if (this.scanning && !this.jobId) this.earlyDone = { jobId, cancelled }; return; }
    this.finishScan();
    this.applyFilter(); this.updateStatus(); this.syncSave();
    if (cancelled) toast(t('cancelled'));
  }
  async save(ids) {
    if (!this.jobId) return;
    if (Array.isArray(ids) && !ids.length) return;
    const list = ids === '*' ? [...this.items.values()].filter((it) => it.status === 'ok' && !this.cards.get(it.id).hidden).map((it) => it.id) : ids;
    const r = await this.api.web.save({ jobId: this.jobId, ids: list, dest: this.destArg(), subfolder: $('#webSub').checked });
    if (!r.ok) { toast(webErrorText(r.error), true); return; }
    let msg = t('webSavedN').replace('{n}', r.saved.length);
    if (r.dups.length) msg += ' · ' + t('webDupSkipped').replace('{n}', r.dups.length);
    if (r.failed.length) msg += ' · ' + t('webFailedN').replace('{n}', r.failed.length);
    toast(msg, !r.saved.length && r.failed.length > 0, 5000);
    this.status(msg + ' → ' + r.dir);
    if (r.saved.length && this.onImported) this.onImported(r.dir);
  }

  // ------------------------------- lote -------------------------------
  batchUrls() {
    if (this.mode === 'sequence') {
      $('[data-body="batch"]').querySelectorAll('.num-only').forEach((e) => e.classList.toggle('off', $('#seqType').value !== 'num'));
      return buildSequence($('#seqUrl').value, { type: $('#seqType').value, from: $('#seqFrom').value, to: $('#seqTo').value, step: $('#seqStep').value, pad: $('#seqPad').value });
    }
    const urls = parseList($('#batchText').value);
    return urls.length > BATCH_MAX ? { urls: urls.slice(0, BATCH_MAX), error: 'TRUNC', count: urls.length } : { urls, error: null };
  }
  updateBatchPreview() {
    const r = this.batchUrls(); const el = $('#batchPreview');
    if (r.error === 'NO_N') el.textContent = t('seqNeedN');
    else if (r.error === 'BAD_URL') el.textContent = t('webErrUrl');
    else if (r.error === 'BAD_RANGE') el.textContent = t('seqBadRange');
    else if (r.error === 'TOO_MANY') el.textContent = t('seqTooMany').replace('{n}', r.count).replace('{max}', BATCH_MAX);
    else if (!r.urls.length) el.textContent = t('batchNoLinks');
    else {
      const show = r.urls.length <= 3 ? r.urls.join('  ·  ') : `${r.urls[0]}  ·  ${r.urls[1]}  …  ${r.urls[r.urls.length - 1]}`;
      el.textContent = t('batchCount').replace('{n}', r.urls.length) + (r.error === 'TRUNC' ? ' ' + t('batchTrunc').replace('{max}', BATCH_MAX) : '') + ' — ' + show;
    }
    el.classList.toggle('err-text', !!r.error && r.error !== 'TRUNC');
    $('#batchStart').disabled = this.batchRunning || !r.urls.length || !this.hasDest();
  }
  async startBatch() {
    const r = this.batchUrls(); if (!r.urls.length) return;
    if (r.urls.length > BIG_BATCH && !confirm(t('batchBigConfirm').replace('{n}', r.urls.length))) return;
    this.savePrefs();
    const res = await this.api.web.batchStart({ urls: r.urls, dest: this.destArg(), options: { render: $('#webRender').checked, subfolder: $('#webSub').checked, naming: $('#batchNaming').value, mode: this.mode } });
    if (!res.ok) { toast(webErrorText(res.error), true); return; }
    $('#batchResume').classList.add('hidden');
    this.beginBatchUi(r.urls.map((url) => ({ url, status: 'queued' })), res.dest);
  }
  beginBatchUi(entries, dest) {
    this.batchRunning = true; this.lastBatchDest = dest; this.entries = entries; this.batchT0 = performance.now();
    $('#batchStart').disabled = true; $('#batchCancel').classList.remove('hidden'); $('#batchOpen').classList.remove('hidden');
    $('#batchFails').classList.add('hidden');
    const tb = $('#batchTable tbody'); tb.textContent = '';
    this.rows = entries.map((e, i) => { const tr = document.createElement('tr'); tr.innerHTML = `<td>${i + 1}</td><td class="url" title="${escapeHtml(e.url)}">${escapeHtml(e.url)}</td><td></td><td></td><td></td>`; tb.appendChild(tr); return tr; });
    entries.forEach((e, i) => this.renderRow(i, e));
    $('#batchTable').classList.remove('hidden');
    this.updateBatchProgress();
  }
  renderRow(i, e) {
    const tr = this.rows && this.rows[i]; if (!tr) return;
    this.entries[i] = e;
    tr.className = 'st-' + e.status;
    const st = { queued: t('stQueued'), running: t('stRunning'), done: e.partial ? t('stPartial') : t('stDone'), failed: t('stFailed') + ': ' + webErrorText(e.error, e.error), cancelled: t('cancelled') }[e.status] || e.status;
    tr.children[2].textContent = st; tr.children[2].title = st;
    tr.children[3].textContent = e.found != null ? e.found : '';
    tr.children[4].textContent = e.saved != null ? e.saved + (e.dups ? ` (+${e.dups} ${t('dupShort')})` : '') : '';
  }
  updateBatchProgress() {
    const n = this.entries.length, done = this.entries.filter((e) => e.status === 'done' || e.status === 'failed').length;
    const saved = this.entries.reduce((a, e) => a + (e.saved || 0), 0);
    setProgress($('#batchBar'), n ? done / n : 0);
    const el = (performance.now() - this.batchT0) / 1000;
    $('#batchStatus').textContent = t('batchProgress').replace('{d}', done).replace('{n}', n).replace('{s}', saved) + (done && done < n ? ' · ' + t('etaShort') + ' ' + Math.round(el / done * (n - done)) + ' s' : '');
  }
  onBatch(m) {
    if (m.type === 'start') { if (!this.batchRunning) this.checkResume(); return; }
    if (m.type === 'link') {
      if (!this.rows) return;
      this.renderRow(m.index, { ...m.entry });
      if (m.entry.status === 'running') { const tr = this.rows[m.index]; if (tr && $('#webDlg').contains(tr)) tr.scrollIntoView({ block: 'nearest' }); }
      this.updateBatchProgress();
      return;
    }
    if (m.type === 'done') {
      this.batchRunning = false;
      $('#batchCancel').classList.add('hidden'); this.updateBatchPreview(); this.updateBatchProgress();
      const tot = m.totals || { saved: 0, dups: 0 };
      let msg = (m.cancelled ? t('batchCancelled') : m.gaveUp ? t('batchGaveUp') : t('batchDone')) + ' ' + t('batchTotals').replace('{s}', tot.saved).replace('{d}', tot.dups).replace('{f}', m.failures.length);
      $('#batchStatus').textContent = msg; toast(msg, false, 6000);
      const box = $('#batchFails'), ol = box.querySelector('ol'); ol.textContent = '';
      for (const f of m.failures) { const li = document.createElement('li'); li.textContent = `#${f.n} ${f.url} — ${webErrorText(f.error, f.error)}`; ol.appendChild(li); }
      box.classList.toggle('hidden', !m.failures.length);
      if (m.cancelled) this.checkResume();
      if (tot.saved && this.onImported) this.onImported(m.dest);
    }
  }
  async checkResume() {
    const st = await this.api.web.batchState();
    if (st && st.running && !this.batchRunning) { this.beginBatchUi(st.entries, st.dest); return; }
    const pending = st && !st.running ? st.entries.filter((e) => e.status !== 'done' && e.status !== 'failed').length : 0;
    const show = !!(st && !st.running && pending && !this.batchRunning);
    $('#batchResume').classList.toggle('hidden', !show);
    if (show) $('#batchResumeText').textContent = t('batchResumeText').replace('{d}', st.done).replace('{n}', st.total).replace('{p}', pending);
  }
  async resume(retryFailed) {
    const st = await this.api.web.batchState();
    const r = await this.api.web.batchResume({ retryFailed });
    if (!r.ok) { toast(webErrorText(r.error), true); return; }
    $('#batchResume').classList.add('hidden');
    const entries = (st ? st.entries : []).map((e) => (e.status !== 'done' && (retryFailed || e.status !== 'failed') ? { ...e, status: 'queued' } : e));
    this.beginBatchUi(entries, r.dest);
  }
}
