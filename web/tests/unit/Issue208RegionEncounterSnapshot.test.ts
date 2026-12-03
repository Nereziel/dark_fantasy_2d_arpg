// MIT — #208 WG6h: one candidate world-instance combat snapshot.
import {describe,expect,it,beforeAll} from 'vitest';
import {buildActIRegionSiteCandidate,ACT_I_SECONDARY_TRAIL_SITE_IDS} from '../../src/game/world/actIRegionSites';
import {planRegionTradeRoads} from '../../src/game/world/regionTradeRoads';
import {planRegionContextPois} from '../../src/game/world/regionContextPois';
import {planRegionFieldObjects} from '../../src/game/world/regionFieldObjects';
import {planRegionWorldEvents} from '../../src/game/world/regionWorldEvents';
import {createRegionEncounterSession,type RegionEncounterSnapshot} from '../../src/game/world/regionEncounterSession';
import {worldEventReward} from '../../src/game/world/worldEvents';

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
let w:ReturnType<typeof fixture>;
beforeAll(()=>{w=fixture();},30000);
function session(id='snapshotA',level=3){
  const {c,roads,context,field,events}=w,p=createRegionEncounterSession(c,roads,context,field,events,level,id);
  if(p.status!=='ready')throw Error('Special encounter session rejected: '+p.reason);
  return p;
}
const json=(s:RegionEncounterSnapshot):RegionEncounterSnapshot=>JSON.parse(JSON.stringify(s)) as RegionEncounterSnapshot;
describe('#208 WG6h atomic regional encounter snapshot',()=>{
  it('round-trips an in-progress named windup in actual world coordinates without executing it during restore',()=>{
    const {population,encounters:s}=session(),m=population.plan.morrow;
    s.refresh(hero(m.approach),true);
    expect(s.damageBoss(m.id,100).status).toBe('damaged');
    for(let i=0;i<24&&s.bossView(m.id)!.state.stage!=='windup';i++)s.stepBoss(m.id,.25);
    const view=s.bossView(m.id)!;
    expect(view.state.stage).toBe('windup');
    expect(view.state.lockedPoint).toEqual(m.approach);
    const saved=json(s.snapshot()),resumed=session(),refs=resumed.population.allUnits();
    expect(saved.version).toBe(1);
    expect(saved.bosses.find(b=>b.actor.id===m.id)!.state.lockedPoint).not.toEqual(m.approach);
    expect(resumed.encounters.restore(saved)).toBe(true);
    expect(resumed.encounters.snapshot()).toEqual(saved);
    expect(resumed.encounters.bossView(m.id)).toEqual(view);
    expect(resumed.population.activeUnits()).toEqual([]);
    expect(resumed.population.allUnits().every((u,i)=>u===refs[i])).toBe(true);
    expect(resumed.encounters.stepBoss(m.id,.25).status).toBe('inactive');
    resumed.encounters.refresh(hero(m.approach),true);
    let impacts=0;
    for(let i=0;i<5;i++){
      const step=resumed.encounters.stepBoss(m.id,.25);
      if(step.status==='stepped')impacts+=step.actions.filter(a=>a.kind==='impact').length;
    }
    expect(impacts).toBe(1);
    expect(resumed.encounters.damageBoss(m.id,100000).status).toBe('defeated');
    expect(resumed.encounters.restore(saved)).toBe(false);
    expect(resumed.encounters.bossView(m.id)!.actor.alive).toBe(false);
  },30000);
  it('keeps canonical partial event deaths, ordinary casualties and consumed named occurrences through JSON restore',()=>{
    const {population,encounters:s}=session(),m=population.plan.morrow,g=population.plan.starter,
      [first,second]=w.events.events,e=first!.event,id=e.enemySpawns[0]!.id,last=e.enemySpawns[1]!.id;
    population.refresh(near(g.anchor));
    expect(population.applyResolvedDamage(g.members[0]!.id,100000).status).toBe('defeated');
    s.refresh(hero(m.approach),true);
    expect(s.damageBoss(m.id,100000).status).toBe('defeated');
    expect(s.refresh(hero(e.position),false).activeEventId).toBe(e.id);
    expect(s.damageEventMember(id,100000)).toMatchObject({status:'defeated',completed:false});
    expect(s.damageEventMember(last,7).status).toBe('damaged');
    for(let i=0;i<3;i++)s.stepEventMember(last,.25);
    const saved=json(s.snapshot()),event=s.eventView(e.id),resumed=session();
    expect(resumed.encounters.restore(saved)).toBe(true);
    expect(resumed.encounters.snapshot()).toEqual(saved);
    expect(resumed.encounters.eventView(e.id)).toEqual(event);
    expect(resumed.encounters.completedBossIds()).toEqual([m.id]);
    expect(resumed.population.allUnits().find(u=>u.actor.id===g.members[0]!.id)!.actor.alive).toBe(false);
    expect(resumed.encounters.damageEventMember(last,100000)).toMatchObject({status:'ignored',reason:'inactive'});
    expect(resumed.encounters.refresh(hero(second!.event.position),false).activeEventId).toBe(e.id);
    expect(resumed.encounters.eventView(second!.event.id)!.status).toBe('available');
    resumed.encounters.refresh(hero(e.position),false);
    expect(resumed.encounters.damageEventMember(id,10).status).toBe('ignored');
    expect(resumed.encounters.damageEventMember(last,100000)).toMatchObject({status:'defeated',completed:true,
      reward:worldEventReward(e.kind,3)});
    expect(resumed.encounters.restore(saved)).toBe(false);
    const finished=json(resumed.encounters.snapshot()),again=session();
    expect(again.encounters.restore(finished)).toBe(true);
    expect(again.encounters.snapshot()).toEqual(finished);
    expect(again.encounters.refresh(hero(e.position),false).activeEventId).toBeNull();
    expect(again.encounters.damageEventMember(last,10).status).toBe('ignored');
    again.encounters.refresh(hero(m.approach),true);
    expect(again.encounters.damageBoss(m.id,100000).status).toBe('ignored');
    expect(again.encounters.completedEventIds()).toEqual([e.id]);
  },30000);
  it('rejects malformed or foreign composite records atomically and preserves current activation',()=>{
    const {population,encounters:s}=session(),m=population.plan.morrow,g=population.plan.starter,e=w.events.events[0]!.event;
    population.refresh(near(g.anchor));population.applyResolvedDamage(g.members[0]!.id,7);
    s.refresh(hero(e.position),false);s.damageEventMember(e.enemySpawns[0]!.id,7);
    const saved=s.snapshot(),before=json(saved),active=population.activeUnits(),other=session('other'),
      badBoss=json(saved),badState=json(saved),badEvent=json(saved),badOwnership=json(saved),badUnit=json(saved),
      badOrdinary=json(saved),badSummon=json(saved),badRoster=json(saved);
    badBoss.bosses[0]!.actor.x=0;
    badState.bosses[0]!.state={...badState.bosses[0]!.state,stage:'dead',introPlayed:true,
      remainingSeconds:0,deathPlanned:true};
    badEvent.events[0]!.status='completed';
    badOwnership.activeEventId=null;
    badUnit.events[0]!.enemies[0]!.actor.maxHealth+=1;
    badOrdinary.population.enemies[0]!.actor.x=0;
    badSummon.bosses.find(b=>b.actor.id===m.id)!.summonPoints.push({...m.spawn});
    badRoster.bosses.push(structuredClone(badRoster.bosses[0]!));
    for(const bad of [null,{},badBoss,badState,badEvent,badOwnership,badUnit,badOrdinary,badSummon,badRoster,
      {...saved,version:2},{...saved,specialKey:'forged'},other.encounters.snapshot()]){
      expect(s.restore(bad)).toBe(false);
      expect(s.snapshot()).toEqual(before);expect(population.activeUnits()).toEqual(active);
      expect(population.activeUnits().every((u,i)=>u===active[i])).toBe(true);
    }
    const foreignLevel=session('snapshotA',4);
    expect(s.restore(foreignLevel.encounters.snapshot())).toBe(false);
    // Detached snapshot arrays and nested records cannot mutate the live world.
    saved.bosses[0]!.actor.health=0;saved.events[0]!.enemies[0]!.actor.health=0;
    saved.population.enemies[0]!.actor.health=0;
    expect(s.snapshot()).toEqual(before);
    expect(s.damageEventMember(e.enemySpawns[0]!.id,1).status).toBe('damaged');
  },30000);
});
