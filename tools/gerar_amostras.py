#!/usr/bin/env python3
"""Gera GIFs de exemplo (tamanhos variados) para testar a Biblioteca de GIFs.

Uso:  python3 tools/gerar_amostras.py [pasta_destino] [quantidade]
      (padrão: amostras/ e 40 GIFs). Requer Pillow (pip install pillow).
"""
import colorsys, math, os, random, sys
from PIL import Image, ImageDraw

destino = sys.argv[1] if len(sys.argv) > 1 else os.path.join(os.path.dirname(__file__), '..', 'amostras')
quantidade = int(sys.argv[2]) if len(sys.argv) > 2 else 40
os.makedirs(destino, exist_ok=True)
random.seed(7)

TAMANHOS = [(320, 180), (180, 320), (240, 240), (400, 200), (200, 400), (300, 225), (225, 300),
            (480, 270), (160, 160), (360, 120), (120, 360), (500, 500), (256, 144), (144, 256)]

def cor(h, s=0.8, v=0.95):
    r, g, b = colorsys.hsv_to_rgb(h % 1, s, v)
    return (int(r * 255), int(g * 255), int(b * 255))

def gif_bola(caminho, w, h, matiz, quadros, atraso):
    frames = []
    for i in range(quadros):
        t = i / quadros
        img = Image.new('RGB', (w, h), cor(matiz + 0.5, 0.5, 0.25))
        d = ImageDraw.Draw(img)
        for k in range(0, w, 20):  # fundo listrado, para dar "peso" ao quadro
            d.line([(k, 0), (k - h // 2, h)], fill=cor(matiz + 0.5, 0.5, 0.3), width=3)
        r = min(w, h) // 5
        x = w / 2 + math.cos(t * 2 * math.pi) * (w / 2 - r - 6)
        y = h / 2 + math.sin(t * 4 * math.pi) * (h / 2 - r - 6)
        d.ellipse([x - r, y - r, x + r, y + r], fill=cor(matiz, 0.9, 1.0), outline=(255, 255, 255), width=3)
        d.text((8, 6), f'{w}x{h}  q{i + 1}/{quadros}', fill=(255, 255, 255))
        frames.append(img)
    frames[0].save(caminho, save_all=True, append_images=frames[1:], duration=atraso, loop=0)

def gif_teste_quadros(caminho):
    """GIF para checar descarte/composição: quadro i tem cor própria e um quadrado deslocado, com optimize."""
    w, h, n = 200, 120, 12
    frames = []
    for i in range(n):
        img = Image.new('RGB', (w, h), cor(i / n, 0.9, 0.9))
        d = ImageDraw.Draw(img)
        d.rectangle([10 + i * 12, 40, 40 + i * 12, 80], fill=(255, 255, 255))
        frames.append(img)
    frames[0].save(caminho, save_all=True, append_images=frames[1:], duration=[100, 200] * 6, loop=0, optimize=True, disposal=1)

def gif_transparente(caminho):
    """GIF com transparência e disposal=2 (restaurar ao fundo)."""
    w, h, n = 220, 220, 20
    frames = []
    for i in range(n):
        img = Image.new('RGBA', (w, h), (0, 0, 0, 0))
        d = ImageDraw.Draw(img)
        a = i / n * 2 * math.pi
        x, y = w / 2 + math.cos(a) * 70, h / 2 + math.sin(a) * 70
        d.ellipse([x - 30, y - 30, x + 30, y + 30], fill=cor(i / n) + (255,))
        frames.append(img)
    frames[0].save(caminho, save_all=True, append_images=frames[1:], duration=60, loop=0, disposal=2, transparency=0)

def gif_pesado(caminho):
    """GIF com muitos quadros e dimensões grandes (teste de memória no visualizador)."""
    gif_bola(caminho, 1280, 720, 0.1, 90, 40)

for i in range(quantidade):
    w, h = random.choice(TAMANHOS)
    escala = random.choice([0.75, 1, 1, 1.25])
    w, h = int(w * escala), int(h * escala)
    gif_bola(os.path.join(destino, f'amostra_{i:03d}_{w}x{h}.gif'), w, h, random.random(), random.choice([8, 12, 16, 24]), random.choice([40, 60, 80, 100]))

gif_teste_quadros(os.path.join(destino, 'teste_quadros.gif'))
gif_transparente(os.path.join(destino, 'transparente.gif'))
gif_pesado(os.path.join(destino, 'pesado_1280x720.gif'))
# um arquivo "ruim" (extensão .gif mas conteúdo inválido) para testar tolerância
with open(os.path.join(destino, 'invalido.gif'), 'wb') as f:
    f.write(b'isto nao e um gif')
print(f'{quantidade + 4} arquivos gerados em {os.path.abspath(destino)}')
