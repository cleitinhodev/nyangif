// NyanGIF — montagem da lista de links do download em lote (lista colada ou sequência com {n}).
export const BATCH_MAX = 500;

export function parseList(text) {
  const out = []; const seen = new Set();
  for (let raw of String(text || '').split(/[\s;,]+/)) {
    raw = raw.trim().replace(/^[<("']+|[>)"']+$/g, '');
    if (!/^https?:\/\/[^\s/]+/i.test(raw)) continue;
    let u; try { u = new URL(raw).href; } catch { continue; }
    if (seen.has(u)) continue; seen.add(u); out.push(u);
  }
  return out;
}

// letras em base 26 "bijetiva": a..z, aa..az, ba..
function alphaToNum(s) { let n = 0; for (const ch of s.toLowerCase()) { const c = ch.charCodeAt(0) - 96; if (c < 1 || c > 26) return NaN; n = n * 26 + c; } return n; }
function numToAlpha(n, upper) { let s = ''; while (n > 0) { const r = (n - 1) % 26; s = String.fromCharCode(97 + r) + s; n = Math.floor((n - 1) / 26); } return upper ? s.toUpperCase() : s; }

// Retorna { urls, error } — error: 'NO_N' | 'BAD_RANGE' | 'TOO_MANY'
export function buildSequence(template, { type = 'num', from = '1', to = '10', step = 1, pad = 0 } = {}) {
  template = String(template || '').trim();
  if (!/\{n\}/i.test(template)) return { urls: [], error: 'NO_N' };
  if (!/^https?:\/\//i.test(template)) return { urls: [], error: 'BAD_URL' };
  const st = Math.max(1, Math.floor(+step || 1));
  let a, b, fmt;
  if (type === 'alpha') {
    from = String(from).trim(); to = String(to).trim();
    a = alphaToNum(from); b = alphaToNum(to);
    const upper = from !== '' && from === from.toUpperCase();
    fmt = (n) => numToAlpha(n, upper);
  } else {
    a = parseInt(from, 10); b = parseInt(to, 10);
    const p = Math.max(0, Math.min(8, Math.floor(+pad || 0)));
    fmt = (n) => (n < 0 ? '-' : '') + String(Math.abs(n)).padStart(p, '0');
  }
  if (!Number.isFinite(a) || !Number.isFinite(b)) return { urls: [], error: 'BAD_RANGE' };
  const dir = a <= b ? 1 : -1;
  const count = Math.floor(Math.abs(b - a) / st) + 1;
  if (count > BATCH_MAX) return { urls: [], error: 'TOO_MANY', count };
  const urls = [];
  for (let k = 0, n = a; k < count; k++, n += dir * st) urls.push(template.replace(/\{n\}/gi, encodeURIComponent(fmt(n))));
  return { urls, error: null };
}
