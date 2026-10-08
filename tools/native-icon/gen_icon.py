#!/usr/bin/env python3
"""Generate apps/native/build/icon.png (512x512) — the qord app icon.

Stdlib only (zlib + struct PNG writer); deterministic output. A bold
accent 'q' (annulus bowl + descender stem) on a rounded dark tile, drawn
at 4x and box-downsampled for anti-aliased edges. Rerun after changing
the motif:

    python3 tools/native-icon/gen_icon.py
"""
import struct
import sys
import zlib

SIZE = int(sys.argv[1]) if len(sys.argv) > 1 else 512
SS = 4  # supersampling factor
N = SIZE * SS

# Web palette (apps/web client + shell window bg).
TILE = (0x17, 0x1C, 0x26)      # panel, lighter than the window for contrast
ACCENT = (0x5B, 0x8C, 0xFF)    # qord accent blue
BORDER = (0x23, 0x28, 0x33)
TRANSPARENT = (0, 0, 0, 0)
RADIUS = 96 * SS
INSET = 28 * SS
BORDER_W = 3 * SS


def in_rounded_rect(x: float, y: float, size: int, inset: int, radius: int) -> bool:
    lo, hi = inset, size - inset
    if not (lo <= x < hi and lo <= y < hi):
        return False
    # Only the point's own corner zone is tested against that corner circle.
    near_left = x < lo + radius
    near_right = x >= hi - radius
    near_top = y < lo + radius
    near_bottom = y >= hi - radius
    if near_left and near_top:
        cx, cy = lo + radius, lo + radius
    elif near_right and near_top:
        cx, cy = hi - radius, lo + radius
    elif near_left and near_bottom:
        cx, cy = lo + radius, hi - radius
    elif near_right and near_bottom:
        cx, cy = hi - radius, hi - radius
    else:
        return True
    return (x - cx) ** 2 + (y - cy) ** 2 <= radius ** 2


def in_glyph(x: float, y: float) -> bool:
    """Bold lowercase 'q': annulus bowl + right-side descender stem."""
    w = N
    cx, cy = 0.44 * w, 0.42 * w
    outer, inner = 0.205 * w, 0.105 * w
    d2 = (x - cx) ** 2 + (y - cy) ** 2
    in_bowl = inner ** 2 <= d2 <= outer ** 2
    # Stem: from the bowl's right side down past the baseline (descender).
    in_stem = 0.475 * w <= x < 0.585 * w and 0.30 * w <= y < 0.80 * w
    return in_bowl or in_stem


def render() -> bytes:
    rows = []
    n = SS * SS
    for py in range(SIZE):
        row = bytearray([0])  # PNG filter type 0
        for px in range(SIZE):
            # Box-average the SS x SS supersamples for coverage + AA.
            r = g = b = a = 0
            for sy in range(SS):
                for sx in range(SS):
                    x = px * SS + sx + 0.5
                    y = py * SS + sy + 0.5
                    if not in_rounded_rect(x, y, N, INSET, RADIUS):
                        color = TRANSPARENT
                    else:
                        edge = (
                            not in_rounded_rect(x, y, N, INSET + BORDER_W, RADIUS - BORDER_W)
                        )
                        base = BORDER if edge else TILE
                        color = (base[0], base[1], base[2], 255)
                        if in_glyph(x, y):
                            color = (ACCENT[0], ACCENT[1], ACCENT[2], 255)
                    r += color[0]
                    g += color[1]
                    b += color[2]
                    a += color[3]
            row += bytes((r // n, g // n, b // n, a // n))
        rows.append(bytes(row))
    return b"".join(rows)


def write_png(path: str, raw: bytes, size: int) -> None:
    def chunk(tag: bytes, data: bytes) -> bytes:
        return (
            struct.pack(">I", len(data))
            + tag
            + data
            + struct.pack(">I", zlib.crc32(tag + data) & 0xFFFFFFFF)
        )

    ihdr = struct.pack(">IIBBBBB", size, size, 8, 6, 0, 0, 0)  # 8-bit RGBA
    png = (
        b"\x89PNG\r\n\x1a\n"
        + chunk(b"IHDR", ihdr)
        + chunk(b"IDAT", zlib.compress(raw, 9))
        + chunk(b"IEND", b"")
    )
    with open(path, "wb") as f:
        f.write(png)
    print(f"wrote {path} ({len(png)} bytes)")


if __name__ == "__main__":
    # usage: gen_icon.py [size] [output] — defaults 512 apps/native/build/icon.png
    import os

    out = sys.argv[2] if len(sys.argv) > 2 else None
    png = render()
    if out:
        os.makedirs(os.path.dirname(out), exist_ok=True)
        write_png(out, png, SIZE)
    else:
        os.makedirs("apps/native/build", exist_ok=True)
        write_png("apps/native/build/icon.png", png, SIZE)
