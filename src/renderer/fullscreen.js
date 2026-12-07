// NyanGIF — tela cheia da janela (Electron) e, se houver, a tela cheia HTML.
// Esc sai da tela cheia; um segundo Esc fecha o visualizador. F11 alterna.
import { $ } from './util.js';
import { t } from './i18n.js';

const BANNER_MS = 5000;
const FADE_MS = 450;

let api = null;
let hideTimer = 0;
let fadeTimer = 0;

export function htmlFullscreenElement() {
  return document.fullscreenElement || document.webkitFullscreenElement || null;
}

export async function exitHtmlFullscreen() {
  if (!htmlFullscreenElement()) return false;
  try {
    if (document.exitFullscreen) await document.exitFullscreen();
    else if (document.webkitExitFullscreen) document.webkitExitFullscreen();
    return true;
  } catch { return true; }
}

export async function isAnyFullscreen() {
  if (htmlFullscreenElement()) return true;
  try { return !!(api && await api.isFullscreen()); } catch { return false; }
}

export async function exitAllFullscreen() {
  const html = await exitHtmlFullscreen();
  let win = false;
  try { win = !!(api && await api.isFullscreen()); } catch {}
  if (win && api) await api.setFullscreen(false);
  return html || win;
}

export async function toggleFullscreen() {
  if (await isAnyFullscreen()) return exitAllFullscreen();
  if (api) return api.setFullscreen(true);
  return false;
}

function banner() { return $('#fsBanner'); }
function exitBtn() { return $('#fsExitBtn'); }

export function showFsBanner() {
  const el = banner();
  if (!el) return;
  el.textContent = t('escToExitFullscreen');
  el.classList.remove('hidden', 'fade');
  clearTimeout(hideTimer); clearTimeout(fadeTimer);
  hideTimer = setTimeout(() => {
    el.classList.add('fade');
    fadeTimer = setTimeout(() => { el.classList.add('hidden'); el.classList.remove('fade'); }, FADE_MS);
  }, BANNER_MS);
}

export function hideFsBanner() {
  clearTimeout(hideTimer); clearTimeout(fadeTimer);
  const el = banner();
  if (el) { el.classList.add('hidden'); el.classList.remove('fade'); }
}

export function setFullscreenUi(on) {
  document.body.classList.toggle('is-fullscreen', !!on);
  const btn = exitBtn();
  if (btn) {
    btn.classList.toggle('hidden', !on);
    btn.setAttribute('aria-hidden', on ? 'false' : 'true');
  }
  if (on) showFsBanner();
  else hideFsBanner();
}

export function installFullscreen(apiRef) {
  api = apiRef;
  api.onFullscreenChange((v) => setFullscreenUi(!!v || !!htmlFullscreenElement()));
  const syncHtml = async () => {
    let win = false;
    try { win = !!(api && await api.isFullscreen()); } catch {}
    setFullscreenUi(!!htmlFullscreenElement() || win);
  };
  document.addEventListener('fullscreenchange', syncHtml);
  document.addEventListener('webkitfullscreenchange', syncHtml);
  const btn = exitBtn();
  if (btn) btn.addEventListener('click', () => { exitAllFullscreen(); });
}
