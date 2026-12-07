import { $, fmtSize, sleep, toast, mimeOf, isTyping } from './util.js';
import { t, fmtSpeed } from './i18n.js';
import { openFrameSource, probeNative } from './framesource.js';
import { log, errInfo } from './log.js';

const SPEEDS = [0.25, 0.5, 0.75, 1, 1.5, 2, 3, 4];
const FRAME_BUDGET = 320 * 1024 * 1024;
const MIN_SCALE = 0.02, MAX_SCALE = 40;

export class Viewer {
  constructor(api, { onClose, onFav, isFav, onEscape, getRating, onRate, onTrash, onAi, onExportEdited }) {
    this.api = api; this.onClose = onClose; this.onFav = onFav; this.isFav = isFav; this.onEscape = onEscape;
    this.getRating = getRating; this.onRate = onRate; this.onTrash = onTrash; this.onAi = onAi; this.onExportEdited = onExportEdited;
    this.mode = 'forward'; this.ppDir = 1; this.loopA = null; this.loopB = null;
    this.root = $('#viewer'); this.stage = $('#vStage'); this.canvas = $('#vCanvas'); this.ctx = this.canvas.getContext('2d', { willReadFrequently: true });
    this.slider = $('#vSlider'); this.counter = $('#vCounter'); this.playBtn = $('#vPlay');
    this.list = []; this.index = 0; this.token = 0;
    this.source = null; this.cache = new Map(); this.pending = new Map(); this.maxCache = 16;
    this.n = 0; this.w = 0; this.h = 0; this.idx = 0; this.playing = false; this.runId = 0; this.showSeq = 0;
    this.speed = 1; this.fit = true; this.scale = 1; this.tx = 0; this.ty = 0; this.fullscreen = false;
    this.isOpen = false; this.idleTimer = 0;
    this.cropping = false; this.crop = null;
    this.bind();
  }

  bind() {
    const on = (id, fn) => $(id).addEventListener('click', fn);
    on('#vClose', () => this.close());
    on('#vReveal', () => this.api.reveal(this.item.path));
    on('#vFav', () => this.onFav && this.onFav(this.item));
    on('#vPrevGif', () => this.go(-1)); on('#vNextGif', () => this.go(1));
    on('#vPlay', () => this.togglePlay());
    on('#vFrameBack', () => this.step(-1)); on('#vFrameFwd', () => this.step(1));
    on('#vSlower', () => this.changeSpeed(-1)); on('#vFaster', () => this.changeSpeed(1));
    on('#vSpeed', () => this.setSpeed(1));
    on('#vZoomOut', () => this.zoomBy(1 / 1.25)); on('#vZoomIn', () => this.zoomBy(1.25));
    on('#vZoomLabel', () => this.setFit()); on('#vFit', () => this.setFit()); on('#v100', () => this.setScale100());
    on('#vFs', () => this.toggleFullscreen());
    on('#vExport', () => this.exportFrame());
    on('#vExtract', () => this.extractFrames());
    on('#vExportEdit', () => this.exportEdited());
    on('#vToWebp', () => this.convert('webp'));
    on('#vToMp4', () => this.convert('mp4'));
    on('#vCrop', () => this.toggleCrop());
    on('#vMode', () => this.cycleMode());
    on('#vLoopA', () => this.setLoopPoint('a'));
    on('#vLoopB', () => this.setLoopPoint('b'));
    on('#vLoopClear', () => this.clearLoop());
    on('#vCopy', () => this.copyFile());
    on('#vCopyFrame', () => this.copyFrame());
    on('#vTrash', () => this.trash());
    on('#vAi', () => this.onAi && this.item && this.onAi(this.item));
    const stars = $('#vRating');
    for (let k = 1; k <= 5; k++) {
      const b = document.createElement('button'); b.type = 'button'; b.textContent = '★'; b.dataset.v = k;
      b.setAttribute('role', 'radio');
      b.addEventListener('click', () => { if (!this.item || !this.onRate) return; const cur = this.getRating ? this.getRating(this.item) : 0; this.onRate(this.item, cur === k ? 0 : k); this.syncRating(); });
      stars.appendChild(b);
    }
    this.slider.addEventListener('input', () => this.seek(+this.slider.value));
    new ResizeObserver(() => { if (this.isOpen) { this.applyFit(); this.syncCropBox(); } }).observe(this.stage);
    this.stage.addEventListener('wheel', (e) => {
      e.preventDefault();
      const r = this.stage.getBoundingClientRect();
      this.zoomAt(this.scale * Math.exp(-e.deltaY * 0.0016), e.clientX - r.left, e.clientY - r.top);
      this.syncCropBox();
    }, { passive: false });
    let drag = null;
    this.stage.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || e.target.closest('.side-nav')) return;
      const r = this.stage.getBoundingClientRect();
      const sx = e.clientX - r.left, sy = e.clientY - r.top;
      if (this.cropping) { this._cropDrag = { x0: sx, y0: sy, x1: sx, y1: sy }; this.applyCropDrag(); return; }
      drag = { x: e.clientX, y: e.clientY, tx: this.tx, ty: this.ty };
      this.stage.setPointerCapture(e.pointerId); this.stage.classList.add('dragging');
    });
    this.stage.addEventListener('pointermove', (e) => {
      if (this._cropDrag) {
        const r = this.stage.getBoundingClientRect();
        this._cropDrag.x1 = e.clientX - r.left; this._cropDrag.y1 = e.clientY - r.top;
        this.applyCropDrag(); return;
      }
      if (!drag) return;
      this.fit = false; this.tx = drag.tx + e.clientX - drag.x; this.ty = drag.ty + e.clientY - drag.y; this.applyTransform(); this.syncCropBox();
    });
    const end = () => { drag = null; this._cropDrag = null; this.stage.classList.remove('dragging'); };
    this.stage.addEventListener('pointerup', end); this.stage.addEventListener('pointercancel', end);
    this.stage.addEventListener('dblclick', (e) => { if (e.target.closest('.side-nav') || this.cropping) return; this.fit || Math.abs(this.scale - 1) > 0.01 ? this.setScale100(e) : this.setFit(); });
    let lastPt = { x: -1, y: -1 };
    this.root.addEventListener('pointermove', (e) => {
      if (Math.abs(e.clientX - lastPt.x) + Math.abs(e.clientY - lastPt.y) < 2) return;
      lastPt = { x: e.clientX, y: e.clientY }; this.wake();
    });
    document.addEventListener('keydown', (e) => this.onKey(e), true);
    this.api.onFullscreenChange((v) => this.setFullscreenState(v));
  }

  async open(list, index) {
    this.list = list; this.isOpen = true;
    this.root.classList.remove('hidden');
    this.fullscreen = await this.api.isFullscreen(); this.setFullscreenState(this.fullscreen);
    await this.load(index);
  }
  close() {
    if (!this.isOpen) return;
    this.isOpen = false; this.token++; this.stopPlayback(); this.cleanup();
    this.cropping = false; $('#vCropBox').classList.add('hidden'); $('#cropLabs').classList.add('hidden');
    this.root.classList.add('hidden'); this.root.classList.remove('idle');
    if (this.fullscreen) this.api.setFullscreen(false);
    this.onClose(this.index);
  }
  get item() { return this.list[this.index]; }
  go(d) {
    const valid = (i) => this.list[i] && this.list[i].valid;
    let i = this.index + d;
    while (i >= 0 && i < this.list.length && !valid(i)) i += d;
    if (i < 0 || i >= this.list.length) return;
    this.load(i);
  }

  cleanup() {
    this.cache.forEach((e) => e.bitmap.close()); this.cache.clear(); this.pending.clear();
    if (this.source) { try { this.source.close(); } catch {} this.source = null; }
    this.n = 0;
  }

  async load(index) {
    const token = ++this.token;
    this.stopPlayback(); this.cleanup();
    this.index = index; this.idx = 0; this.crop = null; this.cropping = false;
    this.loopA = null; this.loopB = null; this.ppDir = 1;
    $('#vCropBox').classList.add('hidden'); $('#cropLabs').classList.add('hidden');
    const item = this.item;
    $('#vName').textContent = item.name;
    $('#vMeta').textContent = `${item.w}×${item.h} px · ${fmtSize(item.size)}` + (item.duration ? ` · ${(item.duration / 1000).toFixed(2)}s` : '');
    $('#vPos').textContent = `${index + 1} / ${this.list.length}`;
    $('#vPrevGif').disabled = !this.hasValid(-1); $('#vNextGif').disabled = !this.hasValid(1);
    this.syncFavBtn(); this.syncRating();
    this.canvas.style.visibility = 'hidden';
    this.msg(t('loadingGif'));
    this.updateUi();
    const t0 = performance.now();
    try {
      const src = await openFrameSource(this.api, item.path, {
        onFallback: (e, from, to) => { const ei = errInfo(e); log('warn', `visualizador: decodificador "${from}" falhou em "${item.path}", usando "${to}" — ${ei.msg}`, ei.stack); },
      });
      if (token !== this.token) { src.close(); return; }
      this.source = src;
      this.n = src.n;
      const first = await this.getFrame(0);
      if (token !== this.token) return;
      this.w = first.bitmap.width; this.h = first.bitmap.height;
      this.canvas.width = this.w; this.canvas.height = this.h;
      this.maxCache = Math.max(12, Math.floor(FRAME_BUDGET / (this.w * this.h * 4)));
      this.slider.max = Math.max(0, this.n - 1);
      $('#cropStart').value = 1; $('#cropEnd').value = this.n; $('#cropEnd').max = this.n; $('#cropStart').max = this.n;
      this.msg('');
      this.fit = true; this.applyFit();
      this.canvas.style.visibility = 'visible';
      await this.show(0);
      if (token !== this.token) return;
      this.updateUi();
      this.syncLoopUi(); this.syncModeUi();
      if (this.n > 1) this.play();
      if (src.kind !== 'native' && /\.gif$/i.test(item.path)) setTimeout(() => probeNative(this.api, item.path, log), 2500);
    } catch (err) {
      if (token !== this.token) return;
      const ei = errInfo(err);
      log('error', `visualizador: falha ao abrir "${item.path}" após ${Math.round(performance.now() - t0)} ms — ${ei.msg}`, ei.stack);
      this.cleanup();
      this.n = 0; this.updateUi();
      this.msg(t('openFail'));
      toast(t('openFailToast').replace('{name}', item.name), true, 7000);
    }
  }
  hasValid(d) { for (let i = this.index + d; i >= 0 && i < this.list.length; i += d) if (this.list[i].valid) return true; return false; }
  msg(txt) { const m = $('#vMsg'); m.textContent = txt; m.classList.toggle('hidden', !txt); }
  syncFavBtn() { $('#vFav').classList.toggle('on', !!(this.isFav && this.item && this.isFav(this.item))); }
  syncRating() {
    const r = this.item && this.getRating ? this.getRating(this.item) : 0;
    $('#vRating').querySelectorAll('button').forEach((b) => { const on = +b.dataset.v <= r; b.classList.toggle('on', on); b.setAttribute('aria-checked', String(+b.dataset.v === r)); b.title = t('rateN').replace('{n}', b.dataset.v); });
  }

  // ---- modo de reprodução (normal / reverso / vai-e-volta) e intervalo A–B ----
  range() {
    const last = Math.max(0, this.n - 1);
    let lo = this.loopA == null ? 0 : this.loopA, hi = this.loopB == null ? last : this.loopB;
    lo = Math.max(0, Math.min(last, lo)); hi = Math.max(0, Math.min(last, hi));
    return lo <= hi ? [lo, hi] : [hi, lo];
  }
  nextIndex(i, peek = false) {
    const [lo, hi] = this.range();
    if (hi <= lo) return lo;
    if (i < lo || i > hi) return this.mode === 'reverse' ? hi : lo;
    if (this.mode === 'forward') return i >= hi ? lo : i + 1;
    if (this.mode === 'reverse') return i <= lo ? hi : i - 1;
    let dir = this.ppDir, n = i + dir;
    if (n > hi) { dir = -1; n = hi - 1; } else if (n < lo) { dir = 1; n = lo + 1; }
    if (!peek) this.ppDir = dir;
    return Math.max(lo, Math.min(hi, n));
  }
  cycleMode() {
    const order = ['forward', 'reverse', 'pingpong'];
    this.setMode(order[(order.indexOf(this.mode) + 1) % order.length]);
  }
  setMode(m) {
    this.mode = ['forward', 'reverse', 'pingpong'].includes(m) ? m : 'forward'; this.ppDir = this.mode === 'reverse' ? -1 : 1;
    this.syncModeUi();
  }
  syncModeUi() {
    const b = $('#vMode');
    b.textContent = this.mode === 'reverse' ? '←' : this.mode === 'pingpong' ? '⇄' : '→';
    b.title = (this.mode === 'reverse' ? t('modeReverse') : this.mode === 'pingpong' ? t('modePingPong') : t('modeForward')) + ' (R)';
    b.classList.toggle('loop-on', this.mode !== 'forward');
  }
  setLoopPoint(which) {
    if (this.n < 2) return;
    if (which === 'a') { this.loopA = this.idx; if (this.loopB != null && this.loopB < this.loopA) this.loopB = null; }
    else { this.loopB = this.idx; if (this.loopA != null && this.loopA > this.loopB) this.loopA = null; }
    this.syncLoopUi();
    toast(t('loopSet').replace('{a}', (this.range()[0] + 1)).replace('{b}', (this.range()[1] + 1)));
  }
  clearLoop() { this.loopA = null; this.loopB = null; this.syncLoopUi(); }
  syncLoopUi() {
    const has = this.loopA != null || this.loopB != null;
    $('#vLoopA').classList.toggle('on', this.loopA != null); $('#vLoopB').classList.toggle('on', this.loopB != null);
    $('#vLoopA').title = t('loopA') + ' (A)'; $('#vLoopB').title = t('loopB') + ' (B)'; $('#vLoopClear').title = t('loopClear') + ' (X)';
    $('#vLoopClear').classList.toggle('hidden', !has);
    const band = $('#vRangeBand');
    if (!has || this.n < 2) { band.classList.add('hidden'); return; }
    const [lo, hi] = this.range(), last = this.n - 1;
    band.classList.remove('hidden');
    // o polegar do slider nativo tem ~16 px: alinha a faixa com o centro dele
    const thumb = 8, w = this.slider.clientWidth || 1;
    const x = (i) => thumb + (w - 2 * thumb) * (i / last);
    band.style.left = (x(lo) - 4) + 'px'; band.style.width = Math.max(8, x(hi) - x(lo) + 8) + 'px';
  }

  async frameToPng(i) {
    const f = await this.getFrame(i);
    const c = document.createElement('canvas'); c.width = f.bitmap.width; c.height = f.bitmap.height;
    c.getContext('2d').drawImage(f.bitmap, 0, 0);
    const blob = await new Promise((res) => c.toBlob(res, 'image/png'));
    return new Uint8Array(await blob.arrayBuffer());
  }
  async copyFrame() {
    if (this.n < 1) return;
    this.pause();
    try {
      const r = await this.api.copyImageToClipboard(await this.frameToPng(this.idx));
      if (r && r.ok) toast(t('frameCopied').replace('{n}', this.idx + 1)); else toast(t('copyFail') + (r && r.error ? ': ' + r.error : ''), true);
    } catch (e) { toast(t('copyFail') + ': ' + (e.message || e), true); }
  }
  async copyFile() {
    if (!this.item) return;
    const r = await this.api.copyFilesToClipboard([this.item.path]);
    if (r && r.ok) toast(t('fileCopied')); else toast(t('copyFail') + (r && r.error ? ': ' + r.error : ''), true);
  }
  async trash() {
    if (!this.item || !this.onTrash) return;
    const item = this.item;
    const ok = await this.onTrash([item]);
    if (!ok) return;
    // remove da lista do visualizador e segue para o próximo (ou fecha)
    this.list = this.list.filter((x) => x !== item);
    if (!this.list.length) { this.close(); return; }
    let i = Math.min(this.index, this.list.length - 1);
    while (i < this.list.length && !this.list[i].valid) i++;
    if (i >= this.list.length) { i = Math.min(this.index, this.list.length) - 1; while (i >= 0 && !this.list[i].valid) i--; }
    if (i < 0) { this.close(); return; }
    this.load(i);
  }

  async getFrame(i) {
    const hit = this.cache.get(i);
    if (hit) { this.cache.delete(i); this.cache.set(i, hit); return hit; }
    if (this.pending.has(i)) return this.pending.get(i);
    const src = this.source;
    if (!src) return Promise.reject(new Error('nenhum GIF aberto'));
    const p = (async () => {
      const entry = await src.getFrame(i);
      if (this.source !== src) { try { entry.bitmap.close(); } catch {} throw new Error('GIF trocado'); }
      {
        this.cache.set(i, entry);
        while (this.cache.size > this.maxCache) { const k = this.cache.keys().next().value; this.cache.get(k).bitmap.close(); this.cache.delete(k); }
      }
      return entry;
    })();
    this.pending.set(i, p);
    p.finally(() => this.pending.delete(i)).catch(() => {});
    return p;
  }

  async show(i) {
    const seq = ++this.showSeq, token = this.token;
    const f = await this.getFrame(i);
    if (seq !== this.showSeq || token !== this.token) return f;
    this.idx = i;
    this.ctx.clearRect(0, 0, this.w, this.h);
    this.ctx.drawImage(f.bitmap, 0, 0);
    this.slider.value = i;
    this.counter.textContent = `${t('frameOf')} ${i + 1} / ${this.n} · ${Math.round(f.dur)} ms`;
    if (this.n > 1) { let j = i; for (let k = 1; k <= 3; k++) { j = this.nextIndex(j, true); this.getFrame(j).catch(() => {}); } }
    return f;
  }

  play() {
    if (this.playing || this.n < 2) return;
    this.playing = true; this.updateUi();
    const run = ++this.runId, token = this.token;
    (async () => {
      let due = performance.now();
      while (this.playing && run === this.runId && token === this.token) {
        let f;
        try { f = await this.show(this.idx); } catch { return; }
        if (!(this.playing && run === this.runId && token === this.token)) return;
        due += f.dur / this.speed;
        const now = performance.now();
        if (due < now - 250) due = now;
        await sleep(Math.max(0, due - now));
        if (!(this.playing && run === this.runId && token === this.token)) return;
        this.idx = this.nextIndex(this.idx);
      }
    })();
  }
  stopPlayback() { this.playing = false; this.runId++; }
  pause() { this.stopPlayback(); this.updateUi(); }
  togglePlay() { if (this.n < 2) return; this.playing ? this.pause() : this.play(); }
  async step(d) { if (this.n < 2) return; this.pause(); await this.show((this.idx + d + this.n) % this.n); }
  async seek(i) { if (this.n < 1) return; this.pause(); await this.show(Math.max(0, Math.min(this.n - 1, i))); }
  setSpeed(s) { this.speed = s; $('#vSpeed').textContent = fmtSpeed(s); this.updateUi(); }
  changeSpeed(d) {
    let k = SPEEDS.indexOf(this.speed); if (k < 0) k = SPEEDS.indexOf(1);
    this.setSpeed(SPEEDS[Math.max(0, Math.min(SPEEDS.length - 1, k + d))]);
  }
  updateUi() {
    const multi = this.n > 1, has = this.n > 0;
    this.playBtn.innerHTML = `<svg class="i"><use href="#i-${this.playing ? 'pause' : 'play'}"/></svg>`;
    this.playBtn.title = this.playing ? t('pause') + ' (Espaço)' : t('play') + ' (Espaço)';
    for (const id of ['#vPlay', '#vFrameBack', '#vFrameFwd']) $(id).disabled = !multi;
    this.slider.disabled = !multi;
    for (const id of ['#vSlower', '#vFaster', '#vSpeed']) $(id).disabled = !multi;
    $('#vSlower').disabled = !multi || this.speed <= SPEEDS[0]; $('#vFaster').disabled = !multi || this.speed >= SPEEDS[SPEEDS.length - 1];
    for (const id of ['#vExport', '#vZoomIn', '#vZoomOut', '#vFit', '#v100', '#vZoomLabel', '#vExtract', '#vExportEdit', '#vToWebp', '#vToMp4', '#vCrop', '#vCopyFrame', '#vAi']) $(id).disabled = !has;
    for (const id of ['#vMode', '#vLoopA', '#vLoopB']) $(id).disabled = !multi;
    // WebP -> WebP não faz sentido; para trocar o formato de um WebP há "Exportar editado…" (GIF/WebP) e MP4
    $('#vToWebp').classList.toggle('hidden', !!(this.item && /\.webp$/i.test(this.item.name)));
    $('#vCopy').title = t('copyFile') + ' (Ctrl+C)'; $('#vTrash').title = t('moveToTrash') + ' (Delete)'; $('#vAi').title = t('aiTools');
    $('#vCopyFrame').title = t('copyFrame') + ' (Ctrl+Shift+C)';
    if (!has) this.counter.textContent = `${t('frameOf')} 0 / 0`;
  }

  stageSize() { return { w: this.stage.clientWidth, h: this.stage.clientHeight }; }
  fitScale() { const s = this.stageSize(); return Math.min(8, Math.max(0.01, Math.min((s.w - 24) / this.w, (s.h - 24) / this.h))); }
  applyFit() {
    if (!this.w) return;
    if (this.fit) { const s = this.stageSize(); this.scale = this.fitScale(); this.tx = (s.w - this.w * this.scale) / 2; this.ty = (s.h - this.h * this.scale) / 2; }
    this.applyTransform();
  }
  applyTransform() {
    this.canvas.style.transform = `translate(${this.tx}px, ${this.ty}px) scale(${this.scale})`;
    this.canvas.classList.toggle('pixelated', this.scale >= 3);
    $('#vZoomLabel').textContent = Math.round(this.scale * 100) + '%';
  }
  setFit() { this.fit = true; this.applyFit(); this.syncCropBox(); }
  zoomAt(ns, px, py) {
    ns = Math.max(MIN_SCALE, Math.min(MAX_SCALE, ns));
    this.tx = px - (px - this.tx) * (ns / this.scale); this.ty = py - (py - this.ty) * (ns / this.scale);
    this.scale = ns; this.fit = false; this.applyTransform();
  }
  zoomBy(f) { const s = this.stageSize(); this.zoomAt(this.scale * f, s.w / 2, s.h / 2); this.syncCropBox(); }
  setScale100(e) {
    const s = this.stageSize(); let px = s.w / 2, py = s.h / 2;
    if (e && e.clientX != null) { const r = this.stage.getBoundingClientRect(); px = e.clientX - r.left; py = e.clientY - r.top; }
    this.zoomAt(1, px, py); this.syncCropBox();
  }

  toggleFullscreen() { return this.api.setFullscreen(!this.fullscreen); }
  setFullscreenState(v) {
    this.fullscreen = v;
    this.root.classList.toggle('fullscreen', v);
    const b = $('#vFs');
    b.innerHTML = `<svg class="i"><use href="#i-${v ? 'fs-exit' : 'fs'}"/></svg><span>${v ? t('exitFullscreen') : t('fullscreen')}</span>`;
    this.wake();
  }
  wake() {
    this.root.classList.remove('idle');
    clearTimeout(this.idleTimer);
    if (this.fullscreen && this.isOpen) this.idleTimer = setTimeout(() => this.root.classList.add('idle'), 2600);
  }

  toggleCrop() {
    this.cropping = !this.cropping;
    $('#cropLabs').classList.toggle('hidden', !this.cropping);
    if (this.cropping) {
      this.pause();
      if (!this.crop) this.crop = { x: 0, y: 0, w: this.w, h: this.h };
    }
    this.syncCropBox();
  }
  applyCropDrag() {
    const d = this._cropDrag; if (!d) return;
    const toImg = (sx, sy) => ({
      x: Math.max(0, Math.min(this.w, (sx - this.tx) / this.scale)),
      y: Math.max(0, Math.min(this.h, (sy - this.ty) / this.scale)),
    });
    const a = toImg(d.x0, d.y0), b = toImg(d.x1, d.y1);
    this.crop = {
      x: Math.round(Math.min(a.x, b.x)), y: Math.round(Math.min(a.y, b.y)),
      w: Math.max(1, Math.round(Math.abs(a.x - b.x))), h: Math.max(1, Math.round(Math.abs(a.y - b.y))),
    };
    this.syncCropBox();
  }
  cropRect() {
    if (!this.crop) return { x: 0, y: 0, w: this.w, h: this.h };
    return {
      x: Math.max(0, Math.min(this.w - 1, this.crop.x)),
      y: Math.max(0, Math.min(this.h - 1, this.crop.y)),
      w: Math.max(1, Math.min(this.w - this.crop.x, this.crop.w)),
      h: Math.max(1, Math.min(this.h - this.crop.y, this.crop.h)),
    };
  }
  syncCropBox() {
    const box = $('#vCropBox');
    if (!this.cropping || !this.w) { box.classList.add('hidden'); return; }
    const c = this.cropRect();
    box.classList.remove('hidden');
    box.style.left = (this.tx + c.x * this.scale) + 'px';
    box.style.top = (this.ty + c.y * this.scale) + 'px';
    box.style.width = (c.w * this.scale) + 'px';
    box.style.height = (c.h * this.scale) + 'px';
  }

  async exportFrame() {
    if (this.n < 1) return;
    const i = this.idx;
    this.pause();
    try {
      const f = await this.getFrame(i);
      const c = document.createElement('canvas'); c.width = f.bitmap.width; c.height = f.bitmap.height;
      c.getContext('2d').drawImage(f.bitmap, 0, 0);
      const blob = await new Promise((res) => c.toBlob(res, 'image/png'));
      const base = this.item.name.replace(/\.(gif|webp|png)$/i, '');
      const r = await this.api.savePng(`${base}_quadro_${String(i + 1).padStart(3, '0')}.png`, await blob.arrayBuffer());
      if (r.ok) toast(t('frameOf') + ' ' + (i + 1) + ' ' + t('exportOk') + ': ' + r.path);
      else if (!r.canceled) toast(t('exportFail') + ': ' + r.error, true, 5000);
    } catch { toast(t('exportFail'), true); }
  }

  frameRange() {
    const a = Math.max(1, Math.min(this.n, +$('#cropStart').value || 1));
    const b = Math.max(1, Math.min(this.n, +$('#cropEnd').value || this.n));
    return [Math.min(a, b) - 1, Math.max(a, b) - 1];
  }

  async extractFrames() {
    if (this.n < 1) return;
    this.pause();
    const dir = await this.api.pickDir(t('extractFrames'));
    if (!dir) return;
    const base = this.item.name.replace(/\.(gif|webp|png)$/i, '');
    try {
      for (let i = 0; i < this.n; i++) {
        const f = await this.getFrame(i);
        const c = document.createElement('canvas'); c.width = f.bitmap.width; c.height = f.bitmap.height;
        c.getContext('2d').drawImage(f.bitmap, 0, 0);
        const blob = await new Promise((res) => c.toBlob(res, 'image/png'));
        const wr = await this.api.writeInDir(dir, `${base}_${String(i + 1).padStart(4, '0')}.png`, await blob.arrayBuffer());
        if (!wr.ok) throw new Error(wr.error);
      }
      toast(t('extractOk') + ' ' + dir);
    } catch (e) { toast(t('exportFail') + ': ' + (e.message || e), true); }
  }

  exportEdited() {
    if (this.n < 1) return;
    this.pause();
    if (this.onExportEdited) this.onExportEdited(this);
  }

  async convert(format) {
    const avail = await this.api.ffmpegAvailable();
    if (!avail) { toast(t('noFfmpeg'), true, 7000); return; }
    const ext = format === 'mp4' ? 'mp4' : 'webp';
    const defaultName = this.item.name.replace(/\.(gif|webp|png)$/i, '') + '.' + ext;
    // WebP animado: o ffmpeg não lê; os quadros saem do nosso decodificador (um por vez) e o ffmpeg só codifica
    if (format === 'mp4' && /\.webp$/i.test(this.item.name)) { await this.webpToMp4(defaultName); return; }
    const pick = await this.api.saveAs({ defaultName, filters: [{ name: ext.toUpperCase(), extensions: [ext] }] });
    if (!pick.ok) return;
    toast(t('saving'));
    const r = await this.api.convertMedia({ src: this.item.path, dest: pick.path, format });
    if (r.ok) toast(t('converted') + ' ' + r.path);
    else toast(t('exportFail') + ': ' + (r.error || ''), true, 6000);
  }

  async webpToMp4(defaultName) {
    this.pause();
    const target = await this.api.saveTarget({ defaultName, filters: [{ name: 'MP4', extensions: ['mp4'] }] });
    if (!target.ok) return;
    const item = this.item, n = this.n;
    const b = await this.api.framesBegin(target.path);
    if (!b.ok) { toast(t('exportFail') + ': ' + (b.error === 'NO_FFMPEG' ? t('noFfmpeg') : b.error), true, 7000); return; }
    const durs = []; let cancel = false;
    try {
      for (let i = 0; i < n; i++) {
        if (this.item !== item) { cancel = true; break; } // trocou de arquivo: abandona
        const f = await this.getFrame(i); durs.push(f.dur);
        await this.api.framesAdd(b.jobId, i, await this.frameToPng(i));
        if (i % 10 === 0) toast(t('saving') + ` ${i + 1}/${n}`);
      }
    } catch (e) { cancel = true; toast(t('exportFail') + ': ' + (e.message || e), true); }
    const r = await this.api.framesEnd(b.jobId, durs, cancel);
    if (r.ok) toast(t('converted') + ' ' + r.path);
    else if (r.error !== 'CANCELADO') toast(t('exportFail') + ': ' + (r.error || ''), true, 6000);
  }

  onKey(e) {
    if (!this.isOpen) return;
    if (document.querySelector('.sheet:not(.hidden)')) return; // um diálogo está por cima
    const k = e.key;
    const typing = isTyping(e.target);
    if ((e.ctrlKey || e.metaKey) && !typing && k.toLowerCase() === 'c') { e.preventDefault(); e.stopPropagation(); if (e.shiftKey) this.copyFrame(); else this.copyFile(); return; }
    if (e.ctrlKey && e.key.toLowerCase() !== 's') return;
    // Esc e F11 valem mesmo com o foco no slider, nos botões ou num campo de recorte.
    if (typing && k !== 'Escape' && k !== 'F11') return;
    let handled = true;
    switch (k) {
      case 'Escape': if (this.onEscape) this.onEscape(); else this.close(); break;
      case ' ': case 'k': this.togglePlay(); break;
      case 'ArrowLeft': this.step(-1); break;
      case 'ArrowRight': this.step(1); break;
      case 'Home': this.seek(0); break;
      case 'End': this.seek(this.n - 1); break;
      case 'ArrowUp': case 'PageUp': this.go(-1); break;
      case 'ArrowDown': case 'PageDown': this.go(1); break;
      case '[': this.changeSpeed(-1); break;
      case ']': this.changeSpeed(1); break;
      case '+': case '=': this.zoomBy(1.25); break;
      case '-': case '_': this.zoomBy(1 / 1.25); break;
      case '0': this.setFit(); break;
      case '1': this.setScale100(); break;
      case 'f': case 'F': case 'F11': this.toggleFullscreen(); break;
      case 's': case 'S': this.exportFrame(); break;
      case 'r': case 'R': this.cycleMode(); break;
      case 'a': case 'A': this.setLoopPoint('a'); break;
      case 'b': case 'B': this.setLoopPoint('b'); break;
      case 'x': case 'X': this.clearLoop(); break;
      case 'Delete': this.trash(); break;
      default: handled = false;
    }
    if (handled) { e.preventDefault(); e.stopPropagation(); }
    this.wake();
  }
}
