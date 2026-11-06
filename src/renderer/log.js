// NyanGIF — envia erros e diagnósticos para o processo principal (gravados em nyangif.log).
const api = window.api;
export function log(level, msg, stack) {
  try { console.info('[NyanGIF]', level, msg); } catch {}
  try { if (api && api.log) api.log(level, String(msg), stack ? String(stack) : ''); } catch {}
}
export function errInfo(e) {
  if (!e) return { msg: 'erro desconhecido', stack: '' };
  if (e instanceof Error) return { msg: `${e.name}: ${e.message}`, stack: e.stack || '' };
  try { return { msg: typeof e === 'string' ? e : JSON.stringify(e), stack: '' }; } catch { return { msg: String(e), stack: '' }; }
}
export function installGlobalHandlers() {
  window.addEventListener('error', (ev) => {
    const { msg, stack } = errInfo(ev.error || ev.message);
    log('error', `erro não tratado: ${msg} @ ${ev.filename || ''}:${ev.lineno || 0}:${ev.colno || 0}`, stack);
  });
  window.addEventListener('unhandledrejection', (ev) => {
    const { msg, stack } = errInfo(ev.reason);
    log('error', `promessa rejeitada sem tratamento: ${msg}`, stack);
  });
}
