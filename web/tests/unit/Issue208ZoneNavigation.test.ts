// MIT — #208 WG1a: independent bounded navigation spaces.
import { describe, expect, it } from 'vitest';
import { ACTOR_RADIUS, WORLD_WIDTH, WORLD_HEIGHT, createZoneNavigation,
  canOccupy, findMovementPath, type Obstacle } from '../../src/game/world/navigation';
const large={width:6600,height:4200};
const wall:Obstacle={id:'ridge',x:3200,y:0,width:180,height:3200};
const origin={x:2600,y:2000}, goal={x:5400,y:2000};
describe('#208 independent region/dungeon navigation',()=>{
  it('keeps old exported navigation as the legacy fixture',()=>{
    const legacy=createZoneNavigation({width:WORLD_WIDTH,height:WORLD_HEIGHT});
    expect(legacy.canOccupy({x:2100,y:1300},ACTOR_RADIUS,[])).toBe(true);
    expect(canOccupy(goal,ACTOR_RADIUS,[])).toBe(false);
    expect(legacy.findMovementPath({x:100,y:100},{x:500,y:500},ACTOR_RADIUS,[]))
      .toEqual(findMovementPath({x:100,y:100},{x:500,y:500},ACTOR_RADIUS,[]));
  });
  it('routes across the enlarged region around a genuine impassable ridge',()=>{
    const nav=createZoneNavigation(large);
    expect(nav.canOccupy(goal,ACTOR_RADIUS,[])).toBe(true);
    expect(nav.hasLineOfSight(origin,goal,[wall])).toBe(false);
    const route=nav.findMovementPath(origin,goal,ACTOR_RADIUS,[wall]);
    expect(route.length).toBeGreaterThan(1);
    expect(route.at(-1)).toEqual(goal);
    expect(route.every((p,i)=>nav.movementSegmentClear(i?route[i-1]!:origin,p,[wall]))).toBe(true);
    expect(route.some(p=>p.y>wall.height)).toBe(true);
    expect(nav.findMovementPath(origin,goal,ACTOR_RADIUS,[wall])).toEqual(route);
    expect(nav.findMovementPath(origin,goal,ACTOR_RADIUS,[{...wall,height:large.height}])).toEqual([]);
  });
  it('uses region bounds for collision, movement, pickup and attack approaches',()=>{
    const nav=createZoneNavigation(large);
    const actor={x:6500,y:4100};
    nav.moveActor(actor,{x:6800,y:4100},500,ACTOR_RADIUS,[]);
    expect(actor.x).toBeGreaterThan(6500);
    expect(actor.x).toBeLessThanOrEqual(large.width-ACTOR_RADIUS);
    const from={x:5100,y:3800},target={x:5500,y:3800};
    for(const path of [nav.findPickupPath(from,target,60,[]),nav.findAttackApproachPath(from,target,60,[])]){
      expect(path.length).toBeGreaterThan(0);
      expect(Math.hypot(path.at(-1)!.x-target.x,path.at(-1)!.y-target.y)).toBeLessThanOrEqual(60);
      expect(path.every((p,i)=>nav.movementSegmentClear(i?path[i-1]!:from,p,[]))).toBe(true);
    }
    expect(nav.canApproachAttackDirectly(from,target,60,[])).toBe(true);
  });
  it('independently resolves reachable clicks at different area edges',()=>{
    const small=createZoneNavigation({width:800,height:560});
    const big=createZoneNavigation(large);
    const p={x:400,y:280};
    const requested={x:6300,y:4000};
    expect(big.resolveReachableDestination(p,requested,ACTOR_RADIUS,[])).toEqual(requested);
    const nearest=small.resolveReachableDestination(p,requested,ACTOR_RADIUS,[]);
    expect(nearest).not.toBeNull();
    expect(small.canOccupy(nearest!,ACTOR_RADIUS,[])).toBe(true);
    expect(small.findMovementPath(p,nearest!,ACTOR_RADIUS,[]).length).toBeGreaterThan(0);
    expect(small.canOccupy(requested,ACTOR_RADIUS,[])).toBe(false);
    expect(big.canOccupy(requested,ACTOR_RADIUS,[])).toBe(true);
  });
  it('handles a partial edge cell without placing a grid center outside the map',()=>{
    const nav=createZoneNavigation({width:830,height:570});
    const p=nav.resolveReachableDestination({x:400,y:200},{x:2000,y:2000},3,[]);
    expect(p).not.toBeNull();
    expect(nav.canOccupy(p!,3,[])).toBe(true);
  });
  it('rejects unbounded and malformed grid sizes before allocation and snapshots input dimensions',()=>{
    for(const dims of [{width:0,height:100},{width:Infinity,height:100},{width:800.5,height:560},
      {width:100000,height:100000},{width:NaN,height:100}]){
      expect(()=>createZoneNavigation(dims)).toThrow(RangeError);
    }
    const dims={width:800,height:560};
    const nav=createZoneNavigation(dims);
    dims.width=6600;
    expect(nav.canOccupy(goal,ACTOR_RADIUS,[])).toBe(false);
    expect(nav.bounds).toEqual({width:800,height:560});
    expect(Object.isFrozen(nav.bounds)).toBe(true);
  });
});
