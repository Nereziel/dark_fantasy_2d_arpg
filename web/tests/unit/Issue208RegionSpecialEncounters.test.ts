// MIT — #208 WG6g: distinct owning special encounter session.
import {describe,expect,it,beforeAll} from 'vitest';
import {buildActIRegionSiteCandidate,ACT_I_SECONDARY_TRAIL_SITE_IDS} from '../../src/game/world/actIRegionSites';
import {planRegionTradeRoads} from '../../src/game/world/regionTradeRoads';
import {planRegionContextPois} from '../../src/game/world/regionContextPois';
import {planRegionFieldObjects} from '../../src/game/world/regionFieldObjects';
import {planRegionWorldEvents} from '../../src/game/world/regionWorldEvents';
import {createRegionEncounterSession} from '../../src/game/world/regionEncounterSession';
import {getMiniBossDefinition} from '../../src/game/enemies/miniBossRules';
import {worldEventReward} from '../../src/game/world/worldEvents';
import {ACTOR_RADIUS,createZoneNavigation} from '../../src/game/world/navigation';

function fixture(){
  const c=buildActIRegionSiteCandidate(2246822507,{cellSize:20,bedCellSize:20,settlementMode:'native-pads'});
  if(c.status!=='accepted')throw Error('Required reference region rejected');
  const roads=planRegionTradeRoads(c.biomes,c.sitePlan.sites,{routeQuality:'compact',secondarySiteIds:ACT_I_SECONDARY_TRAIL_SITE_IDS}),
    context=planRegionContextPois(c.biomes,c.sitePlan,roads),field=planRegionFieldObjects(c,roads,context),
    events=planRegionWorldEvents(c,roads,context,field);
  if(roads.status!=='planned'||context.status!=='planned'||field.status!=='planned'||events.status!=='planned')throw Error('Reference prerequisites rejected');
  return {c,roads,context,field,events};
}
const hero=(p:Readonly<{x:number;y:number}>)=>({...p,id:'hero',health:100,maxHealth:100,alive:true});
let w:ReturnType<typeof fixture>;
beforeAll(()=>{w=fixture();},30000);
function session(){
  const {c,roads,context,field,events}=w,p=createRegionEncounterSession(c,roads,context,field,events,3,'specialA');
  if(p.status!=='ready')throw Error('Special encounter session rejected: '+p.reason);
  return p;
}
describe('#208 WG6g special encounters on actual region',()=>{
  it('uses the existing named-boss ability rotations at actual world coordinates and gates the required boss by quest',()=>{
    const {population,encounters:s}=session(),camp=w.c.sitePlan.sites.find(a=>a.id==='camp')!.point,
      m=population.plan.morrow,anchor=m.spawn;
    expect(s.bossIds()).toEqual([m.id,...population.plan.bosses.map(b=>b.id)]);
    expect(anchor.x>2200||anchor.y>1400).toBe(true);
    expect(s.refresh(hero(anchor),false).activeBossIds).not.toContain(m.id);
    expect(s.stepBoss(m.id,.25).status).toBe('inactive');
    expect(s.damageBoss(m.id,100).status).toBe('ignored');
    const before=s.bossView(m.id)!;
    expect(s.refresh(hero(m.approach),true).activeBossIds).toContain(m.id);
    const actions=[];
    for(let i=0;i<24;i++){
      const step=s.stepBoss(m.id,.25);
      if(step.status==='stepped')actions.push(...step.actions);
    }
    const warnings=actions.filter(a=>a.kind==='telegraph'),impacts=actions.filter(a=>a.kind==='impact');
    expect(actions.filter(a=>a.kind==='intro')).toHaveLength(1);
    expect(warnings.length).toBeGreaterThan(0);expect(impacts.length).toBeGreaterThan(0);
    for(const a of warnings)if(a.kind==='telegraph'){
      expect(a.point).toEqual(m.approach);
      expect(getMiniBossDefinition(m.id)!.abilities.map(x=>x.id)).toContain(a.abilityId);
    }
    expect(s.bossView(m.id)!.actor.health).toBe(before.actor.health);
    // Leave during a windup; no pending impact can resolve while inactive.
    for(let i=0;i<40&&s.bossView(m.id)!.state.stage!=='windup';i++)s.stepBoss(m.id,.25);
    expect(s.bossView(m.id)!.state.stage).toBe('windup');
    s.refresh(hero(camp),true);
    expect(s.bossView(m.id)!.state.stage).toBe('ready');
    expect(s.stepBoss(m.id,.25).status).toBe('inactive');
    s.refresh(hero(m.approach),true);
    expect(s.bossView(m.id)!.actor.health).toBe(before.actor.health);
    expect(()=>s.stepBoss(m.id,NaN)).toThrow(RangeError);
  },30000);
  it('commits named defeats once, keeps phases and deaths across local activation and does not award absent bosses',()=>{
    const {population,encounters:s}=session(),camp=w.c.sitePlan.sites.find(a=>a.id==='camp')!.point;
    const all=[population.plan.morrow,...population.plan.bosses];
    for(const b of all){
      s.refresh(hero(b.approach),true);
      const old=s.bossView(b.id)!;
      expect(old.actor).toMatchObject({id:b.id,type:b.type,x:b.spawn.x,y:b.spawn.y});
      expect(s.damageBoss(b.id,old.actor.maxHealth*.7).status).toBe('damaged');
      const step=s.stepBoss(b.id,.25);
      if(step.status!=='stepped')throw Error('Boss not active');
      expect(step.actions.some(a=>a.kind==='phase')).toBe(true);
      const defeat=s.damageBoss(b.id,100000);
      expect(defeat).toMatchObject({status:'defeated',reward:{bossId:b.id,occurrenceId:b.id,
        defeatEventId:getMiniBossDefinition(b.id)!.questEventId,lootTableId:'boss',minimumRarity:'EPIC'}});
      expect(s.damageBoss(b.id,10).status).toBe('ignored');
      s.refresh(hero(camp),true);s.refresh(hero(b.approach),true);
      expect(s.bossView(b.id)!.actor).toMatchObject({alive:false,health:0});
      expect(s.bossView(b.id)!.state.deathPlanned).toBe(true);
      expect(s.stepBoss(b.id,.25).status).not.toBe('stepped');
    }
    expect(s.damageBoss('unknown',100).status).toBe('ignored');
    expect(s.completedBossIds()).toEqual(all.map(b=>b.id).sort());
    expect(population.allUnits().every(u=>u.actor.alive)).toBe(true);
  },30000);
  it('materializes each event once, pauses it outside the arena, and proposes only the full event reward',()=>{
    const {population,encounters:s}=session(),camp=w.c.sitePlan.sites.find(a=>a.id==='camp')!.point,
      [a,b]=w.events.events,first=a!,second=b!,event=first.event;
    expect(s.eventView(event.id)).toMatchObject({status:'available',enemies:[]});
    expect(s.refresh(hero(event.position),false).activeEventId).toBe(event.id);
    let view=s.eventView(event.id)!;
    expect(view.enemies.map(u=>u.actor.id)).toEqual(event.enemySpawns.map(m=>m.id));
    const [x,y]=view.enemies.map(u=>u.actor.id),walls=[...w.c.terrain.surface.barriers,...w.c.sitePlan.sites.flatMap(a=>a.settlementPads?.buildings.map(b=>b.obstacle)??[])],
      nav=createZoneNavigation(w.c.bounds,walls);
    expect(s.damageEventMember(x!,7)).toMatchObject({status:'damaged',applied:7});
    for(let i=0;i<16;i++){
      const previous=s.eventView(event.id)!.enemies[1]!.actor;
      s.stepEventMember(y!,.25);
      const next=s.eventView(event.id)!.enemies[1]!.actor;
      expect(nav.movementSegmentClear(previous,next,walls,ACTOR_RADIUS)).toBe(true);
    }
    expect(s.damageEventMember(x!,100000)).toMatchObject({status:'defeated',completed:false});
    expect(s.damageEventMember(x!,1).status).toBe('ignored');
    s.refresh(hero(camp),false);view=s.eventView(event.id)!;
    expect(s.stepEventMember(y!,.25).status).toBe('inactive');
    expect(s.damageEventMember(y!,100).status).toBe('ignored');
    expect(s.refresh(hero(second.event.position),false).activeEventId).toBe(event.id);
    expect(s.eventView(second.event.id)!.status).toBe('available');
    s.refresh(hero(event.position),false);
    expect(s.eventView(event.id)).toEqual(view);
    const complete=s.damageEventMember(y!,100000);
    expect(complete).toMatchObject({status:'defeated',completed:true,eventId:event.id,
      reward:worldEventReward(event.kind,3),rewardItemId:'world-event-'+w.c.worldSeed+'-'+event.id.replaceAll('.','_')+'-reward'});
    expect(s.completedEventIds()).toEqual([event.id]);
    expect(s.damageEventMember(y!,1).status).toBe('ignored');
    expect(s.refresh(hero(event.position),false).activeEventId).toBeNull();
    expect(s.refresh(hero(second.event.position),false).activeEventId).toBe(second.event.id);
    expect(s.eventView(event.id)!.status).toBe('completed');
    expect(population.allUnits().every(u=>u.actor.alive)).toBe(true);
    const bad=createRegionEncounterSession(w.c,w.roads,w.context,w.field,{...w.events,worldSeed:w.c.worldSeed^1},3,'specialA');
    expect(bad.status).toBe('rejected');
  },30000);
});
