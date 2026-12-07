// NyanGIF — utilidades de interface: folhas (diálogos), abas, barras de progresso, formatação de tempo.
import { $ } from './util.js';

const openSheets = [];
export function openSheet(id, onClose) {
  const el = $('#' + id); if (!el) return;
  el.classList.remove('hidden');
  const i = openSheets.findIndex((s) => s.id === id); if (i >= 0) openSheets.splice(i, 1);
  openSheets.push({ id, onClose });
  const focusable = el.querySelector('[autofocus], input[type="url"], .primary');
  if (focusable) setTimeout(() => focusable.focus(), 30);
}
export function closeSheet(id) {
  const el = $('#' + id); if (!el || el.classList.contains('hidden')) return false;
  const i = openSheets.findIndex((s) => s.id === id);
  const entry = i >= 0 ? openSheets.splice(i, 1)[0] : null;
  if (entry && entry.onClose && entry.onClose() === false) { openSheets.push(entry); return false; }
  el.classList.add('hidden');
  return true;
}
export function topSheet() { return openSheets.length ? openSheets[openSheets.length - 1].id : null; }
export function closeTopSheet() { const id = topSheet(); return id ? closeSheet(id) : false; }
export function anySheetOpen() { return openSheets.length > 0; }
document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-close]'); if (b) { closeSheet(b.dataset.close); return; }
  if (e.target.classList && e.target.classList.contains('sheet') && !e.target.classList.contains('hidden')) closeSheet(e.target.id);
});

export function setupTabs(root, attr, onChange) {
  const tabs = [...root.querySelectorAll(`.tabs [data-${attr}]`)];
  const bodies = [...root.querySelectorAll(`[data-${attr === 'tab' ? 'body' : attr + '-body'}]`)];
  const select = (v) => {
    for (const t of tabs) t.classList.toggle('on', t.dataset[attr] === v);
    for (const b of bodies) b.classList.toggle('on', (b.dataset.body || b.dataset.modeBody) === v);
    if (onChange) onChange(v);
  };
  for (const t of tabs) t.addEventListener('click', () => select(t.dataset[attr]));
  return select;
}
export function setProgress(el, frac, indeterminate = false) {
  if (!el) return;
  el.classList.toggle('hidden', frac == null && !indeterminate);
  el.classList.toggle('indeterminate', !!indeterminate);
  el.firstElementChild.style.width = indeterminate ? '' : Math.round(Math.max(0, Math.min(1, frac || 0)) * 100) + '%';
}
export function fmtEta(ms) {
  if (ms == null || !isFinite(ms)) return '…';
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return s + ' s';
  const m = Math.floor(s / 60), r = s % 60;
  if (m < 60) return `${m} min ${String(r).padStart(2, '0')} s`;
  return `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')} min`;
}
export function showFormatRows(root, format) {
  root.querySelectorAll('.gif-only').forEach((e) => e.classList.toggle('off', format !== 'gif'));
  root.querySelectorAll('.webp-only').forEach((e) => e.classList.toggle('off', format !== 'webp'));
}
export async function bitmapToPng(bitmap) {
  const c = new OffscreenCanvas(bitmap.width, bitmap.height);
  c.getContext('2d').drawImage(bitmap, 0, 0);
  const blob = await c.convertToBlob({ type: 'image/png' });
  return new Uint8Array(await blob.arrayBuffer());
}
export const baseName = (name) => String(name || '').replace(/\.(gif|webp|png|jpe?g|bmp)$/i, '');
