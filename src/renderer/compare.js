import { $, toast } from './util.js';
import { t } from './i18n.js';
import { openFrameSource } from './framesource.js';
import { log, errInfo } from './log.js';

export class Compare {
  constructor(api, { onClose } = {}) {
    this.api = api; this.onClose = onClose;
    this.root = $('#compare');
    this.run = 0;
    this.sources = [];
    this.state = {};
    $('#cmpClose').addEventListener('click', () => this.close());
    document.addEventListener('keydown', (e) => {
      if (this.root.classList.contains('hidden')) return;
      if (e.key === 'Escape') { e.preventDefault(); this.close(); }
    });
  }
  get isOpen() { return !this.root.classList.contains('hidden'); }
  async open(a, b) {
    this.close(true);
    this.root.classList.remove('hidden');
    $('#cmpAName').textContent = a.name;
    $('#cmpBName').textContent = b.name;
    const token = ++this.run;
    await Promise.all([this.play('#cmpA', a, token), this.play('#cmpB', b, token)]);
  }
  async play(sel, item, token) {
    const canvas = $(sel);
    const ctx = canvas.getContext('2d');
    this.state[sel] = { status: 'loading', frames: 0, kind: null };
    const t0 = performance.now();
    let src = null;
    try {
      src = await openFrameSource(this.api, item.path, {
        onFallback: (e, from, to) => { const ei = errInfo(e); log('warn', `comparar: decodificador "${from}" falhou em "${item.path}", usando "${to}" — ${ei.msg}`, ei.stack); },
      });
      if (token !== this.run) { src.close(); return; }
      this.sources.push(src);
      this.state[sel] = { status: 'playing', frames: 0, kind: src.kind, n: src.n };
      const n = src.n;
      let i = 0;
      while (token === this.run && !this.root.classList.contains('hidden')) {
        const { bitmap: bmp, dur } = await src.getFrame(i);
        if (token !== this.run) { bmp.close(); return; }
        canvas.width = bmp.width; canvas.height = bmp.height;
        this.fit(canvas, bmp.width, bmp.height);
        ctx.clearRect(0, 0, bmp.width, bmp.height);
        ctx.drawImage(bmp, 0, 0);
        bmp.close();
        this.state[sel].frames++;
        if (n < 2) break;
        await new Promise((r) => setTimeout(r, dur));
        i = (i + 1) % n;
      }
    } catch (e) {
      if (token !== this.run) return;
      const ei = errInfo(e);
      log('error', `comparar: falha ao abrir "${item.path}" após ${Math.round(performance.now() - t0)} ms — ${ei.msg}`, ei.stack);
      this.state[sel] = { status: 'error', error: ei.msg };
      toast(t('openFailToast').replace('{name}', item.name), true, 7000);
    }
  }
  fit(canvas) {
    // o encaixe é feito pelo CSS (object-fit: contain), que mantém a imagem inteira dentro do painel
    canvas.style.transform = '';
  }
  close(silent) {
    this.run++;
    this.sources.forEach((d) => { try { d.close(); } catch {} });
    this.sources = [];
    this.root.classList.add('hidden');
    if (!silent && this.onClose) this.onClose();
  }
}
