// MIT — route queries are local to the immutable group's leash, not the entire region.
import type {Point} from '../core/types';
import {ACTOR_RADIUS,createZoneNavigation,type Obstacle,type ZoneBounds} from './navigation';

export function createRegionalLeashRouter(bounds:ZoneBounds,obstacles:readonly Obstacle[],
  anchor:Readonly<Point>,radius:number){
  const left=Math.max(0,Math.floor(anchor.x-radius-ACTOR_RADIUS));
  const top=Math.max(0,Math.floor(anchor.y-radius-ACTOR_RADIUS));
  const right=Math.min(bounds.width,Math.ceil(anchor.x+radius+ACTOR_RADIUS));
  const bottom=Math.min(bounds.height,Math.ceil(anchor.y+radius+ACTOR_RADIUS));
  const offset=(p:Readonly<Point>):Point=>({x:p.x-left,y:p.y-top});
  const local=Object.freeze(obstacles.filter(o=>o.x+o.width>=left&&o.x<=right&&o.y+o.height>=top&&o.y<=bottom)
    .map(o=>Object.freeze({...o,x:o.x-left,y:o.y-top})));
  const nav=createZoneNavigation({width:right-left,height:bottom-top},local);
  const inside=(p:Readonly<Point>)=>Number.isFinite(p.x)&&Number.isFinite(p.y)&&
    Math.hypot(p.x-anchor.x,p.y-anchor.y)<=radius+1e-8;
  return Object.freeze({
    route(from:Readonly<Point>,goal:Readonly<Point>):Point[]{
      if(!inside(from)||!inside(goal))return [];
      const start=offset(from),end=offset(goal);
      const points=nav.findMovementPath(start,end,ACTOR_RADIUS,local);
      if(!points.length)return [];
      const result=points.map(p=>({x:p.x+left,y:p.y+top}));
      // A circle is convex: every swept segment between in-leash endpoints
      // remains inside it. Reject a route outside the leash, never clip/warp.
      if(result.some(p=>!inside(p)))return [];
      return result;
    }
  });
}
