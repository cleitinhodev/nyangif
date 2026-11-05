#!/usr/bin/env python3
"""Gera build/icon.png e build/icon.ico (ícone do app)."""
from PIL import Image, ImageDraw
S = 1024
img = Image.new('RGBA', (S, S), (0, 0, 0, 0))
d = ImageDraw.Draw(img)
d.rounded_rectangle([40, 40, S - 40, S - 40], radius=220, fill=(24, 26, 34, 255))
cores = [(124, 92, 255), (255, 92, 168), (92, 200, 255), (255, 196, 92)]
g, m = 30, 150
cw = (S - 2 * m - g) // 2
pos = [(m, m, cw, 330), (m + cw + g, m, cw, 240), (m, m + 330 + g, cw, 240), (m + cw + g, m + 240 + g, cw, 330)]
for (x, y, w, h), c in zip(pos, cores):
    d.rounded_rectangle([x, y, x + w, y + h], radius=50, fill=c + (255,))
tx, ty = m + cw + g + cw // 2, m + 240 + g + 165
d.polygon([(tx - 45, ty - 65), (tx - 45, ty + 65), (tx + 65, ty)], fill=(255, 255, 255, 255))
img.save('build/icon.png')
img.save('build/icon.ico', sizes=[(256, 256), (128, 128), (64, 64), (48, 48), (32, 32), (16, 16)])
