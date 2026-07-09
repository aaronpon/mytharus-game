#!/usr/bin/env python3
"""Generate FACE textures for the rigged voxel player via Vertex AI Imagen, to map onto the head's
front plane. A few style variants so we can pick one. Full-frame face (chin at bottom, forehead at
top) so it tiles the square front face with no background seam. Auth: GKEY env (Vertex express key).
Usage: GKEY=$(cat /home/james/mytharus-game/server/data/gkey) python3 scripts/gen-face.py"""
import os, sys, json, base64, urllib.request, urllib.error, io, time
from PIL import Image

MODEL = "imagen-3.0-generate-002"
KEY = os.environ["GKEY"]
URL = f"https://aiplatform.googleapis.com/v1/publishers/google/models/{MODEL}:predict?key={KEY}"

# All share: a young man, warm tan skin (~#d8a878) to match the character, short brown hair, neutral
# friendly look, PERFECTLY front-facing and symmetric, face filling the ENTIRE frame edge-to-edge
# (forehead at the very top, chin at the very bottom, cheeks touching the sides) so there is no
# background, centered, even flat lighting, no text/border/watermark.
FRAME = ("young man's face, warm tan skin tone, short brown hair just visible at the very top edge, "
         "thick brown eyebrows, calm friendly neutral expression, looking straight ahead, perfectly "
         "symmetric and front-facing, face FILLS THE ENTIRE SQUARE FRAME edge to edge — forehead at "
         "the top edge, chin at the bottom edge, cheeks at the side edges, absolutely no background, "
         "flat even lighting, centered, no text, no border, no watermark")

STYLES = {
    "pixel":   "Minecraft-style pixel-art character face skin, chunky visible square pixels, bold simple flat colors, dark pixel eyes. " + FRAME,
    "lowpoly": "EXTREMELY low-poly 3D face, large flat triangular polygon facets, blocky flat-shaded, matte untextured, crisp facet edges, few polygons, clean Blender low-poly game style. " + FRAME,
    "cartoon": "flat vector cartoon face, clean bold simple shapes, thick outlines, big friendly eyes, minimal shading, mobile-game avatar style. " + FRAME,
    "toon3d":  "stylized 3D cartoon character face, soft smooth shading, rounded friendly features, Pixar-lite mobile RPG hero look. " + FRAME,
}

def gen(name, prompt, out):
    body = json.dumps({"instances": [{"prompt": prompt}],
                       "parameters": {"sampleCount": 1, "aspectRatio": "1:1"}}).encode()
    req = urllib.request.Request(URL, data=body, headers={"Content-Type": "application/json"})
    for attempt in range(6):
        try:
            with urllib.request.urlopen(req, timeout=120) as r:
                d = json.load(r); break
        except urllib.error.HTTPError as e:
            if e.code == 429 and attempt < 5:
                w = 20 * (attempt + 1); print(f"  429, waiting {w}s..."); time.sleep(w); continue
            print(f"  {name} HTTP {e.code}: {e.read()[:300]}"); return
    b64 = d["predictions"][0]["bytesBase64Encoded"]
    im = Image.open(io.BytesIO(base64.b64decode(b64))).convert("RGBA").resize((256, 256), Image.LANCZOS)
    im.save(out); print(f"  {name:8s} -> {out}")

os.makedirs("img/faces", exist_ok=True)
names = sys.argv[1:] or list(STYLES)
print(f"generating {len(names)} face(s)...")
for i, n in enumerate(names):
    gen(n, STYLES[n], f"img/faces/{n}.png")
    if i < len(names) - 1: time.sleep(12)
print("done.")
