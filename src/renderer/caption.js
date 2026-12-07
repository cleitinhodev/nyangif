// NyanGIF — desenho de legenda (texto com contorno) sobre um quadro; usado no worker e na prévia.
function wrapLines(ctx, text, maxW) {
  const out = [];
  for (const para of String(text).split(/\r?\n/)) {
    const words = para.split(/\s+/).filter(Boolean);
    if (!words.length) { out.push(''); continue; }
    let line = words[0];
    for (let k = 1; k < words.length; k++) {
      const test = line + ' ' + words[k];
      if (ctx.measureText(test).width <= maxW) line = test; else { out.push(line); line = words[k]; }
    }
    out.push(line);
  }
  return out;
}
export function drawCaption(ctx, w, h, cap) {
  if (!cap || !cap.text || !String(cap.text).trim()) return;
  const size = Math.max(6, Math.round((cap.size || 8) / 100 * h)); // tamanho em % da altura
  ctx.save();
  ctx.font = `${cap.bold === false ? '' : 'bold '}${size}px ${cap.font || 'Impact, "Arial Black", sans-serif'}`;
  ctx.textAlign = 'center'; ctx.textBaseline = 'top'; ctx.lineJoin = 'round';
  const lines = wrapLines(ctx, cap.text, w * 0.92);
  const lh = Math.round(size * 1.15), total = lh * lines.length;
  const margin = Math.round(h * 0.04);
  let y = cap.position === 'top' ? margin : cap.position === 'middle' ? Math.round((h - total) / 2) : h - margin - total;
  const outline = Math.max(0, cap.outline == null ? Math.round(size / 8) : cap.outline);
  for (const line of lines) {
    if (outline > 0) { ctx.lineWidth = outline * 2; ctx.strokeStyle = cap.outlineColor || '#000000'; ctx.strokeText(line, w / 2, y); }
    ctx.fillStyle = cap.color || '#ffffff'; ctx.fillText(line, w / 2, y);
    y += lh;
  }
  ctx.restore();
}

