import { $, mimeOf } from './util.js';

export class Compare {
  constructor(api, { onClose } = {}) {
    this.api = api; this.onClose = onClose;
    this.root = $('#compare');
    this.run = 0;
    this.decoders = [];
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
    try {
      const res = await fetch(this.api.gifUrl(item.path));
      const buf = await res.arrayBuffer();
      if (token !== this.run) return;
      const dec = new ImageDecoder({ data: buf, type: mimeOf(item.path) });
      this.decoders.push(dec);
      await dec.tracks.ready; await dec.completed;
      const n = dec.tracks.selectedTrack.frameCount;
      let i = 0;
      while (token === this.run && !this.root.classList.contains('hidden')) {
        const { image } = await dec.decode({ frameIndex: i });
        const bmp = await createImageBitmap(image);
        let dur = (image.duration || 0) / 1000; image.close();
        if (dur <= 10) dur = 100;
        if (token !== this.run) { bmp.close(); return; }
        canvas.width = bmp.width; canvas.height = bmp.height;
        this.fit(canvas, bmp.width, bmp.height);
        ctx.clearRect(0, 0, bmp.width, bmp.height);
        ctx.drawImage(bmp, 0, 0);
        bmp.close();
        await new Promise((r) => setTimeout(r, dur));
        i = n > 1 ? (i + 1) % n : i;
        if (n < 2) break;
      }
    } catch (e) { console.info('compare', e); }
  }
  fit(canvas, w, h) {
    const pane = canvas.parentElement.getBoundingClientRect();
    const s = Math.min((pane.width - 24) / w, (pane.height - 48) / h);
    canvas.style.transform = `translate(${(pane.width - w * s) / 2}px, ${(pane.height - 36 - h * s) / 2}px) scale(${s})`;
    canvas.style.transformOrigin = '0 0';
  }
  close(silent) {
    this.run++;
    this.decoders.forEach((d) => { try { d.close(); } catch {} });
    this.decoders = [];
    this.root.classList.add('hidden');
    if (!silent && this.onClose) this.onClose();
  }
}
