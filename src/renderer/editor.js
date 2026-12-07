// NyanGIF — "Exportar editado": recorte, intervalo, velocidade/modo, escala, paleta, quadros repetidos e legenda,
// codificado num worker como GIF (gifenc) ou WebP animado (libwebp/WASM).
import { $, toast } from './util.js';
import { t } from './i18n.js';
import { encodeAnimation } from './media.js';
import { drawCaption } from './caption.js';
import { openSheet, closeSheet, setProgress, showFormatRows, baseName } from './ui.js';
import { log, errInfo } from './log.js';

export function playbackOrder(from, to, mode) {
  const fw = []; for (let i = from; i <= to; i++) fw.push(i);
  if (mode === 'reverse') return fw.reverse();
  if (mode === 'pingpong') { const back = fw.slice(1, -1).reverse(); return fw.concat(back); }
  return fw;
}

export class ExportDialog {
  constructor(api, { getSettings, persist, onSaved }) {
    this.api = api; this.getSettings = getSettings; this.persist = persist; this.onSaved = onSaved;
    this.busy = false; this.cancelled = false;
    const upd = () => { this.syncLabels(); this.schedulePreview(); };
    for (const id of ['#edFormat', '#edScale', '#edColors', '#edQuality', '#edText', '#edFont', '#edSize', '#edColor', '#edOutlineColor', '#edOutline', '#edPos', '#edFrom', '#edTo', '#edApplyMode', '#edApplyCrop', '#edLossy', '#edLossless', '#edDedupe']) {
      $(id).addEventListener('input', upd); $(id).addEventListener('change', upd);
    }
    $('#edGo').addEventListener('click', () => this.go());
    $('#edCancel').addEventListener('click', () => { this.cancelled = true; });
  }
  get v() { return this.viewer; }
  caption() {
    return { text: $('#edText').value, font: $('#edFont').value, size: +$('#edSize').value, color: $('#edColor').value, outlineColor: $('#edOutlineColor').value, outline: +$('#edOutline').value, position: $('#edPos').value };
  }
  open(viewer) {
    this.viewer = viewer;
    const v = viewer, n = v.n;
    const saved = (this.getSettings().editOptions) || {};
    $('#edFormat').value = /\.webp$/i.test(v.item.name) ? 'webp' : (saved.format || 'gif');
    const [lo, hi] = v.loopA != null || v.loopB != null ? v.range() : v.frameRange();
    for (const id of ['#edFrom', '#edTo']) $(id).max = n;
    $('#edFrom').value = lo + 1; $('#edTo').value = hi + 1;
    $('#edScale').value = 100;
    if (saved.caption) { const c = saved.caption; $('#edFont').value = c.font || $('#edFont').value; $('#edSize').value = c.size || 10; $('#edColor').value = c.color || '#ffffff'; $('#edOutlineColor').value = c.outlineColor || '#000000'; $('#edOutline').value = c.outline == null ? 3 : c.outline; $('#edPos').value = c.position || 'bottom'; }
    $('#edText').value = '';
    $('#edApplyCrop').checked = !!v.crop; $('#edApplyCrop').disabled = !v.crop;
    $('#edApplyMode').checked = true;
    this.syncLabels();
    setProgress($('#edProgress'), null); $('#edGo').disabled = false; $('#edCancel').classList.add('hidden');
    openSheet('editDlg', () => { if (this.busy) { this.cancelled = true; return false; } return true; });
    this.schedulePreview();
  }
  params() {
    const v = this.v;
    const n = v.n;
    let from = Math.max(1, Math.min(n, +$('#edFrom').value || 1)) - 1, to = Math.max(1, Math.min(n, +$('#edTo').value || n)) - 1;
    if (from > to) [from, to] = [to, from];
    const crop = $('#edApplyCrop').checked && v.crop ? v.cropRect() : { x: 0, y: 0, w: v.w, h: v.h };
    const scale = (+$('#edScale').value || 100) / 100;
    const applyMode = $('#edApplyMode').checked;
    const order = playbackOrder(from, to, applyMode ? v.mode : 'forward');
    return {
      format: $('#edFormat').value, from, to, crop, scale, order, speed: applyMode ? v.speed : 1,
      outW: Math.max(1, Math.round(crop.w * scale)), outH: Math.max(1, Math.round(crop.h * scale)),
      colors: +$('#edColors').value, lossy: $('#edLossy').checked, quality: +$('#edQuality').value, lossless: $('#edLossless').checked,
      dedupe: $('#edDedupe').checked, caption: this.caption(),
    };
  }
  syncLabels() {
    const fmt = $('#edFormat').value;
    showFormatRows($('#editDlg'), fmt);
    $('#edScaleOut').textContent = $('#edScale').value + '%';
    $('#edColorsOut').textContent = $('#edColors').value;
    $('#edQualityOut').textContent = $('#edQuality').value;
    $('#edSizeOut').textContent = $('#edSize').value + '%';
    if (!this.v) return;
    const p = this.params();
    $('#edSummary').textContent = t('edSummary').replace('{w}', p.outW).replace('{h}', p.outH).replace('{n}', p.order.length).replace('{fmt}', fmt === 'webp' ? 'WebP' : 'GIF');
  }
  schedulePreview() { cancelAnimationFrame(this._pv); this._pv = requestAnimationFrame(() => this.preview()); }
  async preview() {
    if (!this.v || this.v.n < 1) return;
    const p = this.params();
    try {
      const f = await this.v.getFrame(Math.min(this.v.n - 1, Math.max(p.from, Math.min(p.to, this.v.idx))));
      const c = $('#edPreview'); c.width = p.outW; c.height = p.outH;
      const x = c.getContext('2d'); x.clearRect(0, 0, p.outW, p.outH);
      x.imageSmoothingQuality = 'high';
      x.drawImage(f.bitmap, p.crop.x, p.crop.y, p.crop.w, p.crop.h, 0, 0, p.outW, p.outH);
      drawCaption(x, p.outW, p.outH, p.caption);
    } catch {}
  }
  async go() {
    if (this.busy || !this.v) return;
    const v = this.v, p = this.params(), item = v.item;
    const ext = p.format === 'webp' ? 'webp' : 'gif';
    const target = await this.api.saveTarget({ defaultName: `${baseName(item.name)}_edit.${ext}`, filters: [{ name: ext.toUpperCase(), extensions: [ext] }] });
    if (!target.ok) return;
    this.persist({ editOptions: { format: p.format, caption: { ...p.caption, text: '' } } });
    this.busy = true; this.cancelled = false;
    $('#edGo').disabled = true; $('#edCancel').classList.remove('hidden'); setProgress($('#edProgress'), 0);
    const t0 = performance.now();
    try {
      const { bytes, info } = await encodeAnimation({
        api: this.api, format: p.format, outW: p.outW, outH: p.outH, crop: p.crop, caption: p.caption,
        colors: p.colors, lossy: p.lossy, quality: p.quality, lossless: p.lossless, dedupe: p.dedupe,
        count: p.order.length,
        getFrame: async (k) => { const f = await v.getFrame(p.order[k]); return { bitmap: await createImageBitmap(f.bitmap), dur: f.dur / p.speed }; },
        onProgress: (d, total) => setProgress($('#edProgress'), d / total),
        isCancelled: () => this.cancelled,
      });
      const r = await this.api.writeOut(target.path, bytes);
      if (!r.ok) throw new Error(r.error);
      log('info', `exportar editado: ${p.format} ${info.w}×${info.h}, ${info.written} quadros (${info.dropped} repetidos removidos), ${bytes.length} bytes em ${Math.round(performance.now() - t0)} ms -> ${target.path}`);
      toast(t('exportOk') + ': ' + target.path + (info.dropped ? ' · ' + t('dupFramesRemoved').replace('{n}', info.dropped) : ''), false, 5000);
      this.busy = false; closeSheet('editDlg');
      if (this.onSaved) this.onSaved(target.path);
    } catch (e) {
      if (e && e.message === 'CANCELADO') toast(t('cancelled'));
      else { const ei = errInfo(e); log('error', 'exportar editado falhou: ' + ei.msg, ei.stack); toast(t('exportFail') + ': ' + (e.message === 'MEMORIA_WEBP' ? t('webpTooBig') : e.message), true, 6000); }
    } finally {
      this.busy = false; $('#edGo').disabled = false; $('#edCancel').classList.add('hidden'); setProgress($('#edProgress'), null);
    }
  }
}
