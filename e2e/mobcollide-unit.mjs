import { World, T } from "/home/ec2-user/mytharus-game/js/world.js";
const w = new World(80,80,1337);
const h = w.houses.find(b=>b.foot>=3) || w.houses[0];
const inFoot=(x,y)=>x>=h.x&&x<h.x+h.foot&&y>=h.y&&y<h.y+h.foot&&!(h.door&&x===h.door.x&&y===h.door.y);
// footprint tile centers (non-door)
const foot=[]; for(let y=h.y;y<h.y+h.foot;y++)for(let x=h.x;x<h.x+h.foot;x++)if(inFoot(x,y))foot.push([x,y]);
function sim(margin){
  let m={x:h.x+1,y:h.y+h.foot+1};            // start just below the house
  const target={x:h.x+1,y:h.y-2};             // target above -> mob chases THROUGH the house
  const dt=0.05,speed=2.5; let onFoot=0,minDist=99;
  for(let t=0;t<3000;t++){
    const dx=target.x-m.x,dy=target.y-m.y,nd=Math.hypot(dx,dy)||1,mvx=dx/nd,mvy=dy/nd,sp=speed*dt;
    const nx=m.x+mvx*sp,ny=m.y+mvy*sp,ex=margin*Math.sign(mvx),ey=margin*Math.sign(mvy);
    if(!w.isSolid(Math.round(nx+ex),Math.round(m.y)))m.x=nx;
    if(!w.isSolid(Math.round(m.x),Math.round(ny+ey)))m.y=ny;
    if(inFoot(Math.round(m.x),Math.round(m.y)))onFoot++;          // center ever ON a footprint tile?
    for(const [fx,fy] of foot){const d=Math.hypot(m.x-fx,m.y-fy);if(d<minDist)minDist=d;} // closest approach
    if(Math.hypot(m.x-target.x,m.y-target.y)<0.6)break;
  }
  return {onFoot,minDist:+minDist.toFixed(2),final:[+m.x.toFixed(2),+m.y.toFixed(2)]};
}
const before=sim(0), after=sim(0.45);
console.log("house:",JSON.stringify({x:h.x,y:h.y,foot:h.foot}));
console.log("NO margin :",JSON.stringify(before));
console.log("0.45 margin:",JSON.stringify(after));
const ok = after.onFoot===0 && after.minDist >= 0.95;   // center never on footprint + body stays ~1 tile from it (no sprite overlap)
console.log(ok?"✓ mob keeps OFF the house footprint (no overlap)":"✗ mob still overlaps");
process.exit(ok?0:1);
