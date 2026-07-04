#!/usr/bin/env python3
"""Generate the missing ITEM icons (mob drops + antifire potion) via Vertex AI Imagen,
in the same low-poly style as img/items/*.png (see scripts/gen-icons.py for the UI set).
Auth: GKEY env var (a Vertex AI express-mode API key, like scripts/gen-icons.py); falls back
to `gcloud auth print-access-token` if GKEY is unset (needs cloud-platform VM scopes).
Usage: GKEY=<key> python3 scripts/gen-item-icons.py [item-id ...]   (default: all missing)"""
import os, sys, json, base64, urllib.request, urllib.error, io, time, subprocess
from PIL import Image, ImageDraw, ImageFilter

MODEL = "imagen-3.0-generate-002"
KEY = os.environ.get("GKEY")
if KEY:
    URL = f"https://aiplatform.googleapis.com/v1/publishers/google/models/{MODEL}:predict?key={KEY}"
    AUTH_HDR = {}
else:
    PROJECT = subprocess.check_output(["gcloud", "config", "get-value", "project"], text=True).strip()
    TOKEN = subprocess.check_output(["gcloud", "auth", "print-access-token"], text=True).strip()
    URL = (f"https://us-central1-aiplatform.googleapis.com/v1/projects/{PROJECT}"
           f"/locations/us-central1/publishers/google/models/{MODEL}:predict")
    AUTH_HDR = {"Authorization": f"Bearer {TOKEN}"}

STYLE = ("EXTREMELY low-poly 3D model with visibly oversized flat triangular facets and sharp polygon edges, blocky flat-shaded triangular facets, few polygons, crisp geometric low-poly "
         "Blender style, matte untextured surfaces, clean hard facet edges, soft even studio lighting, "
         "single solid object centered and filling most of the frame, NO glow, NO halo, NO aura, NO particles, "
         "NO smoke, isolated on a plain solid pure white background (#ffffff), no ground shadow, no scenery, "
         "no text, no border. Matches a set of low-poly game item icons (like a low-poly bone, ore, gem, potion).")

SENT = (255, 0, 255)

def cutout(im):  # white background -> transparent (flood-fill from corners; keeps interior whites)
    rgb = im.convert("RGB"); w, h = rgb.size
    for xy in [(0, 0), (w - 1, 0), (0, h - 1), (w - 1, h - 1), (w // 2, 0), (w // 2, h - 1)]:
        ImageDraw.floodfill(rgb, xy, SENT, thresh=36)
    px = rgb.load(); out = im.convert("RGBA"); op = out.load()
    for y in range(h):
        for x in range(w):
            if px[x, y] == SENT: op[x, y] = (0, 0, 0, 0)
    a = out.split()[3].filter(ImageFilter.GaussianBlur(0.6)); out.putalpha(a)
    return out

ITEMS = {  # id -> subject (drops from js/mobtypes.js + the Potions Master's antifire brew)
    "silk":     "A folded stack of pale cream cloth sculpted from large flat angular polygon facets, stylized geometric folds",
    "pelt":     "A white-grey animal hide rug spread flat, built from chunky flat angular polygons, stylized jagged geometric edges, no realistic fur",
    "venom":    "A bulbous green venom sac pouch sculpted from flat triangular facets, darker green pointed tip",
    "ember":    "A chunk of black coal built from chunky triangular rock facets with bright orange-red cracks between facets",
    "ankh":     "A golden egyptian ankh amulet constructed from flat angular gold facets, faceted geometric loop and cross",
    "obsidian": "A jagged black obsidian crystal shard, sharp oversized triangular facets, angular geometric gem cut",
    "antifirePotion": "A corked potion flask of bright orange liquid, bottle body sculpted from flat angular glass facets",
    "strengthPotion": "A corked round potion flask of deep crimson red liquid, bottle body sculpted from flat angular glass facets",
    "regenPotion": "A corked round potion flask of rich emerald green liquid, bottle body sculpted from flat angular glass facets",
    "healthPotion": "A corked heart-shaped potion bottle of bright rose pink liquid, sculpted from flat angular glass facets",
    "speedPotion": "A corked tall slim potion vial of bright sky blue liquid, sculpted from flat angular glass facets",
}

def gen(item):
    body = json.dumps({"instances": [{"prompt": f"{ITEMS[item]}. {STYLE}"}],
                       "parameters": {"sampleCount": 1, "aspectRatio": "1:1"}}).encode()
    req = urllib.request.Request(URL, data=body, headers={"Content-Type": "application/json", **AUTH_HDR})
    d = None
    for attempt in range(6):
        try:
            with urllib.request.urlopen(req, timeout=120) as r:
                d = json.load(r); break
        except urllib.error.HTTPError as e:
            if e.code == 429 and attempt < 5:
                wait = 20 * (attempt + 1); print(f"    429 rate-limited, waiting {wait}s..."); time.sleep(wait); continue
            raise
    b64 = d["predictions"][0]["bytesBase64Encoded"]
    im = Image.open(io.BytesIO(base64.b64decode(b64))).convert("RGBA")
    im = cutout(im).resize((128, 128), Image.LANCZOS)
    out = f"img/items/{item}.png"
    im.save(out)
    print(f"  {item:16s} -> {out} (128x128, transparent)")

ids = sys.argv[1:] or list(ITEMS)
print(f"generating {len(ids)} item icon(s) via {MODEL}...")
for n, i in enumerate(ids):
    try:
        gen(i)
    except Exception as e:
        print(f"  {i:16s} FAILED: {e}")
    if n < len(ids) - 1:
        time.sleep(15)
print("done.")
