// Exemplo de script do NyanGIF (interpolação): cria quadros intermediários misturando os vizinhos
// e grava os novos tempos em result.json (opcional no contrato, mostrado aqui como exemplo).
// Example NyanGIF script (interpolation): blends neighbouring frames and writes the new delays to result.json.
'use strict';
const fs = require('fs');
const path = require('path');
const png = require('./png-rgba');

const a = png.args();
const job = JSON.parse(fs.readFileSync(a.job, 'utf8'));
const k = job.factor;                      // 2, 3 ou 4 (do manifesto) / from the manifest
const n = job.frameCount;
const read = (i) => png.decode(fs.readFileSync(path.join(job.input, job.frames[i].file)));
const delays = [];
let out = 0, prev = read(0);
for (let i = 0; i < n; i++) {
  // com laço, o último quadro mistura com o primeiro / when looping, the last frame blends into the first
  const next = job.loop || i < n - 1 ? read((i + 1) % n) : prev;
  for (let s = 0; s < k; s++) {
    const t = s / k, d = Buffer.alloc(prev.data.length);
    for (let p = 0; p < d.length; p++) d[p] = Math.round(prev.data[p] * (1 - t) + next.data[p] * t);
    fs.writeFileSync(path.join(job.output, String(out++).padStart(8, '0') + '.png'), png.encode({ width: prev.width, height: prev.height, data: d }));
    // divide o tempo do quadro original sem perder milissegundos / splits the original delay without drift
    const dl = job.frames[i].delayMs;
    delays.push(Math.max(10, Math.round((s + 1) * dl / k) - Math.round(s * dl / k)));
  }
  console.log(`PROGRESS ${out}/${n * k}`);
  prev = next;
}
fs.writeFileSync(job.resultFile, JSON.stringify({ delays }));
