// NyanGIF — worker dos métodos de melhoria sem IA: recebe um ImageBitmap, processa os pixels e devolve outro.
// Um worker por trabalho (encerrado ao fim/cancelamento): a memória dos quadros não fica presa na janela.
import { applyMethod, blend, outputSize, MAX_PIXELS } from '../enhance-core.js';

function pixels(bitmap) {
  const c = new OffscreenCanvas(bitmap.width, bitmap.height); const x = c.getContext('2d', { willReadFrequently: true });
  x.drawImage(bitmap, 0, 0); bitmap.close();
  const d = x.getImageData(0, 0, c.width, c.height);
  return { width: d.width, height: d.height, data: d.data };
}
function toBitmap(img) {
  const c = new OffscreenCanvas(img.width, img.height);
  c.getContext('2d').putImageData(new ImageData(img.data, img.width, img.height), 0, 0);
  return c.transferToImageBitmap();
}
self.onmessage = (ev) => {
  const { id, op } = ev.data;
  try {
    if (op === 'process') {
      const { bitmap, method, params } = ev.data;
      const [W, H] = outputSize(method, params || {}, bitmap.width, bitmap.height);
      if (W * H > MAX_PIXELS) { bitmap.close(); throw new Error('GRANDE_DEMAIS'); }
      const out = toBitmap(applyMethod(pixels(bitmap), method, params || {}));
      self.postMessage({ id, ok: true, bitmap: out }, [out]);
    } else if (op === 'blend') {
      const { a, b, t } = ev.data;
      const out = toBitmap(blend(pixels(a), pixels(b), t));
      self.postMessage({ id, ok: true, bitmap: out }, [out]);
    } else throw new Error('op desconhecida');
  } catch (e) { self.postMessage({ id, ok: false, error: e.message || String(e) }); }
};
