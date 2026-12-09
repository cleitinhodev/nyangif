#!/usr/bin/env python3
"""Exemplo de script do NyanGIF (ampliação): vizinho mais próximo 2x/3x/4x, só com a biblioteca padrão do Python.
Example NyanGIF script (upscale): nearest-neighbour 2x/3x/4x using only the Python standard library.

Contrato v1 / contract v1:
  python3 nearest.py --input DIR --output DIR --job job.json --scale N
Entrada: PNG RGBA 8 bits (00000000.png...). Saída: mesmos nomes, N vezes maiores.
Input: 8-bit RGBA PNGs (00000000.png...). Output: same names, N times larger.
"""
import argparse, json, os, struct, sys, zlib

SIG = b"\x89PNG\r\n\x1a\n"


def read_png(path):
    with open(path, "rb") as f:
        data = f.read()
    if data[:8] != SIG:
        raise ValueError("not a PNG")
    pos, idat, w, h = 8, [], 0, 0
    while pos < len(data):
        length, ctype = struct.unpack(">I4s", data[pos:pos + 8])
        chunk = data[pos + 8:pos + 8 + length]
        if ctype == b"IHDR":
            w, h, depth, color, _, _, interlace = struct.unpack(">IIBBBBB", chunk)
            if depth != 8 or color != 6 or interlace != 0:
                raise ValueError("expected 8-bit RGBA, non-interlaced PNG")
        elif ctype == b"IDAT":
            idat.append(chunk)
        elif ctype == b"IEND":
            break
        pos += 12 + length
    raw = zlib.decompress(b"".join(idat))
    stride = w * 4
    rows, prev = [], bytearray(stride)
    for y in range(h):
        f = raw[y * (stride + 1)]
        line = bytearray(raw[y * (stride + 1) + 1:(y + 1) * (stride + 1)])
        for x in range(stride):
            a = line[x - 4] if x >= 4 else 0
            b = prev[x]
            c = prev[x - 4] if x >= 4 else 0
            if f == 1:
                line[x] = (line[x] + a) & 255
            elif f == 2:
                line[x] = (line[x] + b) & 255
            elif f == 3:
                line[x] = (line[x] + ((a + b) >> 1)) & 255
            elif f == 4:
                p = a + b - c
                pa, pb, pc = abs(p - a), abs(p - b), abs(p - c)
                line[x] = (line[x] + (a if pa <= pb and pa <= pc else b if pb <= pc else c)) & 255
        rows.append(line)
        prev = line
    return w, h, rows


def write_png(path, w, h, rows):
    def chunk(t, d):
        return struct.pack(">I", len(d)) + t + d + struct.pack(">I", zlib.crc32(t + d) & 0xFFFFFFFF)
    raw = b"".join(b"\x00" + bytes(r) for r in rows)
    with open(path, "wb") as f:
        f.write(SIG + chunk(b"IHDR", struct.pack(">IIBBBBB", w, h, 8, 6, 0, 0, 0))
                + chunk(b"IDAT", zlib.compress(raw, 6)) + chunk(b"IEND", b""))


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--input", required=True)
    ap.add_argument("--output", required=True)
    ap.add_argument("--job", required=True)
    ap.add_argument("--scale", type=int, default=2)
    a = ap.parse_args()
    with open(a.job, encoding="utf-8") as f:
        job = json.load(f)
    s = a.scale
    if s not in (2, 3, 4):
        print("ERROR escala inválida / invalid scale: %s" % s, flush=True)
        return 2
    total = job["frameCount"]
    for i, fr in enumerate(job["frames"]):
        w, h, rows = read_png(os.path.join(a.input, fr["file"]))
        out = []
        for r in rows:
            big = bytearray()
            for x in range(w):
                big += bytes(r[x * 4:x * 4 + 4]) * s
            out.extend([big] * s)
        write_png(os.path.join(a.output, fr["file"]), w * s, h * s, out)
        print("PROGRESS %d/%d" % (i + 1, total), flush=True)
    return 0


if __name__ == "__main__":
    sys.exit(main())
