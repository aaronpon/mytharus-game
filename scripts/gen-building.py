#!/usr/bin/env python3
"""
Generate painterly isometric BUILDING sprites for Mytharus, and cut them out to
transparent PNGs ready to drop into js/render.js's BUILDING_SPRITES system.

WHY THIS EXISTS / HOW IT WORKS
------------------------------
We use Google's Gemini image model `gemini-3-pro-image-preview` in IMAGE-TO-IMAGE
mode: feed it a reference building (a procedural render, or a previous sprite) plus
a text instruction, and it returns an improved / re-oriented version.

Auth: the Vertex EXPRESS-MODE api key in ~/.mytharus-gkey (chmod 600).
  * Endpoint MUST be the Vertex host:
      https://aiplatform.googleapis.com/v1/publishers/google/models/<MODEL>:generateContent?key=KEY
  * The Gemini *Developer* API (generativelanguage.googleapis.com) is BLOCKED for
    this key (403 API_KEY_SERVICE_BLOCKED) — do NOT use it.
  * Only `gemini-3-pro-image-preview` resolves as a publisher model there; the
    gemini-2.x-flash-image names 404.

Request body:
  {"contents":[{"role":"user","parts":[
     {"inlineData":{"mimeType":"image/png","data":<b64>}},
     {"text":<prompt>}]}],
   "generationConfig":{"responseModalities":["TEXT","IMAGE"]}}
The image comes back as an inlineData part on candidates[0].content.parts.

CUTOUT GOTCHA
-------------
The model returns the building on a ~pure-white background. We remove it with a
flood-fill from the borders. Threshold matters a LOT:
  * thresh ~34 EATS light highlights on dark slate roofs -> see-through holes that
    look "white on top". Use thresh ~11-14 for anything with a dark roof.
  * Then erode the alpha 1px (MinFilter(3)) + tiny blur to kill the white fringe.
We ALWAYS keep the raw output (<name>-raw.png) so we can re-cut without paying for
another generation.

FACING VARIANTS
---------------
Buildings in the world are placed face="sw" (door on the LEFT/front wall, i.e.
"south") or face="se" (door on the RIGHT wall, i.e. "east"). Rather than mirror the
art (which flips sign text backwards), we generate BOTH orientations:
  --face south  -> keep entrance on the left wall (usually the reference already is)
  --face east   -> instruct the model to move the entrance to the right wall
Save as img/buildings/<model>_sw.png (south) and img/buildings/<model>_se.png (east).

USAGE
-----
  # improve a reference into a south-facing sprite
  python3 scripts/gen-building.py --ref /tmp/bld-store.png --name store \
      --prompt "A general goods SHOP: timber storefront, green awning, 'SHOP' sign, barrels."

  # make the east-facing variant from an existing south sprite
  python3 scripts/gen-building.py --ref img/buildings/store_sw.png --name store --face east

  --out-dir defaults to /tmp; pass --out-dir img/buildings to write straight in.
  --variants N generates N candidates (name-1, name-2, ...).
"""
import argparse, base64, io, json, os, sys, time, urllib.request, urllib.error
from PIL import Image, ImageDraw, ImageFilter

KEY = open(os.path.expanduser("~/.mytharus-gkey")).read().strip()
MODEL = "gemini-3-pro-image-preview"
URL = f"https://aiplatform.googleapis.com/v1/publishers/google/models/{MODEL}:generateContent?key={KEY}"

STYLE = ("Keep the EXACT same isometric 3/4 view angle and overall silhouette/footprint as the reference. "
         "Polished painterly stylized low-poly RPG game building asset (RuneScape / Clash-of-Clans quality), "
         "warm and readable, clean facets, soft even daylight. Keep any existing sign text exactly, correctly "
         "readable (never mirrored). Isolate on a PURE FLAT WHITE #ffffff background — no ground, no grass, no "
         "shadow, no text captions.")
EAST = ("Take this isometric building and move its ENTRANCE — door, sign, awning/portico — onto the OTHER front "
        "wall: the RIGHT-hand wall facing lower-right (east). The left wall becomes plain windows to match. ")

SENT = (255, 0, 255)
def cutout(raw, thresh=12):
    raw = raw.convert("RGBA"); w, h = raw.size; rgb = raw.convert("RGB")
    seeds = [(0,0),(w-1,0),(0,h-1),(w-1,h-1),(w//2,0),(0,h//2),(w-1,h//2),(w//4,0),(3*w//4,0),(w//4,h-1),(3*w//4,h-1)]
    for xy in seeds:
        ImageDraw.floodfill(rgb, xy, SENT, thresh=thresh)
    px = rgb.load(); im = raw.copy(); op = im.load()
    for y in range(h):
        for x in range(w):
            if px[x, y] == SENT:
                op[x, y] = (0, 0, 0, 0)
    a = im.split()[3].filter(ImageFilter.MinFilter(3)).filter(ImageFilter.GaussianBlur(0.4))
    im.putalpha(a); bb = im.getbbox()
    return im.crop(bb) if bb else im

def generate(ref, prompt):
    b64 = base64.b64encode(open(ref, "rb").read()).decode()
    mime = "image/png" if ref.lower().endswith(".png") else "image/jpeg"
    body = json.dumps({"contents": [{"role": "user", "parts": [
        {"inlineData": {"mimeType": mime, "data": b64}}, {"text": prompt}]}],
        "generationConfig": {"responseModalities": ["TEXT", "IMAGE"]}}).encode()
    for attempt in range(5):
        try:
            with urllib.request.urlopen(urllib.request.Request(
                    URL, data=body, headers={"Content-Type": "application/json"}), timeout=180) as r:
                d = json.load(r)
            for p in d["candidates"][0]["content"]["parts"]:
                idt = p.get("inlineData") or p.get("inline_data")
                if idt:
                    return Image.open(io.BytesIO(base64.b64decode(idt["data"])))
            raise RuntimeError("no image part in response")
        except urllib.error.HTTPError as e:
            if e.code == 429 and attempt < 4:
                w = 20 * (attempt + 1); print(f"  429, wait {w}s", file=sys.stderr); time.sleep(w); continue
            raise RuntimeError(f"HTTP {e.code}: {e.read().decode()[:200]}")
    raise RuntimeError("exhausted retries")

def main():
    ap = argparse.ArgumentParser(description="Generate + cut out a Mytharus building sprite")
    ap.add_argument("--ref", required=True, help="reference image (procedural render or prior sprite)")
    ap.add_argument("--name", required=True, help="output base name / model (e.g. store)")
    ap.add_argument("--face", choices=["south", "east"], default="south", help="entrance wall")
    ap.add_argument("--prompt", default="", help="building-specific description (materials, sign, roof)")
    ap.add_argument("--variants", type=int, default=1)
    ap.add_argument("--thresh", type=int, default=12, help="cutout flood threshold (11-14 for dark roofs)")
    ap.add_argument("--out-dir", default="/tmp")
    a = ap.parse_args()
    os.makedirs(a.out_dir, exist_ok=True)
    lead = EAST if a.face == "east" else ""
    prompt = lead + (a.prompt + " " if a.prompt else "") + STYLE
    suffix = "_se" if a.face == "east" else "_sw"
    for i in range(a.variants):
        tag = a.name + (f"-{i+1}" if a.variants > 1 else "")
        try:
            raw = generate(a.ref, prompt)
            raw.save(os.path.join(a.out_dir, f"{tag}{suffix}-raw.png"))
            cutout(raw, a.thresh).save(os.path.join(a.out_dir, f"{tag}{suffix}.png"))
            print("OK", os.path.join(a.out_dir, f"{tag}{suffix}.png"))
        except Exception as e:
            print("FAIL", tag, e, file=sys.stderr)
        if a.variants > 1:
            time.sleep(6)

if __name__ == "__main__":
    main()
