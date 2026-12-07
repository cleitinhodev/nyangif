// Tempo limite para promessas (usado pelo visualizador, pelos workers e pela importação).
export class TimeoutError extends Error {
  constructor(label, ms) { super(`Tempo esgotado (${ms} ms) em: ${label}`); this.name = 'TimeoutError'; }
}
export function withTimeout(promise, ms, label) {
  let timer;
  return Promise.race([
    Promise.resolve(promise).finally(() => clearTimeout(timer)),
    new Promise((_, rej) => { timer = setTimeout(() => rej(new TimeoutError(label, ms)), ms); }),
  ]);
}

