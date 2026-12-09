import { $, fmtInt, plural, toast, isTyping, escapeHtml } from './util.js';
import { t, setLang, applyI18n, LANGS, getLang, resolveLang } from './i18n.js';
import { Library } from './library.js';
import { Viewer } from './viewer.js';
import { Compare } from './compare.js';
import { installFullscreen, isAnyFullscreen, exitAllFullscreen, toggleFullscreen } from './fullscreen.js';
import { installGlobalHandlers, log } from './log.js';
import { ExportDialog } from './editor.js';
import { Slideshow } from './slideshow.js';
import { TrashUI } from './trashui.js';
import { WebImportUI } from './webui.js';
import { AiUI } from './aiui.js';
import { CreateUI } from './create.js';
import { closeTopSheet, anySheetOpen } from './ui.js';
import { BUCKETS, COLOR_SWATCH } from './color.js';
import { dominantColor } from './media.js';

installGlobalHandlers();
log('info', `interface carregada (ImageDecoder: ${typeof ImageDecoder === 'function' ? 'sim' : 'não'}, ${navigator.userAgent})`);

const api = window.api;
let settings = {};
let allItems = [];
let currentFolder = null;
let sideFilter = 'all'; // all | fav | col:id | dups
let ffmpeg = false;
let aboutLinks = { site: 'https://www.bugzinho.com/', repo: 'https://github.com/cleitinhodev/nyangif', donate: 'https://www.bugzinho.com/donate' };

const screens = { home: $('#home'), library: $('#library') };
function showScreen(name) { for (const [k, el] of Object.entries(screens)) el.classList.toggle('hidden', k !== name); }

function isFav(item) { return !!(item && (settings.favorites || []).includes(item.path)); }

// ---------- avaliações (1–5 estrelas) e cores automáticas ----------
const getRating = (item) => (item && settings.ratings && settings.ratings[item.path]) || 0;
function setRating(item, r) {
  if (!item) return;
  const ratings = { ...(settings.ratings || {}) };
  if (r > 0) ratings[item.path] = Math.max(1, Math.min(5, r | 0)); else delete ratings[item.path];
  persist({ ratings });
  lib.refreshBadges(item);
  if (viewer.isOpen) viewer.syncRating();
  toast(r > 0 ? t('rateN').replace('{n}', r) : t('ratingRemoved'));
  if (+$('#minRating').value !== 0 || $('#sort').value === 'rating-desc') applyView({ keepScroll: true });
}
const colorMap = new Map(); // caminho -> { bucket, hex }
let colorFilter = null; let colorPending = []; let colorSaveTimer = 0; let colorPass = 0;
const getColor = (item) => colorMap.get(item.path) || null;
function rememberColor(item, c) {
  if (!c || colorMap.has(item.path)) return;
  colorMap.set(item.path, c);
  colorPending.push({ path: item.path, mtime: item.mtime, size: item.size, bucket: c.bucket, hex: c.hex });
  clearTimeout(colorSaveTimer); colorSaveTimer = setTimeout(() => { const l = colorPending; colorPending = []; api.colorsSet(l); }, 1200);
  lib.refreshBadges(item);
  renderColorFilter();
}

const lib = new Library({
  scrollEl: $('#scroll'), canvasEl: $('#canvas'), api,
  onOpen: (i) => { lib.setExternalPause(true); viewer.open(lib.items, i); },
  onFav: (item) => toggleFav(item),
  getRating, getColor, onColor: (item, c) => rememberColor(item, c),
});
lib.onContext = (e, i) => showCtx(e, i);
const viewer = new Viewer(api, {
  onClose: (i) => {
    lib.setExternalPause(false);
    const it = viewer.list && viewer.list[i]; const k = it ? lib.items.indexOf(it) : -1;
    if (k >= 0) lib.scrollToIndex(k);
  },
  onFav: (item) => toggleFav(item),
  isFav,
  onEscape: () => onEscape(),
  getRating, onRate: (item, r) => setRating(item, r),
  onTrash: (items) => trashItems(items),
  onAi: () => aiUI.open(viewer),
  onExportEdited: (v) => editDlg.open(v),
});
const compare = new Compare(api, { onClose: () => lib.setExternalPause(false) });
const insideCurrent = (p) => { if (!currentFolder || !p) return false; const a = currentFolder.replace(/[\\/]+$/, '').toLowerCase(), b = String(p).toLowerCase(); return b === a || b.startsWith(a + '/') || b.startsWith(a + '\\'); };
const afterSave = (p) => { if (insideCurrent(p)) refreshFolder(); };
const editDlg = new ExportDialog(api, { getSettings: () => settings, persist, onSaved: afterSave });
const slideshow = new Slideshow(api, {
  getSettings: () => settings, persist, toggleFullscreen: () => toggleFullscreen(),
  onClose: (item) => { lib.setExternalPause(viewer.isOpen); const k = item ? lib.items.indexOf(item) : -1; if (k >= 0) lib.scrollToIndex(k); if (!viewer.isOpen) api.setFullscreen(false); },
});
const trashUI = new TrashUI(api, { onChanged: (n, restored) => { setTrashCount(n); if (restored) refreshFolder(); } });
const webUI = new WebImportUI(api, { getSettings: () => settings, persist, libraryRoot: () => currentFolder, onImported: (dir) => afterSave(dir) });
const aiUI = new AiUI(api, { onSaved: afterSave, getSettings: () => settings, persist });
const createUI = new CreateUI(api, { getSelection: () => lib.selectedItems(), onSaved: afterSave });
installFullscreen(api);
window.__giflib = { lib, viewer, compare, slideshow, trashUI, webUI, aiUI, createUI, editDlg, colorMap, get settings() { return settings; }, get allItems() { return allItems; }, get currentFolder() { return currentFolder; } };

async function onEscape(info = {}) {
  if (onEscape._lock) return;
  onEscape._lock = true;
  try {
    if (!$('#toolsMenu').classList.contains('hidden')) { $('#toolsMenu').classList.add('hidden'); return; }
    if (anySheetOpen()) { closeTopSheet(); return; }
    if (info.windowWasFullscreen || await isAnyFullscreen()) {
      await exitAllFullscreen();
      return;
    }
    if (slideshow.isOpen) { slideshow.close(); return; }
    if (!$('#about').classList.contains('hidden')) { hideAbout(); return; }
    if (compare.isOpen) { compare.close(); return; }
    if (viewer.isOpen) { viewer.close(); return; }
    if (!$('#library').classList.contains('hidden') && document.activeElement === $('#filter')) {
      $('#filter').value = ''; applyView(); $('#filter').blur();
    }
  } finally { setTimeout(() => { onEscape._lock = false; }, 80); }
}
api.onInputEscape((info) => onEscape(info || {}));

function fillLangSelects() {
  const sys = resolveLang('auto', settings.systemLangs);
  const autoLabel = `${t('langAuto')} — ${(LANGS.find((l) => l.id === sys) || LANGS[1]).label}`;
  for (const sel of [$('#homeLang'), $('#langSel')]) {
    sel.innerHTML = `<option value="auto">${escapeHtml(autoLabel)}</option>` + LANGS.map((l) => `<option value="${l.id}">${l.label}</option>`).join('');
    sel.value = settings.lang && settings.lang !== 'auto' && LANGS.some((l) => l.id === settings.lang) ? settings.lang : 'auto';
  }
}

function applyTheme(theme) {
  document.body.dataset.theme = theme === 'light' ? 'light' : 'dark';
  $('#themeSel').value = document.body.dataset.theme;
}

// ---------------- barra lateral recolhível ----------------
function setSidebarCollapsed(collapsed, { save = true, focus = false, animate = true } = {}) {
  const body = document.querySelector('#library .lib-body'), side = $('#sidebar'), btn = $('#sideCollapse'), edge = $('#sideExpand');
  if (!animate) body.classList.add('no-anim');
  body.classList.toggle('side-collapsed', collapsed);
  side.inert = collapsed; side.setAttribute('aria-hidden', String(collapsed));
  btn.setAttribute('aria-expanded', String(!collapsed));
  edge.setAttribute('aria-expanded', String(!collapsed)); edge.setAttribute('aria-hidden', String(!collapsed)); edge.tabIndex = collapsed ? 0 : -1;
  if (focus) (collapsed ? edge : btn).focus({ preventScroll: true });
  if (save) persist({ sidebarCollapsed: collapsed });
  const done = () => { body.classList.remove('no-anim'); lib.reflow(); };
  const dur = parseFloat(getComputedStyle(side).transitionDuration) || 0;
  if (!animate || !dur || matchMedia('(prefers-reduced-motion: reduce)').matches) { requestAnimationFrame(done); return; }
  let fired = false;
  const onEnd = (e) => { if (e.target !== side || e.propertyName !== 'width' || fired) return; fired = true; side.removeEventListener('transitionend', onEnd); done(); };
  side.addEventListener('transitionend', onEnd);
  setTimeout(() => { if (!fired) { fired = true; side.removeEventListener('transitionend', onEnd); done(); } }, 450);
}
const sidebarCollapsed = () => document.querySelector('#library .lib-body').classList.contains('side-collapsed');
$('#sideCollapse').addEventListener('click', () => setSidebarCollapsed(true, { focus: true }));
$('#sideExpand').addEventListener('click', () => setSidebarCollapsed(false, { focus: true }));

function persist(patch) {
  settings = { ...settings, ...patch };
  api.setSettings(patch);
}

function toggleFav(item) {
  if (!item) return;
  const favs = new Set(settings.favorites || []);
  const on = favs.has(item.path);
  if (on) favs.delete(item.path); else favs.add(item.path);
  persist({ favorites: [...favs] });
  lib.setFavorites(settings.favorites);
  viewer.syncFavBtn && viewer.syncFavBtn();
  toast(on ? t('removedFavorite') : t('addedFavorite'));
  if (sideFilter === 'fav') applyView({ keepScroll: true });
  renderSidebar();
}

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
const sorters = {
  'name-asc': (a, b) => collator.compare(a.rel, b.rel), 'name-desc': (a, b) => collator.compare(b.rel, a.rel),
  'date-desc': (a, b) => b.mtime - a.mtime, 'date-asc': (a, b) => a.mtime - b.mtime,
  'mtime-desc': (a, b) => b.mtime - a.mtime, 'mtime-asc': (a, b) => a.mtime - b.mtime,
  'size-desc': (a, b) => b.size - a.size, 'size-asc': (a, b) => a.size - b.size,
  'duration-desc': (a, b) => (b.duration || 0) - (a.duration || 0),
  'res-desc': (a, b) => (b.w * b.h) - (a.w * a.h),
  'rating-desc': (a, b) => (getRating(b) - getRating(a)) || collator.compare(a.rel, b.rel),
};

function applyView({ keepScroll = false } = {}) {
  const q = $('#filter').value.trim().toLowerCase();
  const minKB = +$('#minSize').value || 0;
  const maxKB = +$('#maxSize').value || 0;
  const minDur = +$('#minDur').value || 0;
  const maxDur = +$('#maxDur').value || 0;
  const minW = +$('#minW').value || 0;
  const minH = +$('#minH').value || 0;
  let items = allItems.slice();
  if (sideFilter === 'fav') items = items.filter((it) => (settings.favorites || []).includes(it.path));
  if (sideFilter === 'dups') items = items.filter((it) => it._dup);
  if (sideFilter.startsWith('col:')) {
    const col = (settings.collections || []).find((c) => c.id === sideFilter.slice(4));
    const set = new Set(col ? col.paths : []);
    items = items.filter((it) => set.has(it.path));
  }
  if (q) items = items.filter((it) => it.rel.toLowerCase().includes(q) || it.name.toLowerCase().includes(q));
  if (minKB) items = items.filter((it) => it.size >= minKB * 1024);
  if (maxKB) items = items.filter((it) => it.size <= maxKB * 1024);
  if (minDur) items = items.filter((it) => (it.duration || 0) >= minDur * 1000);
  if (maxDur) items = items.filter((it) => (it.duration || 0) <= maxDur * 1000);
  if (minW) items = items.filter((it) => it.w >= minW);
  if (minH) items = items.filter((it) => it.h >= minH);
  const minRating = +$('#minRating').value || 0;
  if (minRating > 0) items = items.filter((it) => getRating(it) >= minRating);
  if (minRating < 0) items = items.filter((it) => !getRating(it));
  if (colorFilter) items = items.filter((it) => { const c = colorMap.get(it.path); return c && c.bucket === colorFilter; });
  items.sort(sorters[$('#sort').value] || sorters['name-asc']);
  lib.setFavorites(settings.favorites || []);
  lib.setItems(items, { keepScroll });
  const total = allItems.length;
  $('#folderCount').textContent = q || sideFilter !== 'all'
    ? `${fmtInt(items.length)} ${t('of')} ${plural(total, t('gifOne'), t('gifMany'))}`
    : plural(total, t('gifOne'), t('gifMany'));
  const empty = $('#empty');
  if (!items.length) {
    empty.classList.remove('hidden');
    empty.textContent = total ? t('emptyFilter') : t('emptyFolder');
    if (!total) {
      const b = document.createElement('button'); b.className = 'btn primary'; b.textContent = t('chooseOther');
      b.onclick = chooseFolder; empty.appendChild(b);
    }
  } else empty.classList.add('hidden');
}

async function openFolder(folder, recursive) {
  lib.setItems([]);
  allItems = [];
  sideFilter = 'all';
  $('#homeError').classList.add('hidden');
  $('#loading').classList.remove('hidden');
  showScreen('library');
  const res = await api.scanFolder(folder, recursive);
  $('#loading').classList.add('hidden');
  if (!res.ok) {
    showScreen('home');
    const e = $('#homeError');
    e.textContent = res.error === 'NAO_PASTA' ? t('emptyFolder') : (res.error || t('emptyFolder'));
    e.classList.remove('hidden');
    return;
  }
  currentFolder = res.folder; allItems = res.items; ffmpeg = !!res.ffmpeg;
  colorMap.clear(); colorFilter = null; colorPass++;
  await loadColors();
  syncWatchUi();
  $('#folderName').textContent = res.folder.split(/[\\/]/).filter(Boolean).pop() || res.folder;
  $('#folderName').title = res.folder;
  $('#libRecursive').checked = $('#homeRecursive').checked = recursive;
  applyView();
  renderSidebar();
  if (res.invalid) toast(plural(res.invalid, t('invalidFound1'), t('invalidFoundN')) + '.', true, 4500);
}

async function chooseFolder() {
  const folder = await api.selectFolder();
  if (folder) openFolder(folder, $('#homeRecursive').checked);
}

async function goHome() {
  settings = await api.getSettings();
  renderHome();
  renderSidebar();
  showScreen('home');
}

function renderHome() {
  const box = $('#lastBox');
  if (settings.lastFolder) {
    box.classList.remove('hidden');
    $('#lastPath').textContent = '\u202A' + settings.lastFolder; $('#lastPath').title = settings.lastFolder;
    $('#btnReopen').onclick = () => openFolder(settings.lastFolder, $('#homeRecursive').checked);
    const list = $('#recentList'); list.innerHTML = '';
    for (const p of (settings.recent || []).filter((p) => p !== settings.lastFolder)) {
      const b = document.createElement('button'); b.className = 'last-item'; b.title = p;
      b.innerHTML = '<svg class="i"><use href="#i-folder"/></svg><span></span>'; b.lastChild.textContent = '\u202A' + p;
      b.onclick = () => openFolder(p, $('#homeRecursive').checked); list.appendChild(b);
    }
  } else box.classList.add('hidden');
}

function pathLabel(p) { return (p || '').split(/[\\/]/).filter(Boolean).pop() || p; }

function renderSidebar() {
  const rec = $('#sideRecent'); rec.innerHTML = '';
  const recents = settings.recent || [];
  if (!recents.length) {
    const p = document.createElement('div'); p.className = 'muted'; p.style.padding = '4px 10px'; p.textContent = t('noRecent'); rec.appendChild(p);
  }
  for (const p of recents) {
    const b = document.createElement('button'); b.title = p; b.textContent = pathLabel(p);
    b.onclick = () => openFolder(p, $('#homeRecursive').checked); rec.appendChild(b);
  }
  const sh = $('#shortcutList'); sh.innerHTML = '';
  for (const p of (settings.shortcuts || [])) {
    const b = document.createElement('button'); b.title = p; b.textContent = pathLabel(p);
    b.onclick = () => openFolder(p, $('#homeRecursive').checked);
    b.oncontextmenu = (e) => {
      e.preventDefault();
      persist({ shortcuts: settings.shortcuts.filter((x) => x !== p) });
      renderSidebar();
    };
    sh.appendChild(b);
  }
  const cl = $('#collectionList'); cl.innerHTML = '';
  for (const col of (settings.collections || [])) {
    const b = document.createElement('button');
    b.textContent = `${col.name} (${(col.paths || []).length})`;
    b.classList.toggle('active', sideFilter === 'col:' + col.id);
    b.onclick = () => { sideFilter = 'col:' + col.id; $('#sideAll').classList.remove('active'); $('#sideFav').classList.remove('active'); applyView(); renderSidebar(); };
    b.oncontextmenu = (e) => {
      e.preventDefault();
      persist({ collections: settings.collections.filter((c) => c.id !== col.id) });
      if (sideFilter === 'col:' + col.id) sideFilter = 'all';
      renderSidebar(); applyView();
    };
    cl.appendChild(b);
  }
  $('#sideAll').classList.toggle('active', sideFilter === 'all');
  $('#sideFav').classList.toggle('active', sideFilter === 'fav');
}

function showAbout() {
  $('#aboutVersion').textContent = `${t('version')} ${settings.about?.version || ''}`;
  $('#aboutSite').textContent = t('site');
  $('#aboutRepo').textContent = t('repository');
  $('#aboutDonate').textContent = t('donate');
  $('#about').classList.remove('hidden');
}
function hideAbout() { $('#about').classList.add('hidden'); }

function showCtx(e, i) {
  const item = lib.items[i]; if (!item) return;
  const menu = $('#ctx');
  menu.innerHTML = '';
  const add = (label, fn) => { const b = document.createElement('button'); b.textContent = label; b.onclick = () => { menu.classList.add('hidden'); fn(); }; menu.appendChild(b); };
  add(t('open'), () => lib.onOpen(i));
  add(t('favorites'), () => toggleFav(item));
  add(t('copyTo'), () => api.copyTo([item.path]).then((r) => { if (r.ok) toast(t('copied')); }));
  add(t('reveal'), () => api.reveal(item.path));
  add(t('copyFile') + '  (Ctrl+C)', () => copyFiles([item]));
  add(t('moveToTrash') + '  (Del)', () => trashItems(lib.selected.has(i) ? lib.selectedItems() : [item]));
  if (item.valid) add(t('aiTools'), () => openAiFor(i));
  const stars = document.createElement('div'); stars.className = 'stars ctx-stars';
  for (let k = 1; k <= 5; k++) {
    const b = document.createElement('button'); b.type = 'button'; b.textContent = '★'; b.title = t('rateN').replace('{n}', k);
    b.classList.toggle('on', k <= getRating(item));
    b.onclick = (ev) => { ev.stopPropagation(); menu.classList.add('hidden'); setRating(item, getRating(item) === k ? 0 : k); };
    stars.appendChild(b);
  }
  menu.appendChild(stars);
  add(t('compare'), () => { lib.toggleSelect(i); });
  for (const col of (settings.collections || [])) {
    add(`${t('addToCollection')}: ${col.name}`, () => {
      const paths = new Set(col.paths || []);
      paths.add(item.path);
      persist({ collections: settings.collections.map((c) => c.id === col.id ? { ...c, paths: [...paths] } : c) });
      renderSidebar();
    });
  }
  menu.style.left = e.clientX + 'px'; menu.style.top = e.clientY + 'px';
  menu.classList.remove('hidden');
  const r = menu.getBoundingClientRect();
  if (r.right > innerWidth - 4) menu.style.left = Math.max(4, innerWidth - r.width - 4) + 'px';
  if (r.bottom > innerHeight - 4) menu.style.top = Math.max(4, innerHeight - r.height - 4) + 'px';
}

$('#btnSelect').onclick = chooseFolder;
$('#btnChange').onclick = () => { lib.setExternalPause(false); goHome(); };
$('#filter').addEventListener('input', () => applyView());
$('#sort').addEventListener('change', () => { persist({ sort: $('#sort').value }); applyView(); });
let rowTimer = 0;
$('#rowSize').addEventListener('input', () => {
  lib.setRowHeight(+$('#rowSize').value);
  clearTimeout(rowTimer); rowTimer = setTimeout(() => persist({ rowHeight: +$('#rowSize').value }), 400);
});
$('#libRecursive').addEventListener('change', () => { const v = $('#libRecursive').checked; $('#homeRecursive').checked = v; persist({ recursive: v }); if (currentFolder) openFolder(currentFolder, v); });
$('#homeRecursive').addEventListener('change', () => { const v = $('#homeRecursive').checked; $('#libRecursive').checked = v; persist({ recursive: v }); });
$('#btnAdv').onclick = () => $('#advSearch').classList.toggle('hidden');
for (const id of ['#minSize', '#maxSize', '#minDur', '#maxDur', '#minW', '#minH']) {
  $(id).addEventListener('change', () => applyView({ keepScroll: true }));
}
$('#btnClearAdv').onclick = () => {
  for (const id of ['#minSize', '#maxSize', '#minDur', '#maxDur', '#minW', '#minH']) $(id).value = '';
  applyView();
};
$('#sideAll').onclick = () => { sideFilter = 'all'; applyView(); renderSidebar(); };
$('#sideFav').onclick = () => { sideFilter = 'fav'; applyView(); renderSidebar(); };
$('#btnPin').onclick = () => {
  if (!currentFolder) return;
  const shortcuts = [currentFolder, ...(settings.shortcuts || []).filter((p) => p !== currentFolder)].slice(0, 12);
  persist({ shortcuts }); renderSidebar(); toast(t('shortcutAdded'));
};
$('#btnNewCol').onclick = () => {
  const name = $('#newColName').value.trim();
  if (!name) return;
  const col = { id: Math.random().toString(36).slice(2, 10), name, paths: lib.selectedItems().map((it) => it.path) };
  persist({ collections: [...(settings.collections || []), col] });
  $('#newColName').value = '';
  renderSidebar();
};
$('#hoverOnly').addEventListener('change', () => { persist({ hoverOnly: $('#hoverOnly').checked }); lib.setHoverOnly($('#hoverOnly').checked); });
$('#themeSel').addEventListener('change', () => { persist({ theme: $('#themeSel').value }); applyTheme($('#themeSel').value); });
function onLang(id) { settings.lang = id; setLang(resolveLang(id, settings.systemLangs)); persist({ lang: id }); fillLangSelects(); applyView({ keepScroll: true }); renderHome(); renderSidebar(); renderColorFilter(); syncUpdateUi(); if (viewer.isOpen) { viewer.updateUi(); viewer.syncModeUi(); viewer.syncLoopUi(); viewer.syncRating(); } }
$('#homeLang').addEventListener('change', () => onLang($('#homeLang').value));
$('#langSel').addEventListener('change', () => onLang($('#langSel').value));
$('#btnAbout').onclick = showAbout;
$('#btnHomeAbout').onclick = showAbout;
$('#aboutClose').onclick = hideAbout;
$('#about').addEventListener('click', (e) => { if (e.target === $('#about')) hideAbout(); });
$('#aboutSite').onclick = () => api.openExternal(aboutLinks.site);
$('#aboutRepo').onclick = () => api.openExternal(aboutLinks.repo);
$('#aboutDonate').onclick = () => api.openExternal(aboutLinks.donate);

$('#btnCompare').onclick = () => {
  const sel = lib.selectedItems();
  if (sel.length !== 2) { toast(t('needTwo'), true); return; }
  lib.setExternalPause(true);
  compare.open(sel[0], sel[1]);
};
$('#cmpClose').addEventListener('click', () => lib.setExternalPause(false));
$('#btnCopy').onclick = async () => {
  const items = lib.selectedItems();
  const paths = items.length ? items.map((it) => it.path) : (lib.items[lib.focused] ? [lib.items[lib.focused].path] : []);
  if (!paths.length) return;
  const r = await api.copyTo(paths);
  if (r.ok) toast(t('copied'));
};
$('#sideDup').onclick = async () => {
  if (!allItems.length) return;
  toast(t('detectDuplicates') + '…');
  const hashes = await api.hashFiles(allItems.filter((it) => it.valid).map((it) => it.path));
  const groups = new Map();
  for (const h of hashes) {
    if (!h.hash) continue;
    if (!groups.has(h.hash)) groups.set(h.hash, []);
    groups.get(h.hash).push(h.path);
  }
  const dups = [...groups.values()].filter((g) => g.length > 1);
  const dupSet = new Set(dups.flat());
  for (const it of allItems) it._dup = dupSet.has(it.path);
  if (!dups.length) { toast(t('noDuplicates')); sideFilter = 'all'; }
  else { toast(dups.length + ' ' + t('duplicatesFound')); sideFilter = 'dups'; }
  applyView(); renderSidebar();
};

document.addEventListener('click', (e) => {
  $('#ctx').classList.add('hidden');
  if (!e.target.closest('#btnTools')) $('#toolsMenu').classList.add('hidden');
});

document.addEventListener('keydown', (e) => {
  if (e.key === 'F11') {
    e.preventDefault();
    // Se o processo principal já tratou o F11 (before-input-event), este evento não chega.
    toggleFullscreen();
    return;
  }
  if (e.key === 'Escape') {
    e.preventDefault();
    onEscape();
    return;
  }
  if (e.key === 'F5' && !anySheetOpen()) { e.preventDefault(); startSlideshow(); return; }
  if (viewer.isOpen || compare.isOpen || slideshow.isOpen || anySheetOpen()) return;
  if ($('#library').classList.contains('hidden')) return;
  const typing = isTyping(e.target);
  if (!typing && (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'c') { e.preventDefault(); copyFiles(targetItems()); return; }
  if (!typing && (e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'b') { e.preventDefault(); setSidebarCollapsed(!sidebarCollapsed(), { focus: document.activeElement === $('#sideCollapse') || document.activeElement === $('#sideExpand') }); return; }
  if (!typing && e.key === 'Delete') { e.preventDefault(); trashItems(targetItems()); return; }
  if (!typing && !e.ctrlKey && !e.altKey && /^[0-5]$/.test(e.key)) { const it = lib.items[lib.focused]; if (it && document.activeElement && document.activeElement.classList.contains('tile')) { e.preventDefault(); setRating(it, +e.key); } return; }
  if (e.key === '/' && !/input|textarea|select/i.test(e.target.tagName)) { e.preventDefault(); $('#filter').focus(); return; }
  if (/input|textarea/i.test(e.target.tagName)) return;
  if (e.key === 'f' || e.key === 'F') {
    const item = lib.items[lib.focused] || lib.items[0];
    if (item) toggleFav(item);
    e.preventDefault();
  }
  if (e.key === 'ArrowLeft') { e.preventDefault(); lib.moveFocus(-1, 0); }
  if (e.key === 'ArrowRight') { e.preventDefault(); lib.moveFocus(1, 0); }
  if (e.key === 'ArrowUp') { e.preventDefault(); lib.moveFocus(0, -1); }
  if (e.key === 'ArrowDown') { e.preventDefault(); lib.moveFocus(0, 1); }
  if (e.key === 'Enter' && document.activeElement && !document.activeElement.classList.contains('tile')) {
    const el = document.querySelector('.tile:focus');
    if (el) lib.onOpen(+el.dataset.i);
  }
});

let dragDepth = 0;
window.addEventListener('dragenter', (e) => { e.preventDefault(); dragDepth++; if (!screens.home.classList.contains('hidden')) $('#dropHint').classList.remove('hidden'); });
window.addEventListener('dragleave', () => { if (--dragDepth <= 0) { dragDepth = 0; $('#dropHint').classList.add('hidden'); } });
window.addEventListener('dragover', (e) => e.preventDefault());
window.addEventListener('drop', (e) => {
  e.preventDefault(); dragDepth = 0; $('#dropHint').classList.add('hidden');
  const f = e.dataTransfer.files && e.dataTransfer.files[0];
  if (f) openFolder(api.pathForFile(f), $('#homeRecursive').checked);
});

api.onMeta((batch) => {
  const map = new Map(batch.map((x) => [x.path, x]));
  for (const it of allItems) {
    const u = map.get(it.path);
    if (u) { it.duration = u.duration; it.frames = u.frames; }
  }
});
api.onMenu('about', showAbout);
api.onMenu('open-folder', chooseFolder);
api.onMenu('theme', (theme) => { persist({ theme }); applyTheme(theme); });

// ---------- 0.3.0: lixeira, área de transferência, cores, pasta monitorada, ferramentas ----------
function targetItems() {
  const sel = lib.selectedItems();
  if (sel.length) return sel;
  const it = lib.items[lib.focused];
  return it && document.activeElement && document.activeElement.classList.contains('tile') ? [it] : [];
}
async function copyFiles(items) {
  if (!items.length) return;
  const r = await api.copyFilesToClipboard(items.map((it) => it.path));
  if (r && r.ok) toast(items.length === 1 ? t('fileCopied') : t('filesCopied').replace('{n}', items.length));
  else toast(t('copyFail') + (r && r.error ? ': ' + r.error : ''), true);
}
async function trashItems(items) {
  items = (items || []).filter(Boolean);
  if (!items.length) return false;
  const r = await api.trashMove(items.map((it) => it.path));
  if (!r || !r.moved || !r.moved.length) { toast(t('trashFail') + (r && r.failed && r.failed[0] ? ': ' + r.failed[0].error : ''), true); return false; }
  const gone = new Set(r.moved.map((m) => m.original));
  allItems = allItems.filter((it) => !gone.has(it.path));
  lib.clearSelect();
  applyView({ keepScroll: true });
  toast(t('movedToTrash').replace('{n}', r.moved.length), false, 4500);
  if (r.failed && r.failed.length) toast(t('trashFail') + ': ' + r.failed.map((f) => f.error).join(', '), true, 6000);
  setTrashCount(await trashUI.count());
  return true;
}
function setTrashCount(n) { const b = $('#trashCount'); b.textContent = n; b.classList.toggle('hidden', !n); }

// rescan sem perder filtros/rolagem (pasta monitorada, itens salvos/restaurados)
let refreshing = null, refreshAgain = false;
async function refreshFolder() {
  if (!currentFolder) return;
  if (refreshing) { refreshAgain = true; return refreshing; }
  refreshing = (async () => {
    const folder = currentFolder;
    const res = await api.scanFolder(folder, $('#libRecursive').checked);
    if (!res.ok || folder !== currentFolder) return;
    const before = new Set(allItems.map((it) => it.path));
    allItems = res.items;
    const added = allItems.filter((it) => !before.has(it.path)).length;
    await loadColors();
    applyView({ keepScroll: true });
    if (added) log('info', `biblioteca: ${added} arquivo(s) novo(s) em "${folder}"`);
  })().finally(() => { refreshing = null; if (refreshAgain) { refreshAgain = false; refreshFolder(); } });
  return refreshing;
}
let changeTimer = 0;
api.onLibraryChanged((info) => {
  if (!info || !insideCurrent(info.folder) && info.folder !== currentFolder) return;
  clearTimeout(changeTimer); changeTimer = setTimeout(() => refreshFolder(), 150);
});
api.onWatchError((info) => toast(t('watchError').replace('{f}', info.folder || '') + (info.error ? ' (' + info.error + ')' : ''), true, 7000));
function syncWatchUi() { $('#watchFolder').checked = !!(currentFolder && (settings.watched || []).includes(currentFolder)); }
$('#watchFolder').addEventListener('change', () => {
  if (!currentFolder) return;
  const set = new Set(settings.watched || []);
  if ($('#watchFolder').checked) set.add(currentFolder); else set.delete(currentFolder);
  persist({ watched: [...set] });
  toast($('#watchFolder').checked ? t('watchOn') : t('watchOff'));
});

async function loadColors() {
  try {
    const got = await api.colorsGet(allItems.filter((it) => it.valid).map((it) => ({ path: it.path, mtime: it.mtime, size: it.size })));
    for (const [p, c] of Object.entries(got || {})) colorMap.set(p, c);
  } catch {}
  renderColorFilter();
}
function renderColorFilter() {
  const box = $('#colorFilter');
  const counts = {}; for (const c of colorMap.values()) counts[c.bucket] = (counts[c.bucket] || 0) + 1;
  if (!box.firstChild) {
    const all = document.createElement('button'); all.type = 'button'; all.className = 'all'; all.dataset.c = ''; box.appendChild(all);
    for (const b of BUCKETS) { const x = document.createElement('button'); x.type = 'button'; x.dataset.c = b; x.style.background = COLOR_SWATCH[b]; box.appendChild(x); }
    box.addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) setColorFilter(b.dataset.c || null); });
  }
  for (const b of box.children) {
    const c = b.dataset.c;
    b.classList.toggle('on', (c || null) === colorFilter);
    if (!c) { b.textContent = t('colorAny'); continue; }
    b.title = `${t('color_' + c)} (${counts[c] || 0})`; b.setAttribute('aria-label', b.title);
  }
}
function setColorFilter(c) {
  colorFilter = c; renderColorFilter(); applyView();
  if (c) computeMissingColors();
}
// passa em segundo plano pelos itens sem cor (worker, um por vez), só quando um filtro de cor é usado
async function computeMissingColors() {
  const pass = ++colorPass;
  const todo = allItems.filter((it) => it.valid && !colorMap.has(it.path));
  if (!todo.length) return;
  const prog = $('#colorProgress'); prog.classList.remove('hidden');
  let done = 0, lastApply = performance.now();
  for (const it of todo) {
    if (pass !== colorPass) break;
    prog.textContent = t('colorAnalyzing').replace('{d}', done).replace('{n}', todo.length);
    try {
      const r = await api.readFile(it.path);
      const c = r && r.ok ? await dominantColor(r.data, /\.webp$/i.test(it.path) ? 'image/webp' : 'image/gif') : null;
      if (pass !== colorPass) break;
      if (c) rememberColor(it, c);
    } catch {}
    done++;
    if (performance.now() - lastApply > 1500) { lastApply = performance.now(); applyView({ keepScroll: true }); }
  }
  prog.classList.add('hidden');
  if (pass === colorPass) applyView({ keepScroll: true });
}
$('#minRating').addEventListener('change', () => applyView());

function startSlideshow() {
  if ($('#library').classList.contains('hidden') || !lib.items.some((it) => it.valid)) { toast(t('slideshowEmpty'), true); return; }
  if (viewer.isOpen) viewer.close();
  lib.setExternalPause(true);
  const sel = lib.selectedItems();
  const list = sel.length >= 2 ? sel : lib.items;
  slideshow.open(list, sel.length >= 2 ? 0 : Math.max(0, lib.focused || 0));
}
$('#btnSlideshow').onclick = startSlideshow;
api.onMenu('slideshow', startSlideshow);

async function openAiFor(i) {
  const it = lib.items[i];
  if (!it || !it.valid) { toast(t('aiPickFirst'), true); return; }
  lib.setExternalPause(true);
  await viewer.open(lib.items, i);
  if (viewer.n > 0) aiUI.open(viewer);
}
function toolAction(act) {
  $('#toolsMenu').classList.add('hidden');
  if (act === 'web') webUI.open();
  else if (act === 'ai') { if (viewer.isOpen && viewer.n > 0) aiUI.open(viewer); else openAiFor(lib.focused || 0); }
  else if (act === 'create-images') createUI.open('images');
  else if (act === 'create-video') createUI.open('video');
  else if (act === 'merge') { if (lib.selectedItems().length < 2) toast(t('mergeHint'), true, 5000); createUI.open('merge'); }
  else if (act === 'trash') trashUI.open();
}
$('#btnTools').addEventListener('click', (e) => { e.stopPropagation(); $('#toolsMenu').classList.toggle('hidden'); });
$('#toolsMenu').addEventListener('click', (e) => { const b = e.target.closest('[data-act]'); if (b) toolAction(b.dataset.act); });
$('#sideTrash').onclick = () => trashUI.open();
api.onMenu('web-import', () => webUI.open());
api.onMenu('create', () => createUI.open());
api.onMenu('trash', () => trashUI.open());
api.onMenu('ai', () => toolAction('ai'));

// atualizações
async function syncUpdateUi() {
  let info = null; try { info = await api.updateInfo(); } catch {}
  const priv = !info || info.private;
  $('#autoUpdate').checked = !!settings.autoUpdate && !priv; $('#autoUpdate').disabled = priv;
  $('#updateNote').textContent = priv ? t('updatePrivateShort') : '';
}
$('#autoUpdate').addEventListener('change', () => persist({ autoUpdate: $('#autoUpdate').checked }));
$('#btnCheckUpdates').onclick = async () => { const r = await api.checkUpdates(); if (r && r.message) $('#updateNote').textContent = r.message; };
api.onMenu('update-result', (r) => { if (r && r.message) $('#updateNote').textContent = r.message; });

// "Abrir com" / arquivo passado na linha de comando / segunda instância
async function openFileDirect(f) {
  if (!f) return;
  const dir = f.replace(/[\\/][^\\/]*$/, '');
  if (slideshow.isOpen) slideshow.close();
  if (viewer.isOpen) viewer.close();
  for (let k = 0; k < 6 && anySheetOpen(); k++) closeTopSheet();
  if (currentFolder !== dir || !allItems.some((it) => it.path === f)) await openFolder(dir, false);
  const i = lib.items.findIndex((it) => it.path === f);
  if (i >= 0) { lib.setExternalPause(true); viewer.open(lib.items, i); }
  else toast(t('openFailToast').replace('{name}', f.split(/[\\/]/).pop()), true, 6000);
}
api.onOpenFile((f) => openFileDirect(f));

(async function init() {
  settings = await api.getSettings();
  if (settings.about) aboutLinks = { site: settings.about.site, repo: settings.about.repo, donate: settings.about.donate };
  ffmpeg = !!settings.ffmpeg;
  setLang(settings.langResolved || resolveLang(settings.lang, settings.systemLangs));
  fillLangSelects();
  applyTheme(settings.theme || 'dark');
  setSidebarCollapsed(!!settings.sidebarCollapsed, { save: false, animate: false });
  $('#sort').value = settings.sort || 'name-asc';
  $('#rowSize').value = settings.rowHeight || 220; lib.rowHeight = settings.rowHeight || 220;
  $('#homeRecursive').checked = $('#libRecursive').checked = !!settings.recursive;
  $('#hoverOnly').checked = !!settings.hoverOnly; lib.setHoverOnly(!!settings.hoverOnly);
  lib.setFavorites(settings.favorites || []);
  renderHome();
  renderSidebar();
  renderColorFilter();
  syncUpdateUi();
  trashUI.count().then(setTrashCount);
  showScreen('home');
  const pending = await api.takeOpenFile();
  if (pending) openFileDirect(pending);
})();
