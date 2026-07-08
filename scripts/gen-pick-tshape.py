# Regenerate the pickaxe icons as a classic T-SHAPED pickaxe, low-poly, in three tier colours that
# match the canonical metal palette (bronze / iron-dark / steel-white). Two-stage:
#   stage 1: image-to-image from the current bronze pick -> T-shaped bronze pick (base shape)
#   stage 2: recolour that bronze T-pick -> iron (dark grey) and steel (near-white)
# White-background floodfill cutout -> transparent, matching the other item icons.
import json, base64, os, io, sys, time, urllib.request, urllib.error
from PIL import Image, ImageFilter
KEY=open(os.path.expanduser("~/.mytharus-gkey")).read().strip()
URL=f"https://aiplatform.googleapis.com/v1/publishers/google/models/gemini-3-pro-image-preview:generateContent?key={KEY}"
DST="/home/james/mytharus-web/gamevoxel/img/tools"

def cut_white(im):
    im=im.convert("RGBA"); px=im.load(); W,H=im.size
    from collections import deque
    seen=[[False]*W for _ in range(H)]; dq=deque()
    for x in range(W):
        for y in (0,H-1):
            dq.append((x,y))
    for y in range(H):
        for x in (0,W-1):
            dq.append((x,y))
    def white(p): r,g,b,a=p; return r>236 and g>236 and b>236
    while dq:
        x,y=dq.popleft()
        if x<0 or y<0 or x>=W or y>=H or seen[y][x]: continue
        seen[y][x]=True
        if not white(px[x,y]): continue
        px[x,y]=(px[x,y][0],px[x,y][1],px[x,y][2],0)
        dq.extend([(x+1,y),(x-1,y),(x,y+1),(x,y-1)])
    # kill trapped near-white speckles inside the silhouette
    for y in range(H):
        for x in range(W):
            r,g,b,a=px[x,y]
            if a>0 and min(r,g,b)>246: px[x,y]=(r,g,b,0)
    # erode 1px to shave white fringe
    a=im.split()[3].filter(ImageFilter.MinFilter(3))
    im.putalpha(a)
    return im

def gen(src_path, prompt, out_path):
    b64=base64.b64encode(open(src_path,"rb").read()).decode()
    body=json.dumps({"contents":[{"role":"user","parts":[{"inlineData":{"mimeType":"image/png","data":b64}},{"text":prompt}]}],"generationConfig":{"responseModalities":["TEXT","IMAGE"]}}).encode()
    for a in range(5):
        try:
            with urllib.request.urlopen(urllib.request.Request(URL,data=body,headers={"Content-Type":"application/json"}),timeout=180) as r: d=json.load(r)
            for p in d["candidates"][0]["content"]["parts"]:
                idt=p.get("inlineData") or p.get("inline_data")
                if idt:
                    im=Image.open(io.BytesIO(base64.b64decode(idt["data"]))).convert("RGB"); s=min(im.size)
                    im=im.crop(((im.width-s)//2,(im.height-s)//2,(im.width+s)//2,(im.height+s)//2)).resize((128,128),Image.LANCZOS)
                    im=cut_white(im); im.save(out_path); print("OK",out_path); return True
        except urllib.error.HTTPError as e:
            if e.code==429 and a<4: t=20*(a+1); print("429",t); time.sleep(t); continue
            print("HTTP",e.code, e.read()[:300]); return False
    return False

STYLE=(" Low-poly flat-shaded GAME ICON, chunky faceted low-poly style matching a RuneScape-like "
       "voxel game, thick dark outline, single item centred, on a plain PURE WHITE background, "
       "item fills most of the frame.")
BRONZE=("Redraw this pickaxe as a CLASSIC T-SHAPED PICKAXE: one straight HORIZONTAL metal head "
        "with a sharp point on BOTH ends (left and right, symmetric), mounted across the very TOP "
        "of a straight VERTICAL wooden handle so the whole tool forms a clear letter T. Keep the "
        "warm reddish-brown BRONZE / copper metal."+STYLE)

if __name__=="__main__":
    stage=sys.argv[1] if len(sys.argv)>1 else "all"
    if stage in ("all","bronze"):
        gen(f"{DST}/pick.png", BRONZE, f"{DST}/pick.png"); time.sleep(6)
    if stage in ("all","recolor"):
        IRON=("Recolour the METAL of this T-shaped pickaxe head to plain DARK GREY IRON (a clear "
              "medium-dark grey, distinctly darker and less shiny than steel). Keep the EXACT same "
              "T shape, handle and proportions — change only the metal colour."+STYLE)
        STEEL=("Recolour the METAL of this T-shaped pickaxe head to bright near-WHITE polished STEEL "
               "(whitish silver, almost white, clearly lighter than iron). Keep the EXACT same T "
               "shape, handle and proportions — change only the metal colour."+STYLE)
        gen(f"{DST}/pick.png", IRON, f"{DST}/pick2.png"); time.sleep(6)
        gen(f"{DST}/pick.png", STEEL, f"{DST}/pick3.png")
    print("DONE",stage)
