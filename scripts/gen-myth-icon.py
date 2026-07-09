#!/usr/bin/env python3
"""Generate the MYTH token icon (img/ui/myth.png) — a purple low-poly coin that
mirrors img/ui/coin.svg's decagon-facet geometry, with a central 'M'.
Rendered 4x supersampled then downscaled for smooth edges. Matches myth.svg."""
from PIL import Image, ImageDraw

VB = 48            # svg viewBox space
OUT = 128          # final png size
SS = 4             # supersample factor
S = OUT * SS / VB  # scale from viewBox units -> supersampled pixels

def hx(c):
    c = c.lstrip("#")
    return (int(c[0:2], 16), int(c[2:4], 16), int(c[4:6], 16), 255)

def P(pts):  # scale a list of (x,y) in viewBox space to pixels
    return [(x * S, y * S) for (x, y) in pts]

img = Image.new("RGBA", (OUT * SS, OUT * SS), (0, 0, 0, 0))
d = ImageDraw.Draw(img)

# decagon face vertices (identical to coin.svg)
V = [(24, 6), (36, 9), (43, 19), (42, 31), (33, 40), (21, 42), (10, 37), (5, 26), (8, 14), (15, 8)]
# thick rim, offset down for a 3D edge (coin.svg rim geometry, purple)
RIM = [(24, 8.5), (36, 11.5), (43, 21.5), (42, 33.5), (33, 42.5), (21, 44.5), (10, 39.5), (5, 28.5), (8, 16.5), (15, 10.5)]
# per-facet purple shades (light top-left -> dark bottom-right), mapped from coin.svg's golds
FC = ["#c4a2f2", "#b48ce8", "#a074db", "#9060cf", "#8250c4", "#9060cf", "#a074db", "#b48ce8", "#c4a2f2", "#d2b6f8"]

d.polygon(P(RIM), fill=hx("#2c1e47"))          # dark rim
d.polygon(P(V), fill=hx("#7c52c4"))            # face base
C = (24, 24)
for i in range(10):                            # radiating facets
    d.polygon(P([C, V[i], V[(i + 1) % 10]]), fill=hx(FC[i]))

# subtle darker disc behind the glyph so the 'M' stays legible over the busy facets
r = 9.2 * S
cx, cy = 24 * S, 24 * S
disc = Image.new("RGBA", img.size, (0, 0, 0, 0))
ImageDraw.Draw(disc).ellipse([cx - r, cy - r, cx + r, cy + r], fill=(48, 33, 82, 150))
img = Image.alpha_composite(img, disc)
d = ImageDraw.Draw(img)

# central 'M' — a stroked polyline, round joints/caps (identical points to myth.svg)
M = [(16, 33), (16, 16), (24, 26), (32, 16), (32, 33)]
w = 3.6 * S
d.line(P(M), fill=hx("#f6efff"), width=int(round(w)), joint="curve")
rr = w / 2
for (x, y) in P(M):                            # round the caps/joints
    d.ellipse([x - rr, y - rr, x + rr, y + rr], fill=hx("#f6efff"))

img = img.resize((OUT, OUT), Image.LANCZOS)
img.save("img/ui/myth.png")
print("wrote img/ui/myth.png", img.size)
