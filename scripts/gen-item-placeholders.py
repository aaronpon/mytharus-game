#!/usr/bin/env python3
"""Procedural LOW-POLY-style placeholder icons for the item drops that have no AI PNG yet
(silk, pelt, venom, ember, ankh, obsidian, antifirePotion). Flat-shaded polygon facets +
transparent background, 128x128 — same footprint as the Imagen set in img/items/, so
re-running scripts/gen-item-icons.py (needs the Vertex GKEY) simply overwrites these."""
from PIL import Image, ImageDraw, ImageFilter

S = 128

def canvas():
    im = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    return im, ImageDraw.Draw(im)

def save(im, name):
    # soften edges a touch like the AI set's cutout
    a = im.split()[3].filter(ImageFilter.GaussianBlur(0.6))
    im.putalpha(a)
    im.save(f"img/items/{name}.png")
    print(f"  img/items/{name}.png")

def silk():
    im, d = canvas()
    # folded cloth: three draped bands with lighter top facets
    cream, lite, dark = (232, 226, 205, 255), (245, 241, 226, 255), (206, 198, 172, 255)
    d.polygon([(14, 84), (30, 60), (98, 60), (114, 84), (98, 100), (30, 100)], fill=cream, outline=(150, 140, 115, 255))
    d.polygon([(22, 66), (38, 46), (94, 46), (108, 66), (94, 80), (38, 80)], fill=lite, outline=(150, 140, 115, 255))
    d.polygon([(30, 50), (46, 32), (86, 32), (100, 50), (86, 62), (46, 62)], fill=cream, outline=(150, 140, 115, 255))
    d.polygon([(30, 60), (46, 62), (38, 80), (22, 66)], fill=dark)   # fold shadows
    d.polygon([(86, 62), (100, 50), (108, 66), (94, 80)], fill=dark)
    save(im, "silk")

def pelt():
    im, d = canvas()
    # spread hide: jagged fur-edged pentagon, white-grey facets
    base, shade, edge = (223, 229, 235, 255), (196, 205, 214, 255), (150, 160, 170, 255)
    pts = [(64, 14), (100, 30), (112, 66), (96, 104), (64, 116), (32, 104), (16, 66), (28, 30)]
    jag = []
    for i, (x, y) in enumerate(pts):  # notch every edge midpoint inward for a fur silhouette
        jag.append((x, y))
        nx, ny = pts[(i + 1) % len(pts)]
        jag.append(((x + nx) // 2 + (6 if i % 2 else -6) * (1 if y < 64 else -1) // 2, (y + ny) // 2 + (6 if x < 64 else -6) // 2))
    d.polygon(jag, fill=base, outline=edge)
    d.polygon([(64, 14), (100, 30), (64, 66)], fill=shade)          # flat shading facets
    d.polygon([(16, 66), (32, 104), (64, 66)], fill=shade)
    d.polygon([(64, 66), (96, 104), (64, 116), (32, 104)], fill=(210, 217, 225, 255))
    save(im, "pelt")

def venom():
    im, d = canvas()
    # bulbous sac: teardrop of two green facets, darker drip tip
    g1, g2, g3, edge = (122, 168, 58, 255), (94, 138, 44, 255), (66, 104, 32, 255), (46, 72, 24, 255)
    d.polygon([(64, 12), (96, 44), (104, 76), (86, 104), (64, 112), (42, 104), (24, 76), (32, 44)], fill=g1, outline=edge)
    d.polygon([(64, 12), (96, 44), (104, 76), (64, 78)], fill=g2)   # right facet
    d.polygon([(64, 78), (86, 104), (64, 112), (42, 104)], fill=g3) # lower facet
    d.polygon([(58, 108), (70, 108), (64, 124)], fill=g3, outline=edge)  # drip tip
    d.polygon([(46, 34), (58, 26), (52, 48)], fill=(178, 214, 120, 255)) # highlight facet
    save(im, "venom")

def ember():
    im, d = canvas()
    # coal chunk with hot cracks: black hex, orange triangle fissures
    k1, k2, edge = (44, 40, 40, 255), (26, 24, 24, 255), (12, 10, 10, 255)
    hot, hot2 = (240, 128, 48, 255), (255, 176, 64, 255)
    d.polygon([(64, 18), (108, 42), (110, 86), (70, 112), (24, 92), (18, 46)], fill=k1, outline=edge)
    d.polygon([(64, 18), (108, 42), (66, 64)], fill=k2)
    d.polygon([(24, 92), (70, 112), (66, 64)], fill=k2)
    d.polygon([(60, 40), (70, 60), (54, 66), (48, 48)], fill=hot)    # glowing core crack
    d.polygon([(70, 60), (88, 74), (76, 82), (54, 66)], fill=hot2)
    d.line([(48, 48), (34, 62)], fill=hot, width=3)                  # fissures
    d.line([(88, 74), (100, 66)], fill=hot, width=3)
    save(im, "ember")

def ankh():
    im, d = canvas()
    # golden ankh: loop + cross, two golds for facet shading
    g1, g2, edge = (232, 195, 58, 255), (196, 156, 38, 255), (120, 92, 20, 255)
    d.ellipse([44, 12, 84, 56], fill=g1, outline=edge, width=2)      # loop outer
    d.ellipse([54, 22, 74, 46], fill=(0, 0, 0, 0))                   # loop hole
    d.polygon([(58, 52), (70, 52), (70, 116), (58, 116)], fill=g1, outline=edge)  # stem
    d.polygon([(28, 62), (100, 62), (100, 74), (28, 74)], fill=g1, outline=edge)  # arms
    d.polygon([(64, 52), (70, 52), (70, 116), (64, 116)], fill=g2)   # right-side shade
    d.polygon([(64, 62), (100, 62), (100, 74), (64, 74)], fill=g2)
    save(im, "ankh")

def obsidian():
    im, d = canvas()
    # jagged shard: tall glassy black-purple facets with one light face
    b1, b2, b3, edge = (42, 38, 48, 255), (28, 24, 34, 255), (58, 50, 72, 255), (14, 12, 18, 255)
    d.polygon([(62, 10), (92, 52), (84, 108), (58, 118), (38, 84), (44, 40)], fill=b1, outline=edge)
    d.polygon([(62, 10), (92, 52), (66, 62), (44, 40)], fill=b2)     # top facet
    d.polygon([(66, 62), (84, 108), (58, 118), (38, 84)], fill=b3)   # lower facet
    d.polygon([(56, 26), (64, 20), (60, 46)], fill=(122, 108, 148, 255))  # glassy highlight
    d.polygon([(96, 70), (110, 92), (98, 104), (90, 84)], fill=b2, outline=edge)  # small side shard
    save(im, "obsidian")

def antifirePotion():
    im, d = canvas()
    # corked round flask of orange liquid (matches the potion PNG family silhouette)
    glass, liq, liq2, edge = (210, 226, 235, 130), (224, 106, 42, 255), (245, 148, 66, 255), (70, 60, 55, 255)
    cork, cork2 = (150, 108, 62, 255), (120, 84, 46, 255)
    d.ellipse([28, 44, 100, 116], fill=liq, outline=edge, width=3)               # round body (liquid)
    d.polygon([(48, 60), (64, 50), (58, 78), (44, 74)], fill=liq2)               # inner facet shine
    d.ellipse([28, 44, 100, 116], outline=edge, width=3)
    d.polygon([(54, 20), (74, 20), (78, 50), (50, 50)], fill=glass, outline=edge)  # neck
    d.polygon([(52, 8), (76, 8), (74, 24), (54, 24)], fill=cork, outline=edge)     # cork
    d.polygon([(64, 8), (76, 8), (74, 24), (64, 24)], fill=cork2)
    d.polygon([(38, 58), (48, 50), (44, 70)], fill=(255, 200, 150, 200))          # glass gleam
    save(im, "antifirePotion")

print("rendering placeholder low-poly item icons...")
for f in (silk, pelt, venom, ember, ankh, obsidian, antifirePotion):
    f()
print("done — re-run scripts/gen-item-icons.py (with Vertex access) to replace with AI renders.")
