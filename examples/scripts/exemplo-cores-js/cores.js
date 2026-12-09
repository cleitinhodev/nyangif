// Exemplo de script do NyanGIF (filtro): inverte cores, converte para cinza ou sépia.
// Example NyanGIF script (filter): invert colours, grayscale or sepia.
// Roda com o próprio NyanGIF como Node.js ("{node}" no manifesto): nada para instalar.
'use strict';
const fs = require('fs');
const path = require('path');
const png = require('./png-rgba');

const a = png.args();
const job = JSON.parse(fs.readFileSync(a.job, 'utf8'));
const effect = job.params.efeito || 'inverter';
const amount = Math.max(0, Math.min(100, Number(job.params.intensidade ?? 100))) / 100;
if (!['inverter', 'cinza', 'sepia'].includes(effect)) { console.log('ERROR efeito desconhecido / unknown effect: ' + effect); process.exit(2); }
console.log(`MESSAGE ${effect} ${Math.round(amount * 100)}%`);

job.frames.forEach((f, i) => {
  const img = png.decode(fs.readFileSync(path.join(job.input, f.file)));
  const d = img.data;
  for (let p = 0; p < d.length; p += 4) {
    const r = d[p], g = d[p + 1], b = d[p + 2];
    let R, G, B;
    if (effect === 'inverter') { R = 255 - r; G = 255 - g; B = 255 - b; }
    else if (effect === 'cinza') { R = G = B = 0.299 * r + 0.587 * g + 0.114 * b; }
    else { R = 0.393 * r + 0.769 * g + 0.189 * b; G = 0.349 * r + 0.686 * g + 0.168 * b; B = 0.272 * r + 0.534 * g + 0.131 * b; }
    d[p] = Math.min(255, Math.round(r + (R - r) * amount)); d[p + 1] = Math.min(255, Math.round(g + (G - g) * amount)); d[p + 2] = Math.min(255, Math.round(b + (B - b) * amount));
    // alfa (d[p + 3]) fica como está / alpha is kept
  }
  // mesmo nome de arquivo na saída: 00000000.png, 00000001.png… / same file names in the output
  fs.writeFileSync(path.join(job.output, f.file), png.encode(img));
  console.log(`PROGRESS ${i + 1}/${job.frameCount}`);
});
