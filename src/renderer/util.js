import { getLang } from './i18n.js';

export const $ = (sel, root = document) => root.querySelector(sel);

export function loc() {
  const id = getLang();
  if (id === 'en') return 'en-US';
  if (id === 'ja') return 'ja-JP';
  if (id === 'es') return 'es-ES';
  return 'pt-BR';
}
export const fmtInt = (n) => new Intl.NumberFormat(loc()).format(n);
export function fmtSize(bytes) {
  if (bytes < 1024) return bytes + ' B';
  if (bytes < 1024 * 1024) return (bytes / 1024).toLocaleString(loc(), { maximumFractionDigits: 0 }) + ' KB';
  return (bytes / 1024 / 1024).toLocaleString(loc(), { maximumFractionDigits: 1 }) + ' MB';
}
export function fmtDuration(ms) {
  if (!ms) return '–';
  if (ms < 1000) return Math.round(ms) + ' ms';
  return (ms / 1000).toLocaleString(loc(), { maximumFractionDigits: 2 }) + ' s';
}
export const plural = (n, um, varios) => `${fmtInt(n)} ${n === 1 ? um : varios}`;

export function mimeOf(p) {
  if (/\.webp$/i.test(p)) return 'image/webp';
  if (/\.png$/i.test(p)) return 'image/png';
  return 'image/gif';
}

let toastTimer = 0;
export function toast(msg, isError = false, ms = 3200) {
  const el = $('#toast');
  el.textContent = msg;
  el.classList.toggle('err', isError);
  el.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.add('hidden'), ms);
}

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const uid = () => Math.random().toString(36).slice(2, 10);
export const escapeHtml = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
// campo de digitação de texto (controles deslizantes, caixas de seleção e botões não contam)
export function isTyping(el) {
  if (!el || !el.tagName) return false;
  if (/^(textarea|select)$/i.test(el.tagName) || el.isContentEditable) return true;
  return /^input$/i.test(el.tagName) && !/^(range|checkbox|radio|button|submit|color|file)$/i.test(el.type || '');
}
