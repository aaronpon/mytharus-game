# Orient each sword so its blade points exactly 45 deg to the UPPER-RIGHT, uniform size, centred.
# Measure the blade axis via PCA on the opaque pixels, decide the tip end (farthest extent from the
# centroid -> tip, since the blade is longer than the grip), then rotate that direction onto 45 deg.
import sys, math
from PIL import Image
BASE="/home/james/mytharus-web/gamevoxel/img/weapons"
TARGET_LONG=104; CANVAS=128
# read the CURRENT (already-normalised) sword icons as source
SRC={"sword1.png":None,"sword2.png":None,"sword3.png":None}

# tip-up correction is a binary per sword (PCA gives the axis LINE, not direction) — set by eye.
FLIP={"sword1.png":False,"sword2.png":False,"sword3.png":False}

def line_angle(im):
    px=im.split()[3].load(); W,H=im.size
    pts=[(x,y) for y in range(H) for x in range(W) if px[x,y]>40]
    n=len(pts); mx=sum(p[0] for p in pts)/n; my=sum(p[1] for p in pts)/n
    a=b=c=0.0
    for x,y in pts:
        dx=x-mx; dy=y-my; a+=dx*dx; b+=dx*dy; c+=dy*dy
    return math.degrees(0.5*math.atan2(2*b/n, (a-c)/n))   # principal-axis LINE angle, in [-90,90]

def orient(name, dst_dir):
    im=Image.open(f"{BASE}/{name}").convert("RGBA")
    bb=im.split()[3].getbbox(); im=im.crop(bb)
    cur=line_angle(im)             # blade LINE angle (image coords, y down), in [-90,90]
    target=-45.0                   # up-right line (y-down: -45 deg is up and to the right)
    rot=cur-target                 # PIL rotate() is CCW; in y-down space this brings cur -> target
    if FLIP[name]: rot+=180        # tip-up correction (binary, set by eye)
    im=im.rotate(rot, resample=Image.BICUBIC, expand=True)
    bb=im.split()[3].getbbox(); im=im.crop(bb)
    w,h=im.size; s=TARGET_LONG/max(w,h)
    im=im.resize((max(1,round(w*s)),max(1,round(h*s))),Image.LANCZOS)
    out=Image.new("RGBA",(CANVAS,CANVAS),(0,0,0,0))
    out.alpha_composite(im,((CANVAS-im.width)//2,(CANVAS-im.height)//2))
    import os; os.makedirs(dst_dir,exist_ok=True); out.save(f"{dst_dir}/{name}")
    print(name,"cur=%.1f rot=%.1f"%(cur,rot)); return out

if __name__=="__main__":
    dst=sys.argv[1] if len(sys.argv)>1 else "/tmp/swords"
    C=120; mont=Image.new("RGBA",(C*3,C),(38,38,44,255))
    for i,n in enumerate(SRC):
        o=orient(n,dst); mont.alpha_composite(o.resize((C,C)),(i*C,0))
    mont.convert("RGB").save("/tmp/swords.png"); print("preview /tmp/swords.png")
