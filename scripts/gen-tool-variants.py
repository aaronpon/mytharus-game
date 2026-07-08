# Generate several SHAPE variants of the pickaxe and axe icons for the user to pick from.
# Image-to-image off the current icons (keeps the low-poly faceted game style), each prompt asks for
# a different head shape. White-bg cutout -> transparent. Output a labelled montage, no deploy.
import json, base64, os, io, time, urllib.request, urllib.error
from collections import deque
from PIL import Image, ImageFilter, ImageDraw, ImageFont
KEY=open(os.path.expanduser("~/.mytharus-gkey")).read().strip()
URL=f"https://aiplatform.googleapis.com/v1/publishers/google/models/gemini-3-pro-image-preview:generateContent?key={KEY}"
IMG="/home/james/mytharus-web/gamevoxel/img"
OUT="/tmp/variants"; os.makedirs(OUT,exist_ok=True)

STYLE=(" Low-poly flat-shaded faceted GAME ITEM ICON matching a RuneScape-like voxel game, thick dark "
       "outline, single item centred and upright, on a plain PURE WHITE background, fills most of the frame.")

PICKS={
 "pick_osrs":"Redraw as a CLASSIC RUNESCAPE PICKAXE: a curved metal head on top of a wooden handle, with ONE long sharp pick point sweeping forward-up and a shorter blunt counter-weight on the other side (asymmetric miner's pick).",
 "pick_double":"Redraw as a symmetric MINER'S PICK: a gently curved horizontal head with a sharp point on BOTH ends, mounted on a wooden handle (like a crescent).",
 "pick_t":"Redraw as a straight T-SHAPED pickaxe: a straight horizontal double-pointed head across the top of a straight vertical wooden handle.",
 "pick_chunky":"Redraw as a CHUNKY low-poly pickaxe: a thick faceted angular head with one bold forward point and a small back spike, short thick wooden handle.",
}
AXES={
 "axe_hatchet":"Redraw as a CLASSIC WOODCUTTING HATCHET: a single curved bit (blade) on ONE side of a wooden handle, the cutting edge flaring out, small poll on the back.",
 "axe_broad":"Redraw as a BROAD FELLING AXE: one large wide flared single-bit blade, tall cutting edge, sturdy wooden handle.",
 "axe_double":"Redraw as a DOUBLE-BIT AXE: a symmetric blade on BOTH sides of the handle head, both cutting edges flared, wooden handle.",
 "axe_bearded":"Redraw as a BEARDED VIKING AXE: a single-bit blade whose lower edge extends down into a long 'beard', wooden handle.",
}

def cut(im):
    im=im.convert("RGBA"); px=im.load(); W,H=im.size; seen=[[False]*W for _ in range(H)]; dq=deque()
    for x in range(W): dq+=[(x,0),(x,H-1)]
    for y in range(H): dq+=[(0,y),(W-1,y)]
    while dq:
        x,y=dq.popleft()
        if x<0 or y<0 or x>=W or y>=H or seen[y][x]: continue
        seen[y][x]=True; r,g,b,a=px[x,y]
        if not(r>236 and g>236 and b>236): continue
        px[x,y]=(r,g,b,0); dq+=[(x+1,y),(x-1,y),(x,y+1),(x,y-1)]
    for y in range(H):
        for x in range(W):
            r,g,b,a=px[x,y]
            if a>0 and min(r,g,b)>246: px[x,y]=(r,g,b,0)
    im.putalpha(im.split()[3].filter(ImageFilter.MinFilter(3))); return im

def gen(src,prompt,out):
    b64=base64.b64encode(open(src,"rb").read()).decode()
    body=json.dumps({"contents":[{"role":"user","parts":[{"inlineData":{"mimeType":"image/png","data":b64}},{"text":prompt+STYLE}]}],"generationConfig":{"responseModalities":["TEXT","IMAGE"]}}).encode()
    for a in range(5):
        try:
            with urllib.request.urlopen(urllib.request.Request(URL,data=body,headers={"Content-Type":"application/json"}),timeout=180) as r: d=json.load(r)
            for p in d["candidates"][0]["content"]["parts"]:
                idt=p.get("inlineData") or p.get("inline_data")
                if idt:
                    im=Image.open(io.BytesIO(base64.b64decode(idt["data"]))).convert("RGB"); s=min(im.size)
                    im=im.crop(((im.width-s)//2,(im.height-s)//2,(im.width+s)//2,(im.height+s)//2)).resize((128,128),Image.LANCZOS)
                    cut(im).save(out); print("OK",os.path.basename(out)); return True
        except urllib.error.HTTPError as e:
            if e.code==429 and a<4: t=20*(a+1); print("429",t); time.sleep(t); continue
            print("HTTP",e.code); return False
    return False

for k,p in PICKS.items(): gen(f"{IMG}/tools/pick.png", p, f"{OUT}/{k}.png"); time.sleep(6)
for k,p in AXES.items():  gen(f"{IMG}/tools/axe.png",  p, f"{OUT}/{k}.png"); time.sleep(6)

# labelled montage: row 1 picks, row 2 axes
def montage():
    C=150; keys=[list(PICKS),list(AXES)]
    canvas=Image.new("RGBA",(C*4,C*2),(34,34,40,255)); dr=ImageDraw.Draw(canvas)
    try: font=ImageFont.truetype("/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",16)
    except Exception: font=ImageFont.load_default()
    for r,ks in enumerate(keys):
        for c,k in enumerate(ks):
            f=f"{OUT}/{k}.png"
            if os.path.exists(f):
                im=Image.open(f).convert("RGBA").resize((C-16,C-16)); canvas.alpha_composite(im,(c*C+8,r*C+8))
            dr.text((c*C+8,r*C+2), k, fill=(255,220,120), font=font)
    canvas.convert("RGB").save("/tmp/tool_variants.png"); print("montage /tmp/tool_variants.png")
montage()
