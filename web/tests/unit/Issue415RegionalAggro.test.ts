// MIT — #415: real installed WG8 regional combat boundary.
import {describe,expect,it} from 'vitest';
import {buildWg8Wilderness} from '../../src/game/world/wg8Wilderness';
import {GameBridge} from '../../src/game/bridge/GameBridge';
import {CAMP_RADIUS} from '../../src/game/world/generator';
import {villageSanctuaries,inVillageSanctuary} from '../../src/game/world/villageSanctuary';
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

describe('WG8 actual simulation detection',()=>{
  it.each([{type:'skeleton',range:360},{type:'wolf',range:300}] as const)('starts $type chase at $range world units',({type,range})=>{
    const seed=2246822507,world=buildWg8Wilderness(seed),manifest=world.regionManifest!;
    const nav=createZoneNavigation(world.terrain,world.layout.obstacles),obstacles=world.layout.obstacles;
    const safe=villageSanctuaries(world);
    const candidates=manifest.population.ordinaryGroups.flatMap(group=>group.members.filter(m=>m.type===type).flatMap(member=>
      Array.from({length:24},(_,i)=>{
        const angle=i*Math.PI/12;
        return {member,group,target:{x:member.spawn.x+range*Math.cos(angle),y:member.spawn.y+range*Math.sin(angle)}};
      })));
    const sample=candidates.find(({member,group,target})=>
      distance(group.anchor,target)>250&&distance(group.anchor,target)<600&&
      distance(world.layout.camp,target)>CAMP_RADIUS&&
      !inVillageSanctuary('wilderness',target,safe)&&
      nav.canOccupy(target,ACTOR_RADIUS,obstacles)&&
      nav.movementSegmentClear(member.spawn,target,obstacles,ACTOR_RADIUS));
    expect(sample).toBeDefined();
    if(!sample)throw new Error('No safe clear target for '+type);
    const game=new GameBridge({region:'wg8',nextSeed:()=>seed,nextSessionId:()=> 'aggro-simulation'});
    expect(game.createLiveCharacter('WARRIOR','char-'+'a'.repeat(32))).toBe(true);
    const initial=game.snapshot(),before=initial.enemies.find(u=>u.actor.id===sample.member.id)!.actor;
    expect(game.restore({...initial,player:{...initial.player,...sample.target}})).toBe(true);
    for(let i=0;i<30;i++)game.tick(1000/60);
    const after=game.snapshot().enemies.find(u=>u.actor.id===sample.member.id)!.actor;
    expect(distance(after,sample.target)).toBeLessThan(distance(before,sample.target)-5);
    expect(game.restore(game.snapshot())).toBe(true);
  },60000);
});

describe('WG8 live regional detour and return',()=>{
  it('retains a previously detected target around an obstacle and restores a safe return route',()=>{
    const world=buildWg8Wilderness(2246822507),manifest=world.regionManifest!;
    const result=RegionPopulationSession.fromManifest(manifest,'aggro-detour',1,{livePursuit:true});
    if(result.status!=='ready')throw new Error('Regional session rejected');
    const session=result.session,obstacles=world.layout.obstacles,nav=createZoneNavigation(world.terrain,obstacles);
    const refresh=(player:{x:number;y:number})=>session.refresh({player,visible:{
      minX:player.x-600,maxX:player.x+600,minY:player.y-450,maxY:player.y+450}});
    const candidates=manifest.population.ordinaryGroups.flatMap(group=>group.members.flatMap(member=>
      Array.from({length:16},(_,i)=>{
        const angle=i*Math.PI/8;
        return {member,group,target:{x:member.spawn.x+280*Math.cos(angle),y:member.spawn.y+280*Math.sin(angle)}};
      })));
    const sample=candidates.find(({member,target})=>{
      if(!nav.canOccupy(target,ACTOR_RADIUS,obstacles)||
        nav.movementSegmentClear(member.spawn,target,obstacles,ACTOR_RADIUS))return false;
      refresh(target);
      return session.routeTo(member.id,target).length>1;
    });
    expect(sample).toBeDefined();
    if(!sample)throw new Error('No reachable obstacle detour fixture');
    const {member,group,target}=sample,actor=session.allUnits().find(u=>u.actor.id===member.id)!.actor;
    refresh(target);
    expect(session.canEngage(member.id,target)).toBe(false);
    // Explicitly establish the preceding directly detected state without
    // changing the generated roster or its actual geometry.
    session.aggroTracker.update([{id:member.id,groupId:group.id,distance:0,alive:true,range:400}],
      id=>session.canEngage(id,member.spawn,false));
    expect(session.canEngage(member.id,target)).toBe(true);
    expect(session.canEngage(member.id,target,false)).toBe(false);
    for(let i=0;i<64&&distance(actor,target)>0.001;i++){
      const route=session.routeTo(member.id,target);
      expect(route.length).toBeGreaterThan(0);
      expect(session.tryStep(member.id,route[0]!,80)).toBe('moved');
    }
    expect(distance(actor,target)).toBeLessThan(0.001);
    expect(session.restore(session.snapshot())).toBe(true);
    expect(session.aggroTracker.has(member.id)).toBe(false);
    refresh(target);
    for(let i=0;i<64&&distance(actor,member.spawn)>0.001;i++)
      expect(session.returnHome(member.id,80)).toBe('moved');
    expect(distance(actor,member.spawn)).toBeLessThan(0.001);
  },60000);
});
