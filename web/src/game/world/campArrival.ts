// MIT — bounded fresh-arrival clearance, not a change to the camp manifest (#399).
import type {Point} from '../core/types';
import type {TownEntry} from './townManifest';
import {ACTOR_RADIUS,type Obstacle,type createZoneNavigation} from './navigation';

export const MAX_CAMP_ARRIVAL_SHIFT=32;
export type CampArrivalResident=Pick<TownEntry,'id'|'role'|'position'|'interactionRange'|'collisionRadius'>;
type Navigation=Pick<ReturnType<typeof createZoneNavigation>,'canOccupy'|'movementSegmentClear'|'hasLineOfSight'>;
type Rect=readonly [number,number,number,number];
const distance=(a:Readonly<Point>,b:Readonly<Point>)=>Math.hypot(a.x-b.x,a.y-b.y);
const projection=(p:Readonly<Point>)=>({x:p.x-p.y,y:(p.x+p.y)/2});
const box=(p:Readonly<Point>,halfWidth:number,top:number,bottom:number):Rect=>
  [p.x-halfWidth,p.y+top,p.x+halfWidth,p.y+bottom];
function overlap(a:Rect,b:Rect):number{
  return Math.max(0,Math.min(a[2],b[2])-Math.max(a[0],b[0]))
    *Math.max(0,Math.min(a[3],b[3])-Math.max(a[1],b[1]));
}

/** Conservative 2:1 projected envelopes for a 48x56 hero/NPC, 32x20
 * ground item and compact service badge anchored 48px above NPC feet.
 * Only an arrival placement heuristic: actual font metrics, label stacking,
 * player movement and optional full NPC names can differ. */
export function campArrivalOverlap(point:Readonly<Point>,residents:readonly CampArrivalResident[]):number{
  const p=projection(point);
  const hero=box(p,24,-50,6),drop=box(p,16,-10,10);
  let score=0;
  for(const resident of residents){
    const q=projection(resident.position);
    const body=box(q,24,-50,6);
    score+=overlap(hero,body)+overlap(drop,body);
    if(resident.role!=='civilian'){
      const marker=box(q,16,-78,-48);
      score+=overlap(hero,marker)+overlap(drop,marker);
    }
  }
  return score;
}

/** Do not move an already clear arrival. Try only a small local disc, in
 * deterministic score/distance order. Preserve existing line-of-sight
 * interactions and a collision-clear segment back to the original camp.
 * No new world data, randomness, per-frame search or NPC repositioning. */
export function chooseCampArrival(camp:Readonly<Point>,residents:readonly CampArrivalResident[],
  nav:Navigation,obstacles:readonly Obstacle[]):Point{
  const original=campArrivalOverlap(camp,residents);
  if(original===0)return {...camp};
  const reachable=residents.filter(n=>distance(camp,n.position)<=n.interactionRange&&nav.hasLineOfSight(camp,n.position,obstacles));
  const options:{point:Point;score:number;distance:number}[]=[];
  for(let dy=-MAX_CAMP_ARRIVAL_SHIFT;dy<=MAX_CAMP_ARRIVAL_SHIFT;dy+=4){
    for(let dx=-MAX_CAMP_ARRIVAL_SHIFT;dx<=MAX_CAMP_ARRIVAL_SHIFT;dx+=4){
      const offset=Math.hypot(dx,dy);
      if(offset===0||offset>MAX_CAMP_ARRIVAL_SHIFT)continue;
      const point={x:camp.x+dx,y:camp.y+dy};
      const score=campArrivalOverlap(point,residents);
      if(score>=original)continue;
      if(residents.some(n=>distance(point,n.position)<ACTOR_RADIUS+n.collisionRadius+4))continue;
      if(reachable.some(n=>distance(point,n.position)>n.interactionRange))continue;
      options.push({point,score,distance:offset});
    }
  }
  options.sort((a,b)=>a.score-b.score||a.distance-b.distance||a.point.x-b.point.x||a.point.y-b.point.y);
  for(const {point} of options){
    if(nav.canOccupy(point,ACTOR_RADIUS,obstacles)&&nav.movementSegmentClear(camp,point,obstacles,ACTOR_RADIUS)
      &&reachable.every(n=>nav.hasLineOfSight(point,n.position,obstacles)))return point;
  }
  return {...camp};
}
