// NyanGIF — localização do ffmpeg e conversões que dependem dele (vídeo -> GIF/WebP).
const fs = require('fs');
const path = require('path');
const { spawn, execFileSync } = require('child_process');

let cache = { at: 0, value: undefined };
function candidates() {
  const out = [];
  if (process.env.GIFLIB_FFMPEG) out.push(process.env.GIFLIB_FFMPEG);
  out.push('ffmpeg');
  if (process.platform === 'win32') {
    const e = process.env;
    const add = (...p) => { if (p.every(Boolean)) out.push(path.join(...p)); };
    add(e.LOCALAPPDATA, 'Microsoft', 'WinGet', 'Links', 'ffmpeg.exe');
    add(e.ProgramFiles, 'ffmpeg', 'bin', 'ffmpeg.exe');
    add('C:\\ffmpeg', 'bin', 'ffmpeg.exe');
    add(e.ProgramData, 'chocolatey', 'bin', 'ffmpeg.exe');
    add(e.USERPROFILE, 'scoop', 'shims', 'ffmpeg.exe');
  }
  return out;
}
function findFfmpeg() {
  if (process.env.GIFLIB_NO_FFMPEG) return null; // teste: simula ffmpeg ausente
  if (Date.now() - cache.at < 30000 && cache.value !== undefined) return cache.value;
  let found = null;
  for (const c of candidates()) {
    if (c !== 'ffmpeg' && !fs.existsSync(c)) continue;
    try { execFileSync(c, ['-version'], { timeout: 5000, stdio: 'ignore', windowsHide: true }); found = c; break; } catch {}
  }
  cache = { at: Date.now(), value: found };
  return found;
}
const parseTime = (s) => { const m = /(\d+):(\d+):(\d+(?:\.\d+)?)/.exec(s); return m ? (+m[1]) * 3600 + (+m[2]) * 60 + parseFloat(m[3]) : 0; };

function probe(ff, file) {
  return new Promise((resolve) => {
    const p = spawn(ff, ['-hide_banner', '-i', file], { windowsHide: true });
    let err = '';
    p.stderr.on('data', (d) => { err += d; if (err.length > 20000) err = err.slice(-20000); });
    p.on('error', (e) => resolve({ ok: false, error: e.message }));
    p.on('close', () => {
      const dur = /Duration:\s*(\d+:\d+:\d+(?:\.\d+)?)/.exec(err);
      const v = /Stream #[^\n]*Video:[^\n]*?(\d{2,5})x(\d{2,5})/.exec(err);
      const fps = /(\d+(?:\.\d+)?) fps/.exec(err);
      if (!v) return resolve({ ok: false, error: 'NO_VIDEO' });
      resolve({ ok: true, duration: dur ? parseTime(dur[1]) : 0, w: +v[1], h: +v[2], fps: fps ? +fps[1] : 0 });
    });
  });
}

// Vídeo -> GIF (paleta em 2 etapas) ou WebP animado (libwebp). Progresso por "time=" do ffmpeg.
function videoToAnim(ff, o, onProgress) {
  const fps = Math.max(1, Math.min(50, +o.fps || 12));
  const width = Math.max(16, Math.min(4096, Math.round(+o.width || 480)));
  const start = Math.max(0, +o.start || 0), dur = Math.max(0, +o.duration || 0);
  const args = ['-hide_banner', '-y'];
  if (start) args.push('-ss', String(start));
  if (dur) args.push('-t', String(dur));
  args.push('-i', o.src, '-an');
  const scale = `fps=${fps},scale='min(${width},iw)':-2:flags=lanczos`; // nunca aumenta o vídeo
  if (o.format === 'webp') {
    args.push('-vf', scale, '-c:v', 'libwebp_anim', '-lossless', '0', '-q:v', String(Math.max(1, Math.min(100, +o.quality || 75))), '-loop', '0', '-f', 'webp', o.dest);
  } else {
    const colors = Math.max(2, Math.min(256, +o.colors || 256));
    args.push('-filter_complex', `${scale},split[a][b];[a]palettegen=max_colors=${colors}:stats_mode=diff[p];[b][p]paletteuse=dither=bayer:bayer_scale=3:diff_mode=rectangle`, '-loop', '0', '-f', 'gif', o.dest);
  }
  const proc = spawn(ff, args, { windowsHide: true });
  const done = new Promise((resolve) => {
    let err = '';
    proc.stderr.on('data', (d) => {
      const s = String(d); err += s; if (err.length > 8000) err = err.slice(-8000);
      const m = /time=(\d+:\d+:\d+(?:\.\d+)?)/.exec(s);
      if (m && onProgress && o.total) onProgress(Math.min(1, parseTime(m[1]) / o.total));
    });
    proc.on('error', (e) => resolve({ ok: false, error: e.message }));
    proc.on('close', (code, sig) => {
      if (code === 0) return resolve({ ok: true, path: o.dest });
      fs.promises.unlink(o.dest).catch(() => {}); // não deixa arquivo pela metade
      resolve({ ok: false, error: sig || proc.killedByUser ? 'CANCELADO' : (err.trim().split('\n').slice(-3).join(' ') || 'code ' + code) });
    });
  });
  return { proc, done };
}
module.exports = { findFfmpeg, probe, videoToAnim };
