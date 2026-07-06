# Reusable: recolour a set of STEEL character face-tiles into BRONZE (t1) and IRON (t2)
# via Gemini image-to-image, keeping the exact design. Point it at /tmp/face-*.png tiles
# (front/side/top/back) or adapt the input paths. See docs/building-art.md "Character armour
# as textured cubes". Output -> img/char/helm-t{1,2}-{face}.png.
import json, base64, os, io, time, urllib.request, urllib.error
from PIL import Image
KEY=open(os.path.expanduser("~/.mytharus-gkey")).read().strip()
URL=f"https://aiplatform.googleapis.com/v1/publishers/google/models/gemini-3-pro-image-preview:generateContent?key={KEY}"
TIERS={
 "t1":"Recolour the METAL of this helmet tile to warm reddish-brown BRONZE / copper (keep it clearly bronze, not gold).",
 "t2":"Recolour the METAL of this helmet tile to plain dark grey IRON (slightly darker, less shiny than steel).",
}
COMMON=(" Keep the EXACT same design, layout, gold trim frame, rivets, and (if present) the T-visor and blue gem — ONLY "
        "change the base metal colour. Flat STRAIGHT-ON square game texture tile, fills the entire frame edge to edge.")
def gen(tier,face,prompt):
    b64=base64.b64encode(open(f"/tmp/face-{face if face!='front' else 'front-big'}.png","rb").read()).decode()
    body=json.dumps({"contents":[{"role":"user","parts":[{"inlineData":{"mimeType":"image/png","data":b64}},{"text":prompt+COMMON}]}],"generationConfig":{"responseModalities":["TEXT","IMAGE"]}}).encode()
    for a in range(5):
        try:
            with urllib.request.urlopen(urllib.request.Request(URL,data=body,headers={"Content-Type":"application/json"}),timeout=180) as r: d=json.load(r)
            for p in d["candidates"][0]["content"]["parts"]:
                idt=p.get("inlineData") or p.get("inline_data")
                if idt:
                    im=Image.open(io.BytesIO(base64.b64decode(idt["data"]))).convert("RGB"); s=min(im.size)
                    im=im.crop(((im.width-s)//2,(im.height-s)//2,(im.width+s)//2,(im.height+s)//2)).resize((128,128),Image.LANCZOS)
                    im.save(f"/home/james/mytharus-game/img/char/helm-{tier}-{face}.png"); print("OK",tier,face); return
        except urllib.error.HTTPError as e:
            if e.code==429 and a<4: t=20*(a+1); print("429",tier,face,t); time.sleep(t); continue
            print("HTTP",tier,face,e.code); return
for tier,prompt in TIERS.items():
    for face in ["front","side","top","back"]:
        gen(tier,face,prompt); time.sleep(6)
print("DONE")
