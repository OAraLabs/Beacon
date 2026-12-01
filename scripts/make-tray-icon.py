#!/usr/bin/env python3
"""Generate the macOS menu-bar (tray) glyph — the Beacon "Pulse" mark: a filled core inside two
concentric ping rings. Pure stdlib, no deps. Emits base64 PNGs for src/main/tray-icon.ts.

Menu-bar icons are 16pt; we ship @1x (16px) + @2x (32px) representations. On macOS the TEMPLATE
variant (black + alpha) is recolored by the system to match a light/dark bar; other platforms get
the SANGUINE variant so the glyph stays visible on their trays.

ATTENTION variants (*_ATTN_*): the same glyph with a dot in the top-right corner, knocked out of the
rings so it reads at 16px, worn while an approval is pending (the agent is stopped, waiting for you).
The dot is LAPIS on the coloured variant (lapis = pending permission in the palette, R6); on macOS it
is part of the template, so the system recolours it with the glyph. OVERLAY_* is the dot alone, for
the Windows taskbar overlay. Re-run after a design change:

    python3 scripts/make-tray-icon.py            # prints the base64 blobs for tray-icon.ts
    python3 scripts/make-tray-icon.py --preview   # also writes PNGs to build/ for eyeballing
"""
from __future__ import annotations

import base64
import math
import os
import struct
import sys
import zlib

SANG = (184, 71, 58)  # --sang; the colored (non-mac) variant
LAPIS = (62, 107, 143)  # --lapis (:root); pending permission
DOT_CX, DOT_CY, DOT_R = 0.78, 0.22, 0.20  # attention dot, fractions of the icon size
KNOCK = 0.07  # transparent gap around the dot, so it separates from the rings
SS = 4  # supersampling factor per axis (16 subsamples/pixel → clean edges at 16px)

# Pulse geometry, as fractions of the icon size (matches the mockup's proportions, nudged for presence).
CORE_R = 0.120
RING1_R, RING1_HW = 0.250, 0.035
RING2_R, RING2_HW, RING2_A = 0.400, 0.028, 0.5


def sample(x: float, y: float, n: int, glyph: bool, dot: bool) -> tuple[float, float]:
    """(glyph alpha, dot alpha) at one subsample point, in 0..1."""
    c = n / 2.0
    g = 0.0
    if glyph:
        d = math.hypot(x - c, y - c) / n  # normalized distance from centre
        if d <= CORE_R or abs(d - RING1_R) <= RING1_HW:
            g = 1.0
        elif abs(d - RING2_R) <= RING2_HW:
            g = RING2_A
    if dot:
        dd = math.hypot(x / n - DOT_CX, y / n - DOT_CY)
        if dd <= DOT_R:
            return (0.0, 1.0)
        if dd <= DOT_R + KNOCK:
            return (0.0, 0.0)  # the knockout ring: neither glyph nor dot
    return (g, 0.0)


def render(n: int, rgb: tuple[int, int, int], glyph: bool = True, dot: bool = False, dot_rgb: tuple[int, int, int] | None = None) -> bytes:
    raw = bytearray()
    drgb = dot_rgb or rgb
    for py in range(n):
        raw.append(0)  # PNG filter byte (None) per scanline
        for px in range(n):
            ga = da = 0.0
            for sy in range(SS):
                for sx in range(SS):
                    g, d = sample(px + (sx + 0.5) / SS, py + (sy + 0.5) / SS, n, glyph, dot)
                    ga += g
                    da += d
            ga /= SS * SS
            da /= SS * SS
            a = ga + da
            if a <= 0:
                raw += bytes((rgb[0], rgb[1], rgb[2], 0))
                continue
            # A pixel straddling glyph and dot gets the alpha-weighted colour of the two.
            col = tuple(int((rgb[i] * ga + drgb[i] * da) / a + 0.5) for i in range(3))
            raw += bytes((col[0], col[1], col[2], int(min(1.0, a) * 255 + 0.5)))
    return raw


def png(n: int, rgb: tuple[int, int, int], glyph: bool = True, dot: bool = False, dot_rgb: tuple[int, int, int] | None = None) -> bytes:
    def chunk(tag: bytes, data: bytes) -> bytes:
        return struct.pack(">I", len(data)) + tag + data + struct.pack(">I", zlib.crc32(tag + data) & 0xFFFFFFFF)

    out = b"\x89PNG\r\n\x1a\n"
    out += chunk(b"IHDR", struct.pack(">IIBBBBB", n, n, 8, 6, 0, 0, 0))  # 8-bit RGBA
    out += chunk(b"IDAT", zlib.compress(bytes(render(n, rgb, glyph, dot, dot_rgb)), 9))
    out += chunk(b"IEND", b"")
    return out


def main() -> None:
    black = (0, 0, 0)
    variants = {
        "TEMPLATE_16": dict(n=16, rgb=black),
        "TEMPLATE_32": dict(n=32, rgb=black),
        "SANG_16": dict(n=16, rgb=SANG),
        "SANG_32": dict(n=32, rgb=SANG),
        "TEMPLATE_ATTN_16": dict(n=16, rgb=black, dot=True),
        "TEMPLATE_ATTN_32": dict(n=32, rgb=black, dot=True),
        "SANG_ATTN_16": dict(n=16, rgb=SANG, dot=True, dot_rgb=LAPIS),
        "SANG_ATTN_32": dict(n=32, rgb=SANG, dot=True, dot_rgb=LAPIS),
        "OVERLAY_16": dict(n=16, rgb=LAPIS, glyph=False, dot=True),
        "OVERLAY_32": dict(n=32, rgb=LAPIS, glyph=False, dot=True),
    }
    blobs = {name: png(**kw) for name, kw in variants.items()}
    for name, data in blobs.items():
        print(f"{name} = {base64.b64encode(data).decode()}")
    if "--preview" in sys.argv:
        os.makedirs("build", exist_ok=True)
        for name, data in blobs.items():
            with open(f"build/tray-{name.lower()}.png", "wb") as f:
                f.write(data)
        print("\nwrote build/tray-*.png for preview", file=sys.stderr)


if __name__ == "__main__":
    main()
