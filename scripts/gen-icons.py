#!/usr/bin/env python3
"""Generate the Prayer + Bestiary UI icons via Vertex AI Imagen (soft painterly style,
matching the existing img/skills/*.png set). Reads the API key from env GKEY. Repeatable.
Usage: GKEY=<vertex-api-key> python3 scripts/gen-icons.py [icon-id ...]"""
import os, sys, json, base64, urllib.request, urllib.error, io, time
from PIL import Image, ImageDraw, ImageFilter

KEY = os.environ.get("GKEY")
if not KEY:
    sys.exit("set GKEY env to the Vertex AI api key")
MODEL = "imagen-3.0-generate-002"
URL = f"https://aiplatform.googleapis.com/v1/publishers/google/models/{MODEL}:predict?key={KEY}"

STYLE = ("Low-poly 3D model, blocky flat-shaded triangular facets, few polygons, crisp geometric low-poly "
         "Blender style, matte untextured surfaces, clean hard facet edges, soft even studio lighting, "
         "single solid object centered and filling most of the frame, NO glow, NO halo, NO aura, NO particles, "
         "NO smoke, isolated on a plain solid pure white background (#ffffff), no ground shadow, no scenery, "
         "no text, no border. Matches a set of low-poly game item icons (like a low-poly bone, ore, gem, potion).")

SENT = (255, 0, 255)  # magenta sentinel for flood-filled background

def cutout(im):
    """White background -> transparent via flood-fill from the 4 corners (keeps interior whites)."""
    rgb = im.convert("RGB")
    w, h = rgb.size
    for xy in [(0, 0), (w - 1, 0), (0, h - 1), (w - 1, h - 1), (w // 2, 0), (w // 2, h - 1)]:
        ImageDraw.floodfill(rgb, xy, SENT, thresh=36)
    px = rgb.load()
    out = im.convert("RGBA")
    op = out.load()
    for y in range(h):
        for x in range(w):
            if px[x, y] == SENT:
                op[x, y] = (0, 0, 0, 0)
    # soften the alpha edge a touch so it doesn't look cut with a knife
    a = out.split()[3].filter(ImageFilter.GaussianBlur(0.6))
    out.putalpha(a)
    return out

MOBS = {  # id : short creature description (low-poly bestiary portrait)
    "wolf": "a grey wolf, snarling", "boar": "a wild boar with tusks", "bear": "a big brown bear",
    "chicken": "a white chicken hen", "cow": "a spotted cow", "sheep": "a fluffy white sheep",
    "rabbit": "a small brown rabbit", "slime": "a translucent green blob slime with two eyes",
    "snake": "a coiled green snake", "skeleton": "a white skeleton warrior", "zombie": "a green rotting zombie",
    "golem": "a grey stone golem", "giant": "a burly hill giant with a club", "dragon": "a fierce red dragon",
    "demon": "a red horned demon", "scarab": "a shiny golden scarab beetle", "scorpion": "a tan desert scorpion",
    "bandit": "a masked rogue bandit in a hood", "mummy": "a bandage-wrapped mummy",
    "bat": "a black bat with spread wings", "spider": "a black spider", "treant": "a walking tree creature (treant)",
    "yeti": "a white furry yeti", "cobra": "a hooded cobra rearing up", "imp": "a small red imp with horns",
    "necromancer": "a dark-robed necromancer", "pharaoh": "a golden egyptian pharaoh king",
    "obsidian": "a black obsidian rock golem",
}

ICONS = {
    # id : (output path, subject)
    "combat":      ("img/skills/combat.png", "Two crossed steel swords with gold hilts"),
    "defence":     ("img/skills/defence.png", "A tall steel kite shield with gold trim edges and a small gold diamond emblem in the centre"),
    "mining":      ("img/skills/mining.png", "A steel mining pickaxe with a wooden handle"),
    "woodcutting": ("img/skills/woodcutting.png", "A woodcutting axe with a wooden handle"),
    "fishing":     ("img/skills/fishing.png", "A fishing rod with a hanging hook, and a small fish"),
    "cooking":     ("img/skills/cooking.png", "A cast-iron cooking pot over the idea of a flame"),
    "farming":     ("img/skills/farming.png", "A bundle of golden wheat stalks tied together"),
    "prayer":    ("img/skills/prayer.png", "Two human hands pressed together in a prayer gesture, warm skin tones, a small gold cross between them"),
    "thickskin": ("img/prayers/thickskin.png", "A sturdy round wooden shield with an iron rim and a central metal boss"),
    "burst":     ("img/prayers/burst.png", "A muscular flexed human arm making a strong fist, warm skin tones"),
    "clarity":   ("img/prayers/clarity.png", "A single stylized human eye with a bright blue iris, alert and focused"),
    "rockskin":  ("img/prayers/rockskin.png", "A shield carved from grey stone, chunky rocky boulder facets"),
    "superstr":  ("img/prayers/superstr.png", "A large powerful clenched fist raised upward, warm skin tones"),
    "restore":   ("img/prayers/restore.png", "A bright red love heart, a symbol of health and vitality"),
    "protmelee": ("img/prayers/protmelee.png", "A tall blue knight's kite shield bearing a gold cross emblem with a steel sword crossed behind it"),
    "bestiary":  ("img/ui/bestiary.png", "A closed thick leather-bound spell tome book with a metal clasp and a small monster claw emblem on the cover, brown and gold"),
}
# bestiary mob portraits -> img/mobs/<id>.png (a friendly front-facing low-poly creature bust)
for _m, _d in MOBS.items():
    ICONS[_m] = (f"img/mobs/{_m}.png", f"{_d}, a cute stylized creature character, front view, full body")

def gen(icon_id):
    out, subject = ICONS[icon_id]
    body = json.dumps({"instances": [{"prompt": f"{subject}. {STYLE}"}],
                       "parameters": {"sampleCount": 1, "aspectRatio": "1:1"}}).encode()
    req = urllib.request.Request(URL, data=body, headers={"Content-Type": "application/json"})
    d = None
    for attempt in range(6):  # retry on 429 (per-minute rate limit) with backoff
        try:
            with urllib.request.urlopen(req, timeout=120) as r:
                d = json.load(r); break
        except urllib.error.HTTPError as e:
            if e.code == 429 and attempt < 5:
                wait = 20 * (attempt + 1); print(f"    429 rate-limited, waiting {wait}s..."); time.sleep(wait); continue
            raise
    b64 = d["predictions"][0]["bytesBase64Encoded"]
    im = Image.open(io.BytesIO(base64.b64decode(b64))).convert("RGBA")
    im = cutout(im)                                   # white bg -> transparent
    im = im.resize((128, 128), Image.LANCZOS)
    os.makedirs(os.path.dirname(out), exist_ok=True)
    im.save(out)
    print(f"  {icon_id:10s} -> {out} (128x128, transparent)")

ids = sys.argv[1:] or list(ICONS)
print(f"generating {len(ids)} icon(s) via {MODEL}...")
for n, i in enumerate(ids):
    try:
        gen(i)
    except Exception as e:
        print(f"  {i:10s} FAILED: {e}")
    if n < len(ids) - 1:
        time.sleep(15)  # space requests under the per-minute Imagen quota
print("done.")
