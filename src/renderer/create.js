// NyanGIF — "Criar": animação a partir de imagens, a partir de vídeo (ffmpeg) e junção de GIFs/WebPs.
import { $, toast, escapeHtml, fmtSize } from './util.js';
import { t } from './i18n.js';
import { encodeAnimation } from './media.js';
import { openFrameSource } from './framesource.js';
import { openSheet, closeSheet, setupTabs, setProgress, showFormatRows, baseName } from './ui.js';
import { log, errInfo } from './log.js';

const fileName = (p) => String(p).split(/[\\/]/).pop();

export class CreateUI {
  constructor(api, { getSelection, onSaved }) {
    this.api = api; this.getSelection = getSelection; this.onSaved = onSaved;
    this.images = []; this.video = null; this.merge = []; this.busy = false; this.cancelled = false;
    this.selectTab = setupTabs($('#createDlg'), 'tab', (v) => { this.tab = v; this.sync(); if (v === 'video') this.checkFfmpeg(); });
    $('#crPick').addEventListener('click', () => this.pickImages());
    $('#vdPick').addEventListener('click', () => this.pickVideo());
    $('#crFormat').addEventListener('change', () => this.sync());
    $('#crGo').addEventListener('click', () => this.go());
    $('#crCancel').addEventListener('click', () => { this.cancelled = true; if (this.tab === 'video') this.api.videoCancel(); });
    for (const id of ['#crList', '#mgList']) $(id).addEventListener('click', (e) => {
      const b = e.target.closest('button[data-act]'); if (!b) return;
      const list = id === '#crList' ? this.images : this.merge; const i = +b.dataset.i;
      if (b.dataset.act === 'up' && i > 0) [list[i - 1], list[i]] = [list[i], list[i - 1]];
      if (b.dataset.act === 'down' && i < list.length - 1) [list[i + 1], list[i]] = [list[i], list[i + 1]];
      if (b.dataset.act === 'rm') list.splice(i, 1);
      this.renderLists(); this.sync();
    });
    $('#vdFfmpeg').addEventListener('click', (e) => { const a = e.target.closest('a.ext'); if (a) { e.preventDefault(); this.api.openExternal(a.getAttribute('href')); } });
    api.onVideoProgress((p) => { if (this.busy && this.tab === 'video') { setProgress($('#crProgress'), p); $('#crStatus').textContent = t('converting') + ' ' + Math.round(p * 100) + '%'; } });
  }
  open(tab) {
    const sel = (this.getSelection && this.getSelection()) || [];
    if (sel.length >= 2) this.merge = sel.filter((it) => it.valid).map((it) => ({ path: it.path, name: it.name, w: it.w, h: it.h, frames: it.frames }));
    this.renderLists();
    setProgress($('#crProgress'), null); $('#crStatus').textContent = '';
    this.selectTab(tab || this.tab || 'images');
    openSheet('createDlg', () => { if (this.busy) { this.cancelled = true; if (this.tab === 'video') this.api.videoCancel(); return false; } return true; });
  }
  li(list, it, i) {
    return `<li><span class="fl-name" title="${escapeHtml(it.path)}">${escapeHtml(it.name)}</span><span class="muted small">${it.w ? `${it.w}×${it.h}` : ''}${it.frames > 1 ? ` · ${it.frames} ${t('framesShort')}` : ''}</span>
      <span class="fl-btns"><button type="button" class="ghost" data-act="up" data-i="${i}" title="${escapeHtml(t('moveUp'))}" ${i === 0 ? 'disabled' : ''}>↑</button><button type="button" class="ghost" data-act="down" data-i="${i}" title="${escapeHtml(t('moveDown'))}" ${i === list.length - 1 ? 'disabled' : ''}>↓</button><button type="button" class="ghost" data-act="rm" data-i="${i}" title="${escapeHtml(t('remove'))}">✕</button></span></li>`;
  }
  renderLists() {
    $('#crList').innerHTML = this.images.map((it, i) => this.li(this.images, it, i)).join('');
    $('#crCount').textContent = this.images.length ? t('nImages').replace('{n}', this.images.length) : '';
    $('#mgList').innerHTML = this.merge.map((it, i) => this.li(this.merge, it, i)).join('');
  }
  sync() {
    showFormatRows($('#createDlg'), $('#crFormat').value);
    const ok = this.tab === 'images' ? this.images.length >= 1 : this.tab === 'video' ? !!(this.video && this.ffmpeg) : this.merge.length >= 2;
    $('#crGo').disabled = this.busy || !ok;
  }
  async pickImages() {
    const list = await this.api.pickImages();
    for (const p of list) if (!this.images.some((x) => x.path === p)) this.images.push({ path: p, name: fileName(p) });
    this.renderLists(); this.sync();
    // dimensões (para mostrar e definir a proporção), sem bloquear
    for (const it of this.images) if (!it.w) { try { const b = await this.decodeFirst(it.path); it.w = b.width; it.h = b.height; b.close(); } catch { it.bad = true; } }
    const bad = this.images.filter((x) => x.bad);
    if (bad.length) toast(t('imagesSkipped').replace('{n}', bad.length) + ': ' + bad.map((x) => x.name).join(', '), true, 6000);
    this.images = this.images.filter((x) => !x.bad);
    this.renderLists(); this.sync();
  }
  async decodeFirst(p) {
    const r = await this.api.readFile(p);
    if (!r || !r.ok) throw new Error((r && r.error) || 'leitura');
    const bytes = r.data;
    const type = /\.png$/i.test(p) ? 'image/png' : /\.jpe?g$/i.test(p) ? 'image/jpeg' : /\.webp$/i.test(p) ? 'image/webp' : /\.bmp$/i.test(p) ? 'image/bmp' : 'image/gif';
    return createImageBitmap(new Blob([bytes], { type }));
  }
  async checkFfmpeg() {
    const r = await this.api.videoProbe('');
    this.ffmpeg = !(r && r.error === 'NO_FFMPEG');
    const note = $('#vdFfmpeg');
    note.classList.toggle('warn', !this.ffmpeg);
    note.innerHTML = this.ffmpeg ? escapeHtml(t('ffmpegFound')) : `${escapeHtml(t('ffmpegMissing'))} <a href="https://ffmpeg.org/download.html" class="ext">ffmpeg.org</a>`;
    $('#vdPick').disabled = !this.ffmpeg;
    this.sync();
  }
  async pickVideo() {
    const f = await this.api.videoPick(); if (!f) return;
    const p = await this.api.videoProbe(f);
    if (!p.ok) { toast(p.error === 'NO_VIDEO' ? t('noVideoStream') : p.error === 'NO_FFMPEG' ? t('ffmpegMissing') : p.error, true); return; }
    this.video = { path: f, name: fileName(f), ...p };
    $('#vdInfo').textContent = `${this.video.name} · ${p.w}×${p.h} · ${p.duration.toFixed(1)} s${p.fps ? ' · ' + p.fps + ' fps' : ''}`;
    $('#vdStart').max = Math.max(0, p.duration - 0.1); $('#vdDur').value = Math.min(5, p.duration || 5).toFixed(1);
    $('#vdWidth').value = Math.min(480, p.w);
    this.sync();
  }
  async go() {
    if (this.busy) return;
    const fmt = $('#crFormat').value, ext = fmt === 'webp' ? 'webp' : 'gif';
    const def = this.tab === 'video' && this.video ? baseName(this.video.name) : this.tab === 'merge' ? baseName(this.merge[0].name) + '_merge' : 'animacao';
    const target = await this.api.saveTarget({ defaultName: `${def}.${ext}`, filters: [{ name: ext.toUpperCase(), extensions: [ext] }] });
    if (!target.ok) return;
    this.busy = true; this.cancelled = false; this.sync();
    $('#crCancel').classList.remove('hidden'); setProgress($('#crProgress'), 0);
    const t0 = performance.now();
    try {
      let outPath;
      if (this.tab === 'video') outPath = await this.runVideo(target.path, fmt);
      else {
        const { bytes, info } = this.tab === 'images' ? await this.runImages(fmt) : await this.runMerge(fmt);
        const r = await this.api.writeOut(target.path, bytes);
        if (!r.ok) throw new Error(r.error);
        outPath = target.path;
        log('info', `criar (${this.tab}): ${fmt} ${info.w}×${info.h}, ${info.written} quadros, ${bytes.length} bytes, ${Math.round(performance.now() - t0)} ms`);
      }
      toast(t('exportOk') + ': ' + outPath, false, 5000);
      this.busy = false; closeSheet('createDlg');
      if (this.onSaved) this.onSaved(outPath);
    } catch (e) {
      if (e && e.message === 'CANCELADO') toast(t('cancelled'));
      else { const ei = errInfo(e); log('error', `criar (${this.tab}) falhou: ${ei.msg}`, ei.stack); toast(t('exportFail') + ': ' + (e.message === 'MEMORIA_WEBP' ? t('webpTooBig') : e.message), true, 7000); }
      $('#crStatus').textContent = '';
    } finally {
      this.busy = false; $('#crCancel').classList.add('hidden'); setProgress($('#crProgress'), null); this.sync();
    }
  }
  common(fmt) { return { api: this.api, format: fmt, colors: +$('#crColors').value || 256, quality: +$('#crQuality').value || 80, lossless: false, isCancelled: () => this.cancelled }; }
  async runImages(fmt) {
    const first = this.images[0];
    const maxW = Math.max(16, +$('#crWidth').value || 640);
    const outW = Math.min(maxW, first.w || maxW), outH = Math.max(1, Math.round(outW * ((first.h || outW) / (first.w || outW))));
    const delay = Math.max(20, +$('#crDelay').value || 200);
    return encodeAnimation({
      ...this.common(fmt), outW, outH, fit: 'contain', count: this.images.length,
      getFrame: async (i) => { $('#crStatus').textContent = `${i + 1} / ${this.images.length}`; return { bitmap: await this.decodeFirst(this.images[i].path), dur: delay }; },
      onProgress: (d, n) => setProgress($('#crProgress'), d / n),
    });
  }
  async runMerge(fmt) {
    const list = this.merge;
    const size = $('#mgSize').value === 'largest' ? list.reduce((a, it) => (it.w * it.h > a.w * a.h ? it : a), list[0]) : list[0];
    const estimate = list.reduce((a, it) => a + Math.max(1, it.frames || 1), 0);
    const api = this.api;
    // abre uma fonte por vez (memória: só um arquivo decodificado de cada vez)
    async function* frames() {
      for (const it of list) {
        const src = await openFrameSource(api, it.path);
        try { for (let i = 0; i < src.n; i++) yield await src.getFrame(i); }
        finally { src.close(); }
      }
    }
    return encodeAnimation({
      ...this.common(fmt), outW: size.w, outH: size.h, fit: 'contain', count: estimate, frames: frames(),
      onProgress: (d) => { setProgress($('#crProgress'), Math.min(1, d / estimate)); $('#crStatus').textContent = `${d} / ${estimate}`; },
    });
  }
  async runVideo(dest, fmt) {
    const v = this.video;
    const start = Math.max(0, +$('#vdStart').value || 0);
    const dur = Math.max(0.1, Math.min((v.duration || 9999) - start, +$('#vdDur').value || 5));
    $('#crStatus').textContent = t('converting');
    const r = await this.api.videoConvert({ src: v.path, dest, format: fmt, fps: +$('#vdFps').value, width: +$('#vdWidth').value, start, duration: dur, total: dur, colors: +$('#crColors').value, quality: +$('#crQuality').value });
    if (!r.ok) throw new Error(r.error === 'NO_FFMPEG' ? t('ffmpegMissing') : r.error);
    return r.path;
  }
}
