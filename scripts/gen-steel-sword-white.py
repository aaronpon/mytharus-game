# Recolour the STEEL sword icon (tier 3) from blue -> WHITE / near-white polished steel via
# Gemini image-to-image, keeping the exact shape. Composite the result through the ORIGINAL
# alpha so the silhouette stays pixel-clean (transparent background preserved).
import json, base64, os, io, time, urllib.request, urllib.error
from PIL import Image
KEY=open(os.path.expanduser("~/.mytharus-gkey")).read().strip()
URL=f"https://aiplatform.googleapis.com/v1/publishers/google/models/gemini-3-pro-image-preview:generateContent?key={KEY}"
SRC="/home/james/mytharus-web/gamevoxel/img/weapons/sword3.png"
PROMPT=("Recolour the BLADE of this sword to bright WHITE / near-white polished steel — a whitish "
        "silver, almost white, with soft grey shading for form. Do NOT make it blue. Keep the EXACT "
        "same shape, size, angle, crossguard, leather grip and round pommel — change ONLY the blade "
        "colour. Low-poly game item icon on a plain flat background, sword fills the frame the same "
        "way as the input.")
orig=Image.open(SRC).convert("RGBA")
alpha=orig.split()[3]
b64=base64.b64encode(open(SRC,"rb").read()).decode()
body=json.dumps({"contents":[{"role":"user","parts":[{"inlineData":{"mimeType":"image/png","data":b64}},{"text":PROMPT}]}],"generationConfig":{"responseModalities":["TEXT","IMAGE"]}}).encode()
for a in range(5):
    try:
        with urllib.request.urlopen(urllib.request.Request(URL,data=body,headers={"Content-Type":"application/json"}),timeout=180) as r: d=json.load(r)
        got=False
        for p in d["candidates"][0]["content"]["parts"]:
            idt=p.get("inlineData") or p.get("inline_data")
            if idt:
                im=Image.open(io.BytesIO(base64.b64decode(idt["data"]))).convert("RGB"); s=min(im.size)
                im=im.crop(((im.width-s)//2,(im.height-s)//2,(im.width+s)//2,(im.height+s)//2)).resize((128,128),Image.LANCZOS)
                im=im.convert("RGBA"); im.putalpha(alpha)   # reuse original silhouette -> clean edges
                im.save(SRC); print("OK saved",SRC); got=True; break
        if got: break
    except urllib.error.HTTPError as e:
        if e.code==429 and a<4: t=20*(a+1); print("429",t); time.sleep(t); continue
        print("HTTP",e.code, e.read()[:300]); break
print("DONE")
