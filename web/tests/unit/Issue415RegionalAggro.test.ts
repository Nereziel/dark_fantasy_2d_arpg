// MIT — #415: real installed WG8 regional combat boundary.
import {describe,expect,it} from 'vitest';
import {buildWg8Wilderness} from '../../src/game/world/wg8Wilderness';
import {RegionPopulationSession} from '../../src/game/world/regionPopulationSession';
import {ACTOR_RADIUS,createZoneNavigation} from '../../src/game/world/navigation';

const distance=(a:Readonly<{x:number;y:number}>,b:Readonly<{x:number;y:number}>)=>Math.hypot(a.x-b.x,a.y-b.y);

describe('WG8 regional aggro beyond the original 220-unit leash',()=>{
  it.each([2246822507,2226111526])('engages a clear ordinary target and safely returns on seed %i',seed=>{
    const world=buildWg8Wilderness(seed),manifest=world.regionManifest!;
    const result=RegionPopulationSession.fromManifest(manifest,'aggro-regression',1,{livePursuit:true});
    if(result.status!=='ready')throw new Error('Regional session rejected');
    const session=result.session,nav=createZoneNavigation(world.terrain,world.layout.obstacles);
    const obstacles=world.layout.obstacles;
    const candidates=manifest.population.ordinaryGroups.flatMap(group=>group.members.flatMap(member=>
      Array.from({length:16},(_,i)=>{
        const angle=i*Math.PI/8;
        return {member,group,target:{x:member.spawn.x+280*Math.cos(angle),y:member.spawn.y+280*Math.sin(angle)}};
      })));
    const sample=candidates.find(({member,group,target})=>
      distance(group.anchor,target)>250&&distance(group.anchor,target)<450&&
      nav.canOccupy(target,ACTOR_RADIUS,obstacles)&&
      nav.movementSegmentClear(member.spawn,target,obstacles,ACTOR_RADIUS));
    expect(sample).toBeDefined();
    if(!sample)throw new Error('No clear target beyond the former leash');
    const {member,group,target}=sample;
    const refresh=()=>session.refresh({player:target,visible:{minX:target.x-600,maxX:target.x+600,minY:target.y-450,maxY:target.y+450}});
    refresh();
    expect(session.canEngage(member.id,target)).toBe(true);
    expect(session.canEngage(member.id,{x:group.anchor.x+1000,y:group.anchor.y})).toBe(false);
    expect(session.tryStep(member.id,target,60)).toBe('moved');
    const unit=session.allUnits().find(u=>u.actor.id===member.id)!;
    expect(distance(unit.actor,member.spawn)).toBeCloseTo(60);
    const snapshot=session.snapshot();
    expect(session.restore(snapshot)).toBe(true);
    refresh();
    expect(session.returnHome(member.id,1000)).toBe('moved');
    expect(distance(unit.actor,member.spawn)).toBeLessThan(0.001);
  },60000);
});
