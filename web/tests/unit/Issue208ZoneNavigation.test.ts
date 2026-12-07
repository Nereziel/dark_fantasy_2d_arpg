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
  it('preserves exact audit geometry and the per-reservation road exception when indexing owned walls',()=>{
    const reservation:Obstacle={id:'road-reserved/poi',x:550,y:800,width:200,height:200};
    const walls=Object.freeze([
      Object.freeze({id:'broad-north',x:0,y:0,width:large.width,height:400}),
      Object.freeze({...reservation}),
      ...Array.from({length:64},(_,i)=>Object.freeze({
        id:'terrain-'+i,x:1300+(i%8)*250,y:700+Math.floor(i/8)*280,width:80,height:70
      })),
      Object.freeze({id:'thin-corner',x:1599,y:1999,width:2,height:2}),
      Object.freeze({id:'partial-edge',x:large.width-30,y:large.height-60,width:30,height:60})
    ]);
    const mutable=walls.map(w=>({...w}));
    const indexed=createZoneNavigation(large,walls),linear=createZoneNavigation(large,mutable);
    const cases=[
      {from:{x:450,y:900},to:{x:850,y:900}},
      {from:{x:400,y:418},to:{x:900,y:418}},
      {from:{x:1490,y:1890},to:{x:1690,y:2090}},
      {from:{x:5000,y:3500},to:{x:large.width-3,y:large.height-3}},
      {from:{x:1599,y:1981},to:{x:1600,y:1981}}
    ];
    for(const radius of [0,3,ACTOR_RADIUS,98]){
      for(const {from,to} of cases){
        expect(indexed.canOccupy(from,radius)).toBe(linear.canOccupy(from,radius));
        expect(indexed.canOccupy(to,radius)).toBe(linear.canOccupy(to,radius));
        expect(indexed.movementSegmentClear(from,to,walls,radius))
          .toBe(linear.movementSegmentClear(from,to,mutable,radius));
        expect(indexed.hasLineOfSight(from,to)).toBe(linear.hasLineOfSight(from,to));
      }
    }
    const from={x:450,y:900},to={x:850,y:900};
    expect(indexed.findPath(from,to)).toEqual(linear.findPath(from,to));
    expect(indexed.findMovementPath(from,to)).toEqual(linear.findMovementPath(from,to));
    // Exactly one owned road reservation may be omitted by a separate
    // pedestrian link audit. The original index must not hide that override
    // or accidentally authorize the same crossing on the main road.
    const linkWalls=walls.filter(w=>w.id!==reservation.id);
    expect(indexed.movementSegmentClear(from,to,walls,ACTOR_RADIUS)).toBe(false);
    expect(indexed.movementSegmentClear(from,to,linkWalls,ACTOR_RADIUS)).toBe(true);
    expect(indexed.movementSegmentClear(from,to,walls,ACTOR_RADIUS)).toBe(false);
  });
  it('limits immutable regional collision queries to nearby obstacles',()=>{
    let remoteReads=0;
    const remote=new Proxy(Object.freeze({id:'remote',x:6000,y:3000,width:20,height:30}),{
      get(target,key,receiver){
        if(key==='x')remoteReads++;
        return Reflect.get(target,key,receiver);
      }
    });
    const obstacles=Object.freeze([remote,...Array.from({length:64},(_,i)=>
      Object.freeze({id:'distant-'+i,x:4000+i*30,y:3100,width:10,height:20})),
      Object.freeze({id:'thin-corner',x:399,y:399,width:2,height:2}),
      Object.freeze({id:'edge',x:6397,y:500,width:6,height:6})]);
    const indexed=createZoneNavigation(large,obstacles),linear=createZoneNavigation(large,[...obstacles]);
    const start={x:295,y:295},end={x:505,y:505},outside={x:399,y:396};
    const sight=linear.hasLineOfSight(start,end);
    remoteReads=0;
    expect(indexed.canOccupy(outside,3)).toBe(true);
    expect(indexed.movementSegmentClear(start,end,obstacles,3)).toBe(false);
    expect(indexed.hasLineOfSight(start,end)).toBe(sight);
    expect(remoteReads).toBe(0);
    expect(indexed.findMovementPath(start,end,3)).toEqual(linear.findMovementPath(start,end,3));
    expect(createZoneNavigation({width:6400,height:4160},obstacles).canOccupy({x:6400,y:503},0)).toBe(false);
    const mutable:Obstacle[]=[];
    const dynamic=createZoneNavigation(large,mutable);
    expect(dynamic.canOccupy(end)).toBe(true);
    mutable.push({id:'new',x:end.x,y:end.y,width:10,height:10});
    expect(dynamic.canOccupy(end)).toBe(false);
    expect(indexed.canOccupy(end,3,mutable)).toBe(false);
  });
});
