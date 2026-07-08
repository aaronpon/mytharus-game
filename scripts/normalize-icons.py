# Normalise the weapon/tool icons: rotate each so its long axis / business end points to the
# UPPER-RIGHT (a consistent rightward tilt), then uniform-scale so every item's longest side is the
# same length, centred on a 128x128 transparent canvas. Per-item clockwise rotation is tuned by eye.
import sys, os
from PIL import Image
BASE="/home/james/mytharus-web/gamevoxel/img"
TARGET_LONG=104          # every item's longer side scales to this -> same size
CANVAS=128

# per-item CLOCKWISE degrees to bring the business end to the upper-right (~30 deg right of vertical)
ROT_CW={
 "weapons/sword1.png":70, "weapons/sword2.png":42, "weapons/sword3.png":16,
 "tools/axe.png":70, "tools/hoe.png":5, "tools/rod.png":0,
 "tools/pick.png":30, "tools/pick2.png":30, "tools/pick3.png":30,
 "tools/can.png":0,
}

def norm(rel, cw, dst_dir):
    im=Image.open(f"{BASE}/{rel}").convert("RGBA")
    bb=im.split()[3].getbbox();  im=im.crop(bb)                      # trim to content
    if cw: im=im.rotate(-cw, resample=Image.BICUBIC, expand=True)    # rotate CW
    bb=im.split()[3].getbbox();  im=im.crop(bb)                      # re-trim after rotate
    w,h=im.size; s=TARGET_LONG/max(w,h)
    im=im.resize((max(1,round(w*s)),max(1,round(h*s))), Image.LANCZOS)  # uniform size
    out=Image.new("RGBA",(CANVAS,CANVAS),(0,0,0,0))
    out.alpha_composite(im, ((CANVAS-im.width)//2,(CANVAS-im.height)//2))
    os.makedirs(f"{dst_dir}/{os.path.dirname(rel)}",exist_ok=True)
    out.save(f"{dst_dir}/{rel}"); return out

if __name__=="__main__":
    dst=sys.argv[1] if len(sys.argv)>1 else "/tmp/normprev"
    for rel in ROT_CW: norm(rel, ROT_CW[rel], dst)
    # preview montage
    C=110; per=len(ROT_CW); mont=Image.new("RGBA",(C*per,C),(38,38,44,255))
    for i,rel in enumerate(ROT_CW):
        im=Image.open(f"{dst}/{rel}").convert("RGBA").resize((C,C)); mont.alpha_composite(im,(i*C,0))
    mont.convert("RGB").save("/tmp/normprev.png"); print("preview -> /tmp/normprev.png  dst=",dst)
