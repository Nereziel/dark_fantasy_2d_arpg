// MIT — #208 WG6f: actual-territory tactics and canonical defeat transitions.
import {describe,expect,it,beforeAll} from 'vitest';
import {buildActIRegionSiteCandidate,ACT_I_SECONDARY_TRAIL_SITE_IDS} from '../../src/game/world/actIRegionSites';
import {planRegionTradeRoads} from '../../src/game/world/regionTradeRoads';
import {planRegionContextPois} from '../../src/game/world/regionContextPois';
import {planRegionFieldObjects} from '../../src/game/world/regionFieldObjects';
import {planRegionWorldEvents} from '../../src/game/world/regionWorldEvents';
import {createRegionPopulationSession} from '../../src/game/world/regionPopulationSession';
import {stepRegionPopulationMember} from '../../src/game/world/regionPopulationCombat';
import {FIRST_QUEST_ID} from '../../src/game/quests/firstQuest';
import {HUNT_MEMBER_IDS} from '../../src/game/world/questPopulation';
import {ACTOR_RADIUS,createZoneNavigation} from '../../src/game/world/navigation';
import type {QuestLedger} from '../../src/game/quests/questDialogue';

function fixture(){
  const c=buildActIRegionSiteCandidate(2246822507,{cellSize:20,bedCellSize:20,settlementMode:'native-pads'});
  if(c.status!=='accepted')throw Error('Required reference region rejected');
  const roads=planRegionTradeRoads(c.biomes,c.sitePlan.sites,{routeQuality:'compact',secondarySiteIds:ACT_I_SECONDARY_TRAIL_SITE_IDS}),
    context=planRegionContextPois(c.biomes,c.sitePlan,roads),field=planRegionFieldObjects(c,roads,context),
    events=planRegionWorldEvents(c,roads,context,field);
  if(roads.status!=='planned'||context.status!=='planned'||field.status!=='planned'||events.status!=='planned')
    throw Error('Reference prerequisites rejected');
  return {c,roads,context,field,events};
}
const hero=(p:Readonly<{x:number;y:number}>)=>({...p,id:'hero',health:100,maxHealth:100,alive:true});
const near=(p:Readonly<{x:number;y:number}>)=>({player:p,visible:{minX:p.x-30,minY:p.y-30,maxX:p.x+30,maxY:p.y+30}});
let world:ReturnType<typeof fixture>;
beforeAll(()=>{world=fixture();},30000);
function session(id='combatA'){
  const {c,roads,context,field,events}=world;
  const p=createRegionPopulationSession(c,roads,context,field,events,3,id);
  if(p.status!=='ready')throw Error('Session rejected: '+p.reason);
  return p.session;
}
describe('#208 WG6f bounded population combat',()=>{
  it('uses the existing skeleton windup, resolves it once and cancels an attack when the hero leaves the certified territory',()=>{
    const s=session(),g=s.plan.starter,m=g.members.find(m=>m.type==='skeleton')!,
      u=s.allUnits().find(u=>u.actor.id===m.id)!,target=hero(g.anchor),initial=s.snapshot();
    expect(stepRegionPopulationMember(s,m.id,target,.25).status).toBe('inactive');
    expect(s.snapshot()).toEqual(initial);
    s.refresh(near(g.anchor));u.cooldown=0;
    const start=stepRegionPopulationMember(s,m.id,target,.25);
    expect(start).toMatchObject({status:'windup',intent:{pattern:'sweep',abilityId:'skeletonBoneSlash'}});
    expect(u.intent?.remaining).toBe(.78);
    const impacts=[];
    for(let i=0;i<5;i++){
      const next=stepRegionPopulationMember(s,m.id,target,.25);
      if(next.status==='attack-ready')impacts.push(next);
    }
    expect(impacts).toHaveLength(1);expect(impacts[0]).toMatchObject({actorId:m.id,pattern:'sweep',targetId:'hero',abilityId:'skeletonBoneSlash'});
    expect(u.intent).toBeNull();expect(target.health).toBe(100);
    u.cooldown=0;u.abilityCooldowns={};
    expect(stepRegionPopulationMember(s,m.id,target,.25).status).toBe('windup');
    expect(stepRegionPopulationMember(s,m.id,hero({x:g.anchor.x+g.territoryRadius+50,y:g.anchor.y}),.25).status).toBe('cancelled');
    expect(u.intent).toBeNull();
    const before=s.snapshot();
    expect(()=>stepRegionPopulationMember(s,m.id,target,NaN)).toThrow(RangeError);
    expect(s.snapshot()).toEqual(before);
  },30000);
  it('validates a charge landing, returns to the fixed origin without healing, and never lands on a living ally',()=>{
    const s=session(),g=s.plan.starter,m=g.members.find(m=>m.type==='wolf')!,
      u=s.allUnits().find(u=>u.actor.id===m.id)!,ally=s.allUnits().find(u=>u.actor.id===g.members[0]!.id)!,
      walls=[...world.c.terrain.surface.barriers,...world.c.sitePlan.sites.flatMap(a=>a.settlementPads?.buildings.map(b=>b.obstacle)??[])],
      nav=createZoneNavigation(world.c.bounds,walls),from={x:u.actor.x,y:u.actor.y};
    s.refresh(near(g.anchor));u.cooldown=0;
    const target=hero(g.anchor);
    expect(stepRegionPopulationMember(s,m.id,target,.25)).toMatchObject({status:'windup',intent:{pattern:'leap',abilityId:'wolfPounce'}});
    let impact=false;
    for(let i=0;i<5;i++){
      const next=stepRegionPopulationMember(s,m.id,target,.25);
      if(next.status==='attack-ready'){impact=true;break;}
    }
    expect(impact).toBe(true);expect(u.actor).toMatchObject(g.anchor);
    expect(nav.movementSegmentClear(from,u.actor,walls,ACTOR_RADIUS)).toBe(true);
    u.actor.health-=9;const hp=u.actor.health;
    for(let i=0;i<20;i++)stepRegionPopulationMember(s,m.id,null,.25);
    expect(u.actor.x).toBeCloseTo(m.spawn.x,8);expect(u.actor.y).toBeCloseTo(m.spawn.y,8);expect(u.actor.health).toBe(hp);
    u.cooldown=0;u.abilityCooldowns={};
    const occupied=hero(ally.actor);
    expect(stepRegionPopulationMember(s,m.id,occupied,.25).status).toBe('windup');
    const before={x:u.actor.x,y:u.actor.y};let rejected=false;
    for(let i=0;i<5;i++){
      const next=stepRegionPopulationMember(s,m.id,occupied,.25);
      if(next.status==='cancelled'){rejected=true;break;}
    }
    expect(rejected).toBe(true);expect(u.actor).toMatchObject(before);
  },30000);
  it('commits each canonical death once and reconciles only authoritative unprocessed quest occurrences',()=>{
    const s=session(),g=s.plan.starter,h=s.plan.hunt,id=g.members[0]!.id,u=s.allUnits().find(u=>u.actor.id===id)!;
    const initial=s.snapshot();
    expect(s.applyResolvedDamage(id,10)).toMatchObject({status:'ignored',reason:'inactive'});
    s.refresh(near(g.anchor));
    expect(s.applyResolvedDamage(id,7)).toMatchObject({status:'damaged',applied:7});
    const result=s.applyResolvedDamage(id,100000);
    expect(result).toMatchObject({status:'defeated',actorId:id,occurrenceId:'population-combatA-'+id});
    expect(s.applyResolvedDamage(id,1)).toMatchObject({status:'ignored',reason:'dead'});
    expect(s.applyResolvedDamage(id,NaN)).toMatchObject({status:'ignored',reason:'invalid-damage'});
    expect(u.actor.alive).toBe(false);expect(u.actor.health).toBe(0);
    expect(s.restore(initial)).toBe(false); // same-instance rollback cannot revive a defeated actor
    s.refresh(near(h.anchor));
    for(const m of h.members)expect(s.applyResolvedDamage(m.id,100000).status).toBe('defeated');
    const ledger:QuestLedger={quests:[FIRST_QUEST_ID,'blighted_pack'].map(questId=>({
      questId,status:'active',counters:{},processedEventIds:[],rewardClaimed:false
    }))};
    const credits=s.questCredits(ledger);
    expect(credits.starter).toContain('first-combatA-'+id);
    expect(credits.hunt).toEqual(HUNT_MEMBER_IDS.map(m=>'hunt-combatA-'+m));
    const processed:QuestLedger={quests:ledger.quests.map(q=>({...q,processedEventIds:q.questId===FIRST_QUEST_ID?credits.starter:credits.hunt}))};
    expect(s.questCredits(processed)).toEqual({starter:[],hunt:[]});
    const snapshot=s.snapshot(),resumed=session();
    expect(resumed.restore(snapshot)).toBe(true);
    resumed.refresh(near(g.anchor));
    expect(resumed.applyResolvedDamage(id,10)).toMatchObject({status:'ignored',reason:'dead'});
    expect(resumed.questCredits(processed)).toEqual({starter:[],hunt:[]});
    expect(resumed.snapshot()).toEqual(snapshot);
  },30000);
});
