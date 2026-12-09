// Mosaico justificado com virtualização e animação somente dos GIFs visíveis.
import { fmtSize, fmtDuration } from './util.js';
import { t } from './i18n.js';
import { dominantFromRGBA } from './color.js';

const GAP = 6;
const THUMB_MAX = 360;
const THUMB_CACHE = 600;

export class Library {
  constructor({ scrollEl, canvasEl, api, onOpen, onFav, getRating, getColor, onColor }) {
    this.getRating = getRating || (() => 0); this.getColor = getColor || (() => null); this.onColor = onColor;
    this.scrollEl = scrollEl; this.canvasEl = canvasEl; this.api = api; this.onOpen = onOpen; this.onFav = onFav;
    this.items = [];
    this.rowHeight = 220;
    this.rows = [];
    this.rendered = new Map();
    this.thumbs = new Map();
    this.paused = false;
    this.rafPending = false;
    this.layoutWidth = 0;
    this.hoverOnly = false;
    this.hovered = null;
    this.favorites = new Set();
    this.selected = new Set();
    this.focused = 0;
    this.externalPause = false;

    this.io = new IntersectionObserver((entries) => this.onIntersect(entries), { root: scrollEl, rootMargin: '120px 0px 120px 0px', threshold: 0 });
    this.released = 0; this.trimTimer = 0;
    scrollEl.addEventListener('scroll', () => { this.schedule(); this.scheduleTrim(); }, { passive: true });
    this.ro = new ResizeObserver(() => this.onResize());
    this.ro.observe(scrollEl);
    document.addEventListener('visibilitychange', () => this.setPaused(document.hidden || this.externalPause));
    canvasEl.addEventListener('click', (e) => {
      const tEl = e.target.closest('.tile');
      if (!tEl || tEl.classList.contains('bad')) return;
      if (e.target.closest('.fav-btn')) return;
      const i = +tEl.dataset.i;
      if (e.ctrlKey || e.metaKey) { this.toggleSelect(i); return; }
      this.onOpen(i);
    });
    canvasEl.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { const tEl = e.target.closest('.tile'); if (tEl && !tEl.classList.contains('bad')) this.onOpen(+tEl.dataset.i); }
    });
    // foco por Tab/clique também define o item "atual" (atalhos Delete, Ctrl+C, 0–5, F5)
    canvasEl.addEventListener('focusin', (e) => {
      const tEl = e.target.closest && e.target.closest('.tile');
      if (tEl && tEl.dataset.i != null) this.focused = +tEl.dataset.i;
    });
    canvasEl.addEventListener('contextmenu', (e) => {
      const tEl = e.target.closest('.tile');
      if (tEl) { e.preventDefault(); this.focusIndex(+tEl.dataset.i); this.onContext && this.onContext(e, +tEl.dataset.i); }
    });
  }

  setFavorites(paths) {
    this.favorites = new Set(paths || []);
    for (const el of this.rendered.values()) this.syncFav(el);
  }
  setHoverOnly(v) {
    this.hoverOnly = !!v;
    for (const el of this.rendered.values()) {
      if (this.paused) continue;
      if (this.hoverOnly) {
        if (this.hovered === el && el._visible) this.activate(el); else this.deactivate(el);
      } else if (el._visible) this.activate(el); else this.deactivate(el);
    }
  }
  isFav(item) { return item && this.favorites.has(item.path); }
  syncFav(el) {
    if (!el || !el._item) return;
    el.classList.toggle('fav', this.isFav(el._item));
  }
  toggleSelect(i) {
    if (this.selected.has(i)) this.selected.delete(i); else this.selected.add(i);
    const el = this.rendered.get(i);
    if (el) el.classList.toggle('selected', this.selected.has(i));
  }
  clearSelect() {
    this.selected.clear();
    for (const el of this.rendered.values()) el.classList.remove('selected');
  }
  selectedItems() { return [...this.selected].map((i) => this.items[i]).filter(Boolean); }

  setItems(items, { keepScroll = false } = {}) {
    this.clearRendered();
    this.selected.clear();
    this.items = items;
    this.relayout(keepScroll ? this.anchor() : null);
    if (!keepScroll) this.scrollEl.scrollTop = 0;
    this.schedule();
  }
  setRowHeight(h) { this.rowHeight = h; this.relayout(this.anchor()); this.schedule(); }

  anchor() {
    const r = this.rowAt(this.scrollEl.scrollTop);
    return r >= 0 && this.rows[r] ? this.rows[r].items[0].i : 0;
  }

  ratio(it) { return it.valid && it.w && it.h ? it.w / it.h : 1; }

  computeRows(width) {
    const H = this.rowHeight, rows = [];
    const items = this.items;
    let cur = [], sum = 0, y = 0;
    const finalize = (list, sumAr, h) => {
      const gaps = GAP * (list.length - 1);
      const rowItems = []; let x = 0;
      const total = sumAr * h + gaps;
      for (let k = 0; k < list.length; k++) {
        const w = this.ratio(items[list[k]]) * h;
        const left = Math.round(x), right = k === list.length - 1 && total >= width - 1 ? width : Math.round(x + w);
        rowItems.push({ i: list[k], left, width: right - left });
        x += w + GAP;
      }
      rows.push({ top: y, height: Math.round(h), items: rowItems });
      y += Math.round(h) + GAP;
    };
    for (let i = 0; i < items.length; i++) {
      const ar = this.ratio(items[i]);
      cur.push(i); sum += ar;
      if (sum * H + GAP * (cur.length - 1) >= width) {
        const hWith = (width - GAP * (cur.length - 1)) / sum;
        if (cur.length > 1) {
          const sumWo = sum - ar, hWo = (width - GAP * (cur.length - 2)) / sumWo;
          if (Math.abs(hWo - H) < Math.abs(hWith - H) && hWo <= H * 1.6) {
            const last = cur.pop();
            finalize(cur, sumWo, hWo);
            cur = [last]; sum = ar;
            continue;
          }
        }
        finalize(cur, sum, hWith);
        cur = []; sum = 0;
      }
    }
    if (cur.length) finalize(cur, sum, H);
    this.totalHeight = y > 0 ? y - GAP : 0;
    return rows;
  }

  availWidth() {
    const style = getComputedStyle(this.canvasEl);
    return Math.floor(this.scrollEl.clientWidth - parseFloat(style.marginLeft) - parseFloat(style.marginRight));
  }
  relayout(anchorIndex = null) {
    let width = this.availWidth();
    if (width <= 50) { this.pendingLayout = true; this.clearRendered(); this.rows = []; this.totalHeight = 0; this.canvasEl.style.height = '0px'; return; }
    this.pendingLayout = false;
    this.clearRendered();
    this.rows = this.computeRows(width);
    this.canvasEl.style.height = this.totalHeight + 'px';
    // a nova altura pode fazer a barra de rolagem vertical aparecer/sumir e mudar a largura útil: refaz uma vez
    const w2 = this.availWidth();
    if (w2 > 50 && w2 !== width) { width = w2; this.rows = this.computeRows(width); this.canvasEl.style.height = this.totalHeight + 'px'; }
    this.layoutWidth = width;
    this.rowOf = new Int32Array(this.items.length);
    this.rows.forEach((r, ri) => r.items.forEach((it) => { this.rowOf[it.i] = ri; }));
    const ar = anchorIndex != null && this.items.length ? this.rows[this.rowOf[Math.min(anchorIndex, this.items.length - 1)]] : null;
    if (ar) this.scrollEl.scrollTop = ar.top;
  }

  rowAt(y) {
    let lo = 0, hi = this.rows.length - 1, ans = -1;
    while (lo <= hi) { const m = (lo + hi) >> 1; if (this.rows[m].top <= y) { ans = m; lo = m + 1; } else hi = m - 1; }
    return ans;
  }

  // relayout imediato (fim da animação da barra lateral): sem esperar o debounce do ResizeObserver
  reflow() {
    clearTimeout(this._rz);
    const w = this.availWidth();
    if (w <= 50 || (!this.items.length && !this.pendingLayout)) return;
    if (w !== this.layoutWidth || this.pendingLayout) this.relayout(this.pendingLayout ? 0 : this.anchor());
    this.schedule();
  }
  onResize() {
    if (!this.items.length && !this.pendingLayout) return;
    clearTimeout(this._rz);
    this._rz = setTimeout(() => {
      const w = this.availWidth();
      if (w <= 50) return;
      if (w === this.layoutWidth && !this.pendingLayout) { this.schedule(); return; }
      this.relayout(this.pendingLayout ? 0 : this.anchor()); this.schedule();
    }, 80);
  }

  scheduleTrim() {
    clearTimeout(this.trimTimer);
    this.trimTimer = setTimeout(() => { if (this.released >= 60) { this.released = 0; this.api.trimMemory(); } }, 1500);
  }

  schedule() { if (!this.rafPending) { this.rafPending = true; requestAnimationFrame(() => { this.rafPending = false; this.update(); }); } }

  update() {
    if (!this.rows.length) return;
    const st = this.scrollEl.scrollTop, vh = this.scrollEl.clientHeight, buf = vh;
    const from = Math.max(0, this.rowAt(Math.max(0, st - buf)));
    let to = this.rowAt(st + vh + buf); if (to < 0) to = 0;
    const want = new Set();
    for (let r = from; r <= to; r++) for (const it of this.rows[r].items) want.add(it.i);
    for (const [i, el] of this.rendered) if (!want.has(i)) this.destroyTile(i, el);
    for (let r = from; r <= to; r++) {
      const row = this.rows[r];
      for (const it of row.items) if (!this.rendered.has(it.i)) this.createTile(it, row);
    }
    // Ativa na hora, sem esperar o IntersectionObserver (ele só notifica no próximo
    // ciclo de layout). Observar o tile antes de inseri-lo no DOM gerava um
    // callback "não visível" que deixava GIFs da tela parados.
    this.syncVisibleTiles();
    this.scheduleVisibilitySync();
  }

  // Mesma margem do IntersectionObserver / do teste e2e, com 1 px contra subpixels.
  tileVisible(el) {
    const sc = this.scrollEl.getBoundingClientRect();
    const r = el.getBoundingClientRect();
    const m = 120;
    return r.bottom > sc.top - m - 1 && r.top < sc.bottom + m + 1;
  }
  syncTileVisibility(el) {
    if (!el || !el._img) return;
    if (this.rendered.get(+el.dataset.i) !== el) return;
    const vis = this.tileVisible(el);
    el._visible = vis;
    if (this.paused) { this.deactivate(el); return; }
    if (vis && (!this.hoverOnly || this.hovered === el)) this.activate(el);
    else this.deactivate(el);
  }
  syncVisibleTiles() { for (const el of this.rendered.values()) this.syncTileVisibility(el); }
  scheduleVisibilitySync() {
    if (this._visRaf) return;
    this._visRaf = requestAnimationFrame(() => { this._visRaf = 0; this.syncVisibleTiles(); });
  }

  createTile(it, row) {
    const item = this.items[it.i];
    const el = document.createElement('div');
    el.className = 'tile';
    el.dataset.i = it.i;
    el.tabIndex = 0;
    el.draggable = true;
    el.style.cssText = `left:${it.left}px;top:${row.top}px;width:${it.width}px;height:${row.height}px`;
    el.title = item.rel || item.name;
    if (!item.valid) {
      el.classList.add('bad'); el.textContent = t('invalidFile') + ': ' + item.name;
    } else {
      const img = new Image();
      img.alt = item.name; img.draggable = false; img.decoding = 'async'; img.crossOrigin = 'anonymous';
      img.addEventListener('load', () => this.onImgLoad(el, img, item));
      img.addEventListener('error', () => { el.classList.remove('loading'); });
      el.appendChild(img); el._img = img;
      const meta = document.createElement('div');
      meta.className = 'meta';
      meta.innerHTML = '<b></b><span></span>';
      meta.firstChild.textContent = item.name;
      const dur = item.duration ? ' · ' + fmtDuration(item.duration) : '';
      meta.lastChild.textContent = `${item.w}×${item.h} · ${fmtSize(item.size)}${dur}`;
      el.appendChild(meta); el._meta = meta;
      const fav = document.createElement('button');
      fav.className = 'fav-btn'; fav.type = 'button'; fav.title = 'F';
      fav.innerHTML = '<svg class="i" width="16" height="16" viewBox="0 0 24 24"><path d="M12 3.2l2.4 4.9 5.4.8-3.9 3.8.9 5.4L12 15.6 7.2 18.1l.9-5.4L4.2 8.9l5.4-.8z" fill="currentColor" stroke="none"/></svg>';
      fav.addEventListener('click', (e) => { e.stopPropagation(); this.onFav && this.onFav(item); });
      el.appendChild(fav);
      const th = this.thumbs.get(item.path);
      if (th) { this.thumbs.delete(item.path); this.thumbs.set(item.path, th); img.dataset.mode = 'thumb'; img.src = th; }
      el.addEventListener('mouseenter', () => {
        this.hovered = el;
        if (this.hoverOnly && !this.paused && el._visible) {
          for (const other of this.rendered.values()) if (other !== el) this.deactivate(other);
          this.activate(el);
        }
      });
      el.addEventListener('mouseleave', () => {
        if (this.hovered === el) this.hovered = null;
        if (this.hoverOnly) this.deactivate(el);
      });
      el.addEventListener('dragstart', (e) => { e.preventDefault(); this.api.startDrag(item.path); });
    }
    el._item = item;
    if (this.selected.has(it.i)) el.classList.add('selected');
    this.syncFav(el); this.syncBadges(el);
    this.canvasEl.appendChild(el);
    this.rendered.set(it.i, el);
    if (item.valid && el._img) {
      this.io.observe(el);
      this.syncTileVisibility(el);
    }
  }

  destroyTile(i, el) {
    this.io.unobserve(el);
    this.deactivate(el, true);
    if (this.hovered === el) this.hovered = null;
    el.classList.add('leaving');
    this.rendered.delete(i);
    setTimeout(() => el.remove(), 280);
  }
  clearRendered() { for (const [i, el] of this.rendered) { this.io.unobserve(el); this.deactivate(el, true); el.remove(); this.rendered.delete(i); } }

  onIntersect(entries) {
    for (const e of entries) {
      const el = e.target;
      // ignora tiles já removidos ou trocados (callback atrasado)
      if (this.rendered.get(+el.dataset.i) !== el) continue;
      this.syncTileVisibility(el);
    }
  }

  activate(el) {
    if (el._active || !el._img) return;
    el._active = true;
    const img = el._img;
    img.dataset.mode = 'gif';
    if (!this.thumbs.has(el._item.path)) el.classList.add('loading');
    img.src = this.api.gifUrl(el._item.path);
  }

  deactivate(el, removing = false) {
    if (!el._active || !el._img) return;
    el._active = false; this.released++;
    const img = el._img;
    el.classList.remove('loading');
    const th = removing ? null : this.thumbs.get(el._item.path);
    if (th) { img.dataset.mode = 'thumb'; img.src = th; }
    else { delete img.dataset.mode; img.removeAttribute('src'); }
  }

  setPaused(p) {
    if (p === this.paused) return;
    this.paused = p;
    for (const el of this.rendered.values()) {
      if (p) this.deactivate(el); else if (el._visible && (!this.hoverOnly || this.hovered === el)) this.activate(el);
    }
  }
  setExternalPause(p) { this.externalPause = p; this.setPaused(p || document.hidden); }

  // estrelas e ponto de cor no tile (atualizado sem recriar o tile)
  syncBadges(el) {
    if (!el || !el._item || !el._meta) return;
    const item = el._item, r = this.getRating(item) || 0;
    let rt = el._meta.querySelector('.rt');
    if (r > 0) { if (!rt) { rt = document.createElement('span'); rt.className = 'rt'; el._meta.firstChild.after(rt); } rt.textContent = '★'.repeat(r); rt.title = t('rateN').replace('{n}', r); }
    else if (rt) rt.remove();
    const c = this.getColor(item);
    let dot = el.querySelector('.cdot');
    if (c && c.hex) { if (!dot) { dot = document.createElement('span'); dot.className = 'cdot'; el.appendChild(dot); } dot.style.background = c.hex; dot.title = t('color_' + c.bucket); }
    else if (dot) dot.remove();
  }
  refreshBadges(item) {
    for (const el of this.rendered.values()) if (!item || el._item === item || (el._item && el._item.path === item.path)) this.syncBadges(el);
  }
  // cor dominante do 1º quadro, calculada uma vez a partir da imagem já carregada (32×32 px: barato)
  computeColor(img, item) {
    if (!this.onColor || this.getColor(item)) return;
    try {
      const c = document.createElement('canvas'); c.width = 32; c.height = 32;
      const ctx = c.getContext('2d', { willReadFrequently: true });
      ctx.drawImage(img, 0, 0, 32, 32);
      const res = dominantFromRGBA(ctx.getImageData(0, 0, 32, 32).data);
      if (res) this.onColor(item, res);
    } catch { /* imagem sem CORS ou sem quadro: ignora */ }
  }

  onImgLoad(el, img, item) {
    el.classList.remove('loading');
    if (img.dataset.mode !== 'gif' || !el._active) return;
    this.computeColor(img, item);
    if (this.thumbs.has(item.path)) return;
    try {
      const nw = img.naturalWidth, nh = img.naturalHeight;
      if (!nw || !nh) return;
      const s = Math.min(1, THUMB_MAX / nw);
      const c = document.createElement('canvas');
      c.width = Math.max(1, Math.round(nw * s)); c.height = Math.max(1, Math.round(nh * s));
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      c.toBlob((blob) => {
        if (!blob || this.thumbs.has(item.path)) return;
        this.thumbs.set(item.path, URL.createObjectURL(blob));
        while (this.thumbs.size > THUMB_CACHE) { const k = this.thumbs.keys().next().value; URL.revokeObjectURL(this.thumbs.get(k)); this.thumbs.delete(k); }
      }, 'image/webp', 0.75);
    } catch { /* ignore */ }
  }

  scrollToIndex(i) {
    if (i < 0 || i >= this.items.length) return;
    const row = this.rows[this.rowOf[i]];
    if (!row) return;
    const st = this.scrollEl.scrollTop, vh = this.scrollEl.clientHeight;
    if (row.top < st || row.top + row.height > st + vh) this.scrollEl.scrollTop = Math.max(0, row.top - (vh - row.height) / 2);
    this.schedule();
  }

  focusIndex(i) {
    if (i < 0 || i >= this.items.length) return;
    this.focused = i;
    this.scrollToIndex(i);
    requestAnimationFrame(() => { const el = this.rendered.get(i); if (el) el.focus(); });
  }

  moveFocus(dx, dy) {
    if (!this.items.length || !this.rows.length) return;
    let i = this.focused;
    if (i == null || i < 0 || i >= this.items.length) i = 0;
    if (dy === 0 && dx !== 0) {
      const ri = this.rowOf[i];
      const row = this.rows[ri];
      const k = row.items.findIndex((it) => it.i === i);
      const next = row.items[k + dx];
      if (next) this.focusIndex(next.i);
      else if (dx > 0 && ri + 1 < this.rows.length) this.focusIndex(this.rows[ri + 1].items[0].i);
      else if (dx < 0 && ri > 0) this.focusIndex(this.rows[ri - 1].items.at(-1).i);
      return;
    }
    if (dy !== 0) {
      const ri = this.rowOf[i] + dy;
      if (ri < 0 || ri >= this.rows.length) return;
      const row = this.rows[this.rowOf[i]];
      const target = this.rows[ri];
      const cur = row.items.find((it) => it.i === i);
      const cx = cur ? cur.left + cur.width / 2 : 0;
      let best = target.items[0], bd = Infinity;
      for (const it of target.items) {
        const d = Math.abs(it.left + it.width / 2 - cx);
        if (d < bd) { bd = d; best = it; }
      }
      this.focusIndex(best.i);
    }
  }

  stats() {
    let gifSrc = 0, thumbSrc = 0, noSrc = 0, active = 0;
    for (const el of this.rendered.values()) {
      const img = el._img; if (!img) continue;
      const s = img.getAttribute('src') || '';
      if (s.startsWith('gifapp:')) gifSrc++; else if (s.startsWith('blob:')) thumbSrc++; else noSrc++;
      if (el._active) active++;
    }
    return { total: this.items.length, rendered: this.rendered.size, active, gifSrc, thumbSrc, noSrc, thumbs: this.thumbs.size, paused: this.paused, rows: this.rows.length, totalHeight: this.totalHeight };
  }
}
