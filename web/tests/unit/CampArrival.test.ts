// MIT — small, deterministic, collision-safe fresh WG8 arrival (#399).
import {describe,expect,it} from 'vitest';
import {campArrivalOverlap,chooseCampArrival,MAX_CAMP_ARRIVAL_SHIFT,type CampArrivalResident} from '../../src/game/world/campArrival';
import {ACTOR_RADIUS,createZoneNavigation} from '../../src/game/world/navigation';
const camp={x:1000,y:1000};
const resident=(id:string,role:CampArrivalResident['role'],dx:number,dy:number,interactionRange=106,collisionRadius=14):CampArrivalResident=>
  Object.freeze({id,role,position:Object.freeze({x:camp.x+dx,y:camp.y+dy}),interactionRange,collisionRadius});
const residents=Object.freeze([
  resident('warden','quest',60,-60),
  resident('merchant','weaponMerchant',-80,-60),
  resident('smith','blacksmith',80,60),
  resident('healer','healer',60,100,72,12)
]);
const nav=createZoneNavigation({width:2000,height:2000});
const distance=(a:{x:number;y:number},b:{x:number;y:number})=>Math.hypot(a.x-b.x,a.y-b.y);
describe('#399 camp arrival clearance',()=>{
  it('improves projected hero/ground-item clearance without losing initially accessible services',()=>{
    const before=JSON.stringify(residents);
    const score=campArrivalOverlap(camp,residents);
    expect(score).toBeGreaterThan(0);
    const p=chooseCampArrival(camp,residents,nav,[]);
    expect(distance(p,camp)).toBeGreaterThan(0);
    expect(distance(p,camp)).toBeLessThanOrEqual(MAX_CAMP_ARRIVAL_SHIFT);
    expect(campArrivalOverlap(p,residents)).toBeLessThan(score);
    expect(nav.canOccupy(p,ACTOR_RADIUS)).toBe(true);
    expect(nav.movementSegmentClear(camp,p,[],ACTOR_RADIUS)).toBe(true);
    for(const n of residents){
      expect(distance(p,n.position)).toBeGreaterThanOrEqual(ACTOR_RADIUS+n.collisionRadius+4);
      if(distance(camp,n.position)<=n.interactionRange){
        expect(distance(p,n.position)).toBeLessThanOrEqual(n.interactionRange);
        expect(nav.hasLineOfSight(p,n.position)).toBe(true);
      }
    }
    expect(chooseCampArrival(camp,[...residents].reverse(),nav,[])).toEqual(p);
    expect(JSON.stringify(residents)).toBe(before);
  });
  it('keeps already clear arrivals and falls back when no better candidate is reachable',()=>{
    const clear=[resident('far','civilian',-140,-140)];
    expect(campArrivalOverlap(camp,clear)).toBe(0);
    expect(chooseCampArrival(camp,clear,nav,[])).toEqual(camp);
    expect(chooseCampArrival(camp,residents,{...nav,movementSegmentClear:()=>false},[])).toEqual(camp);
  });
  it('does not sacrifice an initially accessible service or bypass a blocking wall',()=>{
    const wall={id:'near-lane',x:camp.x-43,y:camp.y-28,width:18,height:56};
    const blocked=createZoneNavigation({width:2000,height:2000},[wall]);
    expect(blocked.canOccupy(camp,ACTOR_RADIUS)).toBe(true);
    const p=chooseCampArrival(camp,residents,blocked,[wall]);
    expect(blocked.canOccupy(p,ACTOR_RADIUS)).toBe(true);
    expect(blocked.movementSegmentClear(camp,p,[wall],ACTOR_RADIUS)).toBe(true);
    for(const n of residents)if(distance(camp,n.position)<=n.interactionRange&&blocked.hasLineOfSight(camp,n.position,[wall])){
      expect(distance(p,n.position)).toBeLessThanOrEqual(n.interactionRange);
      expect(blocked.hasLineOfSight(p,n.position,[wall])).toBe(true);
    }
    expect(campArrivalOverlap(p,residents)).toBeLessThanOrEqual(campArrivalOverlap(camp,residents));
  });
});
