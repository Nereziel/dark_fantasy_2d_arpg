// MIT — #208 WG6j: canonical attack resolution and swept projectile witnesses.
import {describe,expect,it} from 'vitest';
import {ENEMY_DEFINITIONS,type EnemyUnit,type EnemyType} from '../../src/game/enemies/enemies';
import {monsterActions} from '../../src/game/enemies/monsterRuntime';
import type {RegionCombatExecution,RegionMemberCombatResult} from '../../src/game/world/regionPopulationCombat';
import {createZoneNavigation,type Obstacle} from '../../src/game/world/navigation';
import {resolveRegionMemberAttack,advanceRegionBolt} from '../../src/game/world/regionMemberImpacts';
type Ready=Extract<RegionMemberCombatResult,{status:'attack-ready'}>;
const center={x:3800,y:2200};
const hero=(x:number,y=2200)=>({id:'hero',x,y,health:100,maxHealth:100,alive:true});
function fixture(type:EnemyType,obstacles:Obstacle[]=[]){
  const actor={id:'member',type,level:3,x:3720,y:2200,health:100,maxHealth:100,alive:true};
  const u:EnemyUnit={actor,cooldown:0,intent:null,effects:[]};
  const nav=createZoneNavigation({width:6600,height:4200},obstacles);
  const policy={groupId:'g',anchor:center,origin:{x:actor.x,y:actor.y},
    footprint:{x:3582,y:1982,width:436,height:436},territoryRadius:200};
  const gate:RegionCombatExecution={
    activeUnits:()=>[u],
    policyFor:id=>id===actor.id?policy:undefined,
    canEngage:(id,p)=>id===actor.id&&Math.hypot(p.x-center.x,p.y-center.y)<=200&&
      nav.movementSegmentClear(actor,p,obstacles,18),
    tryStep:()=> 'unchanged'
  };
  const proposal=(aim:{x:number;y:number}):Ready=>({status:'attack-ready',actorId:actor.id,targetId:'hero',
    pattern:ENEMY_DEFINITIONS[type].attack,radius:ENEMY_DEFINITIONS[type].dangerRadius,aim});
  const clear=(a:{x:number;y:number},b:{x:number;y:number},radius:number)=>nav.movementSegmentClear(a,b,obstacles,radius);
  return {actor,u,gate,proposal,clear};
}
describe('#208 WG6j regional member impacts',()=>{
  it('uses the locked direct impact, canonical damage and exact live target gate',()=>{
    const f=fixture('skeleton'),p=f.proposal(f.actor),before=structuredClone(f.u);
    const hit=resolveRegionMemberAttack(f.gate,p,hero(3780),3);
    expect(hit).toMatchObject({status:'impact',hit:{sourceId:'member',targetId:'hero',
      type:'physical',base:ENEMY_DEFINITIONS.skeleton.baseDamage+6}});
    expect(resolveRegionMemberAttack(f.gate,p,hero(3840),3)).toMatchObject({status:'miss'});
    expect(resolveRegionMemberAttack(f.gate,{...p,radius:200},hero(3780),3).status).toBe('rejected');
    expect(resolveRegionMemberAttack(f.gate,{...p,abilityId:'unknown'},hero(3780),3).status).toBe('rejected');
    expect(resolveRegionMemberAttack(f.gate,p,{...hero(3780),id:'other'},3).status).toBe('rejected');
    expect(resolveRegionMemberAttack(f.gate,p,null,3).status).toBe('rejected');
    expect(f.u).toEqual(before);
  });
  it('keeps canonical family action status and legacy leap poison metadata without applying damage',()=>{
    const f=fixture('wolf'),p=f.proposal(f.actor);
    expect(resolveRegionMemberAttack(f.gate,p,hero(3740),3)).toMatchObject({status:'impact',
      hit:{type:'poison',statusId:'poisoned',statusDuration:3,statusMagnitude:3}});
    const a=fixture('spider'),skill=monsterActions('spider').find(x=>x.kind==='damage'&&x.statusId);
    expect(skill).toBeDefined();
    if(!skill)throw Error('Missing canonical spider status attack');
    const aim=skill.attack==='sweep'||skill.attack==='leap'?a.actor:hero(3780);
    const ready:Ready={status:'attack-ready',actorId:'member',targetId:'hero',pattern:skill.attack,
      radius:skill.areaRadius??(skill.attack==='sweep'?Math.max(65,skill.range):ENEMY_DEFINITIONS.spider.dangerRadius),
      aim,abilityId:skill.id};
    const result=resolveRegionMemberAttack(a.gate,ready,hero(3740),3);
    if(result.status==='bolt')expect(result.bolt.hit).toMatchObject({base:skill.damage,statusId:skill.statusId});
    else expect(result).toMatchObject({status:'impact',hit:{base:skill.damage,statusId:skill.statusId}});
  });
  it('advances a bolt only along its locked segment and permits dodge, sanctuary and exact collision rejection',()=>{
    const f=fixture('wraith'),p=f.proposal(hero(3920));
    const launch=resolveRegionMemberAttack(f.gate,p,hero(3920),3);
    if(launch.status!=='bolt')throw Error('Reference bolt not launched');
    const shot=launch.bolt;
    const first=advanceRegionBolt(shot,hero(3920),.25,f.clear);
    if(first.status!=='flight')throw Error('Bolt landed too soon');
    expect(first.bolt.x).toBeCloseTo(3860);
    expect(shot.x).toBe(3720);
    expect(advanceRegionBolt(first.bolt,hero(3920),.25,f.clear)).toMatchObject({status:'ended',reason:'hit',
      hit:{type:'shadow',sourceId:'member',targetId:'hero',base:ENEMY_DEFINITIONS.wraith.baseDamage+6}});
    expect(advanceRegionBolt(first.bolt,hero(3920,2260),.25,f.clear)).toMatchObject({status:'ended',reason:'miss',hit:null});
    expect(advanceRegionBolt(first.bolt,hero(4005),.25,f.clear)).toMatchObject({status:'ended',reason:'miss',hit:null});
    expect(advanceRegionBolt(first.bolt,null,.25,f.clear)).toMatchObject({status:'ended',reason:'target-unavailable',hit:null});
    const wall=fixture('wraith',[{id:'thin',x:3790,y:2180,width:1,height:40}]);
    expect(advanceRegionBolt(shot,hero(3920),.25,wall.clear)).toMatchObject({status:'ended',reason:'blocked',hit:null});
    expect(advanceRegionBolt({...shot,remaining:.01},hero(3920),.25,f.clear)).toMatchObject({status:'ended',reason:'expired',hit:null});
    expect(()=>advanceRegionBolt(shot,hero(3920),.251,f.clear)).toThrow(RangeError);
  });
});
