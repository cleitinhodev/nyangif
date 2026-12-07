// NyanGIF — mapeia GIFs/WebPs numa página HTML, sem executar nada dela.
// Fontes: <img src/srcset/data-*>, <source>, <a href>, og:image/twitter:image, <link rel=image_src|preload>,
// url(...) em style/<style>, atributos lazy (data-src, data-original, data-gif…) e URLs em JSON/scripts inline.

const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', sol: '/', colon: ':', period: '.', quest: '?', equals: '=', num: '#', percnt: '%' };
function decodeEntities(s) {
  return String(s).replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);?/gi, (m, e) => {
    if (e[0] === '#') { const n = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10); return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : m; }
    const v = ENT[e.toLowerCase()]; return v != null ? v : m;
  });
}
const ANIM_EXT = /\.(gif|webp)$/i;
const OTHER_IMG_EXT = /\.(jpe?g|png|svg|avif|bmp|ico|tiff?|heic|mp4|webm|mov|m4v|js|css|json|html?|php|xml|woff2?|ttf)$/i;
const HINT = /(?:[?&](?:format|fm|type|ext)=(?:gif|webp))|\.(?:gif|webp)(?:[?#/]|$)/i;

function classify(u) {
  let p; try { p = new URL(u); } catch { return null; }
  const pathName = decodeURIComponent(p.pathname).toLowerCase();
  if (ANIM_EXT.test(pathName)) return 'sure';
  if (HINT.test(p.search) || /\/(gif|webp)(\/|$)/i.test(pathName)) return 'hint';
  if (OTHER_IMG_EXT.test(pathName)) return null;
  return 'unsure'; // sem extensão: será conferido pelo conteúdo
}
function parseSrcset(v) {
  // "a.gif 1x, b.gif 2x" / "a.webp 320w, b.webp 640w" — URLs podem conter vírgulas (sem espaço depois)
  const out = []; const s = String(v).trim(); let i = 0;
  while (i < s.length) {
    while (i < s.length && /[\s,]/.test(s[i])) i++;
    let j = i; while (j < s.length && !/\s/.test(s[j])) j++;
    let url = s.slice(i, j); let desc = '';
    if (url.endsWith(',')) { url = url.replace(/,+$/, ''); }
    else { let k = j; while (k < s.length && s[k] !== ',') k++; desc = s.slice(j, k).trim(); j = k + 1; }
    if (url) { const m = /^(\d+(?:\.\d+)?)([wx])$/.exec(desc); out.push({ url, w: m ? (m[2] === 'w' ? +m[1] : +m[1] * 1000) : 0 }); }
    i = j;
  }
  return out;
}
const CSS_URL = /url\(\s*(?:"([^"]*)"|'([^']*)'|([^)\s]*))\s*\)/gi;
const TAG = /<([a-zA-Z][\w:-]*)((?:\s+[^\s"'>\/=]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'=<>`]+))?)*)\s*\/?>/g;
const ATTR = /([^\s"'>\/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
const META_KEYS = new Set(['og:image', 'og:image:url', 'og:image:secure_url', 'twitter:image', 'twitter:image:src', 'og:video:url']);

function extractCandidates(html, baseUrl) {
  html = String(html || '');
  let base = baseUrl;
  const bm = /<base\s[^>]*href\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(html);
  if (bm) { try { base = new URL(decodeEntities(bm[1] || bm[2] || bm[3]), baseUrl).href; } catch {} }
  const found = new Map();
  let title = '';
  const tm = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html); if (tm) title = decodeEntities(tm[1]).replace(/\s+/g, ' ').trim().slice(0, 140);

  const add = (raw, source, { force = false, width = 0 } = {}) => {
    if (!raw) return;
    let v = decodeEntities(String(raw).trim()).replace(/\\\//g, '/');
    if (!v || /^(data|javascript|blob|about|mailto|tel):/i.test(v) || v.startsWith('#')) return;
    let abs; try { abs = new URL(v, base); } catch { return; }
    if (abs.protocol !== 'http:' && abs.protocol !== 'https:') return;
    abs.hash = '';
    const url = abs.href;
    const kind = classify(url);
    if (!kind) return;
    if (kind === 'unsure' && !force) return;
    const prev = found.get(url);
    if (prev) { if (!prev.sources.includes(source)) prev.sources.push(source); if (width > prev.width) prev.width = width; return; }
    found.set(url, { url, source, sources: [source], certainty: kind, width });
  };
  const addSrcset = (v, source) => {
    const list = parseSrcset(v); if (!list.length) return;
    // de um srcset, fica só a maior variante (as outras são a mesma imagem em outra resolução)
    const animated = list.filter((x) => classify(new URL(x.url, base).href) !== null);
    const best = (animated.length ? animated : list).sort((a, b) => b.w - a.w)[0];
    add(best.url, source, { force: true, width: best.w });
  };

  let m; TAG.lastIndex = 0;
  while ((m = TAG.exec(html))) {
    const tag = m[1].toLowerCase(); const attrs = {};
    let a; ATTR.lastIndex = 0;
    while ((a = ATTR.exec(m[2] || ''))) attrs[a[1].toLowerCase()] = a[2] != null ? a[2] : a[3] != null ? a[3] : (a[4] || '');
    if (tag === 'img' || tag === 'source' || tag === 'image') {
      const src = tag === 'source' ? 'source' : 'img';
      // com srcset, o src é só a variante de reserva (1x) da mesma imagem: fica apenas a maior do srcset
      const hasSet = attrs.srcset && parseSrcset(attrs.srcset).length;
      if (attrs.src && !hasSet) add(attrs.src, src, { force: true });
      if (attrs['xlink:href']) add(attrs['xlink:href'], src, { force: true });
      if (hasSet) addSrcset(attrs.srcset, src);
    } else if (tag === 'a' || tag === 'area') {
      if (attrs.href) add(attrs.href, 'link');
    } else if (tag === 'meta') {
      const key = (attrs.property || attrs.name || '').toLowerCase();
      if (META_KEYS.has(key) && attrs.content) add(attrs.content, 'og', { force: true });
    } else if (tag === 'link') {
      const rel = (attrs.rel || '').toLowerCase();
      if ((rel.includes('image_src') || (rel.includes('preload') && (attrs.as || '').toLowerCase() === 'image')) && attrs.href) add(attrs.href, 'link', { force: true });
      if (attrs.imagesrcset) addSrcset(attrs.imagesrcset, 'link');
    }
    for (const [k, v] of Object.entries(attrs)) {
      if (!v) continue;
      if (k === 'style') { let c; CSS_URL.lastIndex = 0; while ((c = CSS_URL.exec(decodeEntities(v)))) add(c[1] || c[2] || c[3], 'css', { force: tag !== 'a' }); continue; }
      if (k.startsWith('data-') || k === 'lowsrc' || k === 'poster' || k === 'background') {
        if (/srcset/.test(k)) addSrcset(v, 'lazy');
        else if (/^(https?:)?\/\/|^\/|^\.\.?\/|^[\w%.-]+\.(gif|webp)/i.test(decodeEntities(v).trim())) {
          add(v, 'lazy', { force: tag === 'img' && /src|original|lazy|gif|webp|url|image|full|large|animated/.test(k) });
        }
      }
    }
  }
  // <style> ... url(...)
  const styleRe = /<style[^>]*>([\s\S]*?)<\/style>/gi; let st;
  while ((st = styleRe.exec(html))) { let c; CSS_URL.lastIndex = 0; while ((c = CSS_URL.exec(st[1]))) add(c[1] || c[2] || c[3], 'css'); }
  // URLs dentro de JSON/scripts inline (com barras escapadas \/ ou \u002F)
  const plain = html.replace(/\\u002[fF]/g, '/').replace(/\\\//g, '/').replace(/\\u0026/gi, '&');
  const JSON_URL = /(?:https?:)?\/\/[^\s"'<>()\\]+?\.(?:gif|webp)(?:\?[^\s"'<>()\\]*)?(?=["'\s<>)\\,;\]}]|$)/gi;
  let j; while ((j = JSON_URL.exec(plain))) add(j[0], 'json');
  return { title, base, candidates: [...found.values()] };
}

// Reconhece páginas de verificação/login (não contornamos: o usuário deve abrir no navegador).
const CHALLENGE = /cf-browser-verification|challenge-platform|cf_chl_|__cf_chl|Just a moment\.\.\.|Attention Required!|g-recaptcha|h-captcha|hcaptcha\.com|recaptcha\/api|data-sitekey|Checking your browser|DDoS protection by|px-captcha|captcha-delivery/i;
const LOGIN = /<input[^>]+type\s*=\s*["']?password/i;
function detectBlock(status, html) {
  const s = String(html || '').slice(0, 300000);
  if (CHALLENGE.test(s)) return 'CAPTCHA';
  if (status === 401 || status === 407) return 'LOGIN';
  if (status === 403 || status === 429 || status === 451 || status === 503) return 'BLOCKED_' + status;
  if (LOGIN.test(s) && s.length < 60000 && !/<img[^>]+\.(gif|webp)/i.test(s)) return 'LOGIN';
  return null;
}
module.exports = { extractCandidates, parseSrcset, decodeEntities, classify, detectBlock };
