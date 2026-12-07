// NyanGIF — apresentação de slides: um item por vez (no máximo dois <img> durante a transição),
// intervalo ajustável, aleatório, "esperar a animação terminar" e tela cheia.
import { $ } from './util.js';
import { t } from './i18n.js';

export class Slideshow {
  constructor(api, { onClose, getSettings, persist, toggleFullscreen }) {
    this.api = api; this.onClose = onClose; this.getSettings = getSettings; this.persist = persist; this.toggleFullscreen = toggleFullscreen;
    this.root = $('#slideshow'); this.imgs = [$('#ssA'), $('#ssB')]; this.cur = 0;
    this.list = []; this.order = []; this.pos = 0; this.playing = true; this.timer = 0; this.raf = 0; this.idleTimer = 0;
    $('#ssPrev').addEventListener('click', () => this.step(-1));
    $('#ssNext').addEventListener('click', () => this.step(1));
    $('#ssPlay').addEventListener('click', () => this.togglePlay());
    $('#ssClose').addEventListener('click', () => this.close());
    $('#ssFs').addEventListener('click', () => this.toggleFullscreen());
    $('#ssInterval').addEventListener('change', () => { this.savePrefs(); this.restartTimer(); });
    $('#ssWait').addEventListener('change', () => { this.savePrefs(); this.restartTimer(); });
    $('#ssShuffle').addEventListener('change', () => { this.savePrefs(); this.reshuffle(); });
    this.root.addEventListener('pointermove', () => this.wake());
    $('#ssStage').addEventListener('click', () => this.togglePlay());
    document.addEventListener('keydown', (e) => {
      if (!this.isOpen) return;
      const k = e.key; let h = true;
      if (k === 'ArrowRight' || k === 'PageDown') this.step(1);
      else if (k === 'ArrowLeft' || k === 'PageUp') this.step(-1);
      else if (k === ' ') this.togglePlay();
      else if (k === 'f' || k === 'F') this.toggleFullscreen();
      else h = false;
      if (h) { e.preventDefault(); e.stopPropagation(); this.wake(); }
    }, true);
  }
  get isOpen() { return !this.root.classList.contains('hidden'); }
  interval() { return Math.max(1, +$('#ssInterval').value || 4) * 1000; }
  savePrefs() { this.persist({ slideshow: { interval: +$('#ssInterval').value, wait: $('#ssWait').checked, shuffle: $('#ssShuffle').checked } }); }
  open(items, startIndex = 0) {
    this.list = items.filter((it) => it.valid);
    if (!this.list.length) return false;
    const pref = this.getSettings().slideshow || {};
    $('#ssInterval').value = String(pref.interval || 4); if (!$('#ssInterval').value) $('#ssInterval').value = '4';
    $('#ssWait').checked = !!pref.wait; $('#ssShuffle').checked = !!pref.shuffle;
    const start = Math.max(0, this.list.indexOf(items[startIndex]));
    this.buildOrder(start);
    this.root.classList.remove('hidden');
    this.playing = true; this.syncPlay();
    this.show(0);
    this.wake();
    return true;
  }
  buildOrder(start) {
    const idx = this.list.map((_, i) => i);
    if ($('#ssShuffle').checked) {
      for (let i = idx.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [idx[i], idx[j]] = [idx[j], idx[i]]; }
      const k = idx.indexOf(start); if (k > 0) [idx[0], idx[k]] = [idx[k], idx[0]];
      this.order = idx; this.pos = 0;
    } else { this.order = idx; this.pos = start; }
  }
  reshuffle() { const curItem = this.order[this.pos]; this.buildOrder(curItem); this.updateLabel(); }
  get item() { return this.list[this.order[this.pos]]; }
  updateLabel() { const it = this.item; $('#ssName').textContent = it ? it.name : ''; $('#ssPos').textContent = `${this.pos + 1} / ${this.order.length}`; }
  show(delta) {
    this.pos = (this.pos + delta + this.order.length) % this.order.length;
    const it = this.item; this.updateLabel();
    const next = this.imgs[1 - this.cur], prev = this.imgs[this.cur];
    const token = (this._tok = (this._tok || 0) + 1);
    next.onload = () => {
      if (token !== this._tok) return;
      next.classList.add('show'); prev.classList.remove('show');
      this.cur = 1 - this.cur;
      // libera a animação anterior depois da transição (só um item animado por vez)
      setTimeout(() => { if (token === this._tok && !prev.classList.contains('show')) prev.removeAttribute('src'); }, 500);
      this.restartTimer();
    };
    next.onerror = () => { if (token === this._tok) this.restartTimer(); };
    next.alt = it.name;
    next.src = this.api.gifUrl(it.path);
  }
  restartTimer() {
    clearTimeout(this.timer); cancelAnimationFrame(this.raf);
    const bar = $('#ssProg'); bar.style.width = '0%';
    if (!this.playing || !this.isOpen) return;
    let ms = this.interval();
    const it = this.item;
    if ($('#ssWait').checked && it && it.duration) ms = Math.max(ms, Math.ceil(ms / it.duration) * it.duration);
    const t0 = performance.now();
    const tick = () => { const f = Math.min(1, (performance.now() - t0) / ms); bar.style.width = (f * 100).toFixed(2) + '%'; if (f < 1 && this.playing && this.isOpen) this.raf = requestAnimationFrame(tick); };
    this.raf = requestAnimationFrame(tick);
    this.timer = setTimeout(() => this.show(1), ms);
    this.dueMs = ms;
  }
  step(d) { this.show(d); }
  togglePlay() { this.playing = !this.playing; this.syncPlay(); this.restartTimer(); }
  syncPlay() { const b = $('#ssPlay'); b.innerHTML = `<svg class="i"><use href="#i-${this.playing ? 'pause' : 'play'}"/></svg>`; b.title = this.playing ? t('pause') : t('play'); }
  wake() {
    this.root.classList.remove('idle'); clearTimeout(this.idleTimer);
    this.idleTimer = setTimeout(() => { if (this.isOpen) this.root.classList.add('idle'); }, 2500);
  }
  close() {
    if (!this.isOpen) return;
    clearTimeout(this.timer); cancelAnimationFrame(this.raf); clearTimeout(this.idleTimer); this._tok++;
    for (const im of this.imgs) { im.classList.remove('show'); im.removeAttribute('src'); im.onload = im.onerror = null; }
    this.root.classList.add('hidden'); this.root.classList.remove('idle');
    if (this.onClose) this.onClose(this.item);
  }
}
