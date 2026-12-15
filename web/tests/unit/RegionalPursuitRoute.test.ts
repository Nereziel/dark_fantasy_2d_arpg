// MIT — #415: real collision-aware route in a bounded group territory.
import {describe,expect,it} from 'vitest';
import {ACTOR_RADIUS,createZoneNavigation} from '../../src/game/world/navigation';
import {createRegionalLeashRouter} from '../../src/game/world/regionalPursuitRoute';
const bounds={width:1000,height:1000};
const anchor={x:500,y:500},from={x:400,y:500},goal={x:600,y:500};
const obstacles=[{id:'wall',x:480,y:420,width:40,height:160}];
const nav=createZoneNavigation(bounds,obstacles);
describe('regional bounded pursuit routes',()=>{
  it('detours around a wall and finds a swept return route',()=>{
    const router=createRegionalLeashRouter(bounds,obstacles,anchor,260);
    expect(nav.movementSegmentClear(from,goal,obstacles)).toBe(false);
    for(const [a,b] of [[from,goal],[goal,from]] as const){
      const route=router.route(a,b);
      expect(route.length).toBeGreaterThan(1);
      expect(route.at(-1)).toEqual(b);
      for(const [i,p] of route.entries()){
        expect(Math.hypot(p.x-anchor.x,p.y-anchor.y)).toBeLessThanOrEqual(260);
        expect(nav.movementSegmentClear(i?route[i-1]!:a,p,obstacles,ACTOR_RADIUS)).toBe(true);
      }
    }
  });
  it('rejects blocked destinations and those beyond the leash',()=>{
    const router=createRegionalLeashRouter(bounds,obstacles,anchor,260);
    expect(router.route(from,{x:500,y:500})).toEqual([]);
    expect(router.route(from,{x:800,y:500})).toEqual([]);
    expect(router.route({x:800,y:500},from)).toEqual([]);
  });
  it('cannot leave the circular territory to bypass a wall',()=>{
    const router=createRegionalLeashRouter(bounds,obstacles,anchor,101);
    expect(router.route(from,goal)).toEqual([]);
  });
  it('keeps clear straight paths and respects world borders',()=>{
    const router=createRegionalLeashRouter(bounds,[],{x:70,y:70},150);
    expect(router.route({x:30,y:30},{x:120,y:120})).toEqual([{x:120,y:120}]);
    expect(router.route({x:30,y:30},{x:5,y:30})).toEqual([]);
  });
});
