// MIT — shared local-space anatomical constraints and weapon attachment plane.
// Coordinates are lateral, forward and up; no world-state, RNG or live physics.
export interface RigVec3{readonly l:number;readonly f:number;readonly h:number}
export const rigVector=(l:number,f:number,h:number):RigVec3=>({l,f,h});
const add=(a:RigVec3,b:RigVec3)=>rigVector(a.l+b.l,a.f+b.f,a.h+b.h);
const sub=(a:RigVec3,b:RigVec3)=>rigVector(a.l-b.l,a.f-b.f,a.h-b.h);
const scale=(a:RigVec3,s:number)=>rigVector(a.l*s,a.f*s,a.h*s);
const dot=(a:RigVec3,b:RigVec3)=>a.l*b.l+a.f*b.f+a.h*b.h;
const length=(a:RigVec3)=>Math.hypot(a.l,a.f,a.h);
const unit=(a:RigVec3)=>scale(a,1/length(a));
export const rigDistance=(a:RigVec3,b:RigVec3)=>length(sub(a,b));

/** Analytic two-link solve. The bend vector selects the elbow/knee plane;
 * clamp the actual end within reach rather than stretching either segment.
 * Authored bone lengths must be finite and positive. */
export function solveTwoBone(root:RigVec3,target:RigVec3,bend:RigVec3,upper:number,lower:number){
  const delta=sub(target,root),distance=length(delta);
  const direction=distance>1e-8?scale(delta,1/distance):rigVector(0,0,-1);
  const epsilon=Math.min(.01,Math.min(upper,lower)*.01);
  const reach=Math.max(Math.abs(upper-lower)+epsilon,Math.min(upper+lower-epsilon,distance));
  let normal=sub(bend,scale(direction,dot(bend,direction)));
  if(length(normal)<1e-8){
    const axes=[rigVector(1,0,0),rigVector(0,1,0),rigVector(0,0,1)];
    const axis=axes.sort((a,b)=>Math.abs(dot(a,direction))-Math.abs(dot(b,direction)))[0]!;
    normal=sub(axis,scale(direction,dot(axis,direction)));
  }
  normal=unit(normal);
  const along=(upper*upper-lower*lower+reach*reach)/(2*reach);
  const rise=Math.sqrt(Math.max(0,upper*upper-along*along));
  return {joint:add(root,add(scale(direction,along),scale(normal,rise))),end:add(root,scale(direction,reach))};
}
export interface RigAttachment{readonly grip:RigVec3;local(x:number,y:number):RigVec3}
/** Project the real weapon plane with the body. The blade axis is local -Y;
 * the cross axis is perpendicular, including the tilt. The bow's wooden
 * handle is x=6, so both string and grip have one authoritative transform. */
export function createRigAttachment(grip:RigVec3,side:1|-1,yaw:number,tilt:number,anchorX=0):RigAttachment{
  const c=Math.cos(yaw),s=Math.sin(yaw),t=Math.sin(tilt),u=Math.cos(tilt);
  const axis=rigVector(side*c*t,s*t,u),cross=rigVector(side*c*u,s*u,-t);
  return {grip,local(x,y){return add(grip,add(scale(cross,x-anchorX),scale(axis,-y)));}};
}

/** Fit the weapon as a single rigid object. The secondary reach sphere is
 * translated by the support offset. Both wrists can reach the same weapon.
 * Equal reach for both arms; authored offsets must leave an intersection. */
export function fitSharedGrip(desired:RigVec3,mainRoot:RigVec3,offRoot:RigVec3,supportDelta:RigVec3,reach:number):RigVec3{
  const other=sub(offRoot,supportDelta);
  const center=scale(add(mainRoot,other),.5);
  const ray=sub(desired,center);
  const aa=dot(ray,ray);
  if(aa<1e-12)return center;
  let t=1;
  for(const root of [mainRoot,other]){
    const d=sub(center,root),b=dot(d,ray),c=dot(d,d)-reach*reach;
    if(c>0)throw new RangeError('Unreachable shared grip geometry');
    t=Math.min(t,(-b+Math.sqrt(Math.max(0,b*b-aa*c)))/aa);
  }
  return add(center,scale(ray,Math.max(0,t)));
}
/** Crossbow stock and bow limbs lie in a horizontal plane, pitched slightly
 * downward at rest. The second hand is forward of the trigger grip. */
export function createCrossbowAttachment(grip:RigVec3,yaw:number,pitch:number):RigAttachment{
  const c=Math.cos(yaw),s=Math.sin(yaw),cp=Math.cos(pitch);
  const axis=rigVector(c*cp,s*cp,Math.sin(pitch)),cross=rigVector(-s,c,0);
  return {grip,local(x,y){return add(grip,add(scale(cross,x),scale(axis,-y)));}};
}

/** Intersection of projected-cell slabs and reachable wrist spheres.
 * Iterative projection is only an offline pose fitting step. Never stretch
 * a bone or change the weapon's dimensions; return no fit if infeasible. */
export interface RigSlab{readonly axis:RigVec3;readonly min:number;readonly max:number}
export function fitRigTranslation(desired:RigVec3,slabs:readonly RigSlab[],roots:readonly RigVec3[],reach:number):RigVec3|undefined{
  if(slabs.some(s=>s.min>s.max))return undefined;
  let p=desired;
  const valid=()=>slabs.every(s=>{const value=dot(p,s.axis);return value>=s.min-.001&&value<=s.max+.001;})
    &&roots.every(root=>rigDistance(p,root)<=reach+.001);
  for(let i=0;i<32;i++){
    if(valid())return p;
    for(const s of slabs){
      const value=dot(p,s.axis),next=Math.max(s.min,Math.min(s.max,value));
      if(next!==value)p=add(p,scale(s.axis,(next-value)/dot(s.axis,s.axis)));
    }
    for(const root of roots){
      const delta=sub(p,root),d=length(delta);
      if(d>reach)p=add(root,scale(delta,reach/d));
    }
  }
  return valid()?p:undefined;
}
