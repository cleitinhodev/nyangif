import { $, fmtInt, plural, toast } from './util.js';
import { t, setLang, applyI18n, LANGS, getLang } from './i18n.js';
import { Library } from './library.js';
import { Viewer } from './viewer.js';
import { Compare } from './compare.js';
import { installFullscreen, isAnyFullscreen, exitAllFullscreen, toggleFullscreen } from './fullscreen.js';
import { installGlobalHandlers, log } from './log.js';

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

const lib = new Library({
  scrollEl: $('#scroll'), canvasEl: $('#canvas'), api,
  onOpen: (i) => { lib.setExternalPause(true); viewer.open(lib.items, i); },
  onFav: (item) => toggleFav(item),
});
lib.onContext = (e, i) => showCtx(e, i);
const viewer = new Viewer(api, {
  onClose: (i) => { lib.setExternalPause(false); lib.scrollToIndex(i); },
  onFav: (item) => toggleFav(item),
  isFav,
  onEscape: () => onEscape(),
});
const compare = new Compare(api, { onClose: () => lib.setExternalPause(false) });
installFullscreen(api);
window.__giflib = { lib, viewer, compare, get settings() { return settings; } };

async function onEscape(info = {}) {
  if (onEscape._lock) return;
  onEscape._lock = true;
  try {
    if (info.windowWasFullscreen || await isAnyFullscreen()) {
      await exitAllFullscreen();
      return;
    }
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
  for (const sel of [$('#homeLang'), $('#langSel')]) {
    sel.innerHTML = LANGS.map((l) => `<option value="${l.id}">${l.label}</option>`).join('');
    sel.value = getLang();
  }
}

function applyTheme(theme) {
  document.body.dataset.theme = theme === 'light' ? 'light' : 'dark';
  $('#themeSel').value = document.body.dataset.theme;
}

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
  $('#aboutVersion').textContent = `${t('version')} ${settings.about?.version || '0.2.0'}`;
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
function onLang(id) { setLang(id); persist({ lang: id }); fillLangSelects(); applyView({ keepScroll: true }); renderHome(); renderSidebar(); }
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

document.addEventListener('click', () => $('#ctx').classList.add('hidden'));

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
  if (viewer.isOpen || compare.isOpen) return;
  if ($('#library').classList.contains('hidden')) return;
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

(async function init() {
  settings = await api.getSettings();
  if (settings.about) aboutLinks = { site: settings.about.site, repo: settings.about.repo, donate: settings.about.donate };
  ffmpeg = !!settings.ffmpeg;
  setLang(settings.lang || 'pt-BR');
  fillLangSelects();
  applyTheme(settings.theme || 'dark');
  $('#sort').value = settings.sort || 'name-asc';
  $('#rowSize').value = settings.rowHeight || 220; lib.rowHeight = settings.rowHeight || 220;
  $('#homeRecursive').checked = $('#libRecursive').checked = !!settings.recursive;
  $('#hoverOnly').checked = !!settings.hoverOnly; lib.setHoverOnly(!!settings.hoverOnly);
  lib.setFavorites(settings.favorites || []);
  renderHome();
  renderSidebar();
  showScreen('home');
})();
