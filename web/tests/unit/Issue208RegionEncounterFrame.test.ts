// MIT — #208 WG6i: one candidate encounter frame.
import {describe,expect,it,beforeAll} from 'vitest';
import {buildActIRegionSiteCandidate,ACT_I_SECONDARY_TRAIL_SITE_IDS} from '../../src/game/world/actIRegionSites';
import {planRegionTradeRoads} from '../../src/game/world/regionTradeRoads';
import {planRegionContextPois} from '../../src/game/world/regionContextPois';
import {planRegionFieldObjects} from '../../src/game/world/regionFieldObjects';
import {planRegionWorldEvents} from '../../src/game/world/regionWorldEvents';
import {createRegionEncounterSession} from '../../src/game/world/regionEncounterSession';
import {ENEMY_DEFINITIONS} from '../../src/game/enemies/enemies';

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
describe('#208 WG6i regional encounter frame',()=>{
  it('steps each living resident at most once in canonical order and rejects invalid input before mutation',()=>{
    const {population,encounters:s}=session(),g=population.plan.starter,refs=population.allUnits();
    population.refresh(near(g.anchor));
    population.applyResolvedDamage(g.members[0]!.id,100000);
    const before=s.snapshot(),resident=population.activeUnits().map(u=>u.actor.id);
    for(const deltaSeconds of [0,.251,NaN]){
      expect(()=>s.stepFrame({activation:near(g.anchor),target:hero(g.anchor),morrowQuestActive:false,deltaSeconds})).toThrow(RangeError);
      expect(s.snapshot()).toEqual(before);
      expect(population.activeUnits().map(u=>u.actor.id)).toEqual(resident);
    }
    expect(()=>s.stepFrame({activation:near(g.anchor),target:hero({x:g.anchor.x+1,y:g.anchor.y}),morrowQuestActive:false,deltaSeconds:.25})).toThrow(RangeError);
    expect(s.snapshot()).toEqual(before);
    const f=s.stepFrame({activation:near(g.anchor),target:null,morrowQuestActive:false,deltaSeconds:.25});
    const ids=population.activeUnits().filter(u=>u.actor.alive).map(u=>u.actor.id).sort();
    expect(f.ordinary.map(x=>x.id)).toEqual(ids);
    expect(new Set(ids).size).toBe(ids.length);
    expect(f.ordinary.some(x=>x.id===g.members[0]!.id)).toBe(false);
    expect(f.bosses).toEqual([]);expect(f.events).toEqual([]);
    expect(population.allUnits().every((u,i)=>u===refs[i])).toBe(true);
    for(const id of ids){
      const old=before.population.enemies.find(u=>u.actor.id===id)!;
      const live=population.allUnits().find(u=>u.actor.id===id)!;
      expect(live.cooldown).toBeCloseTo(Math.max(0,old.cooldown-.25));
    }
  },30000);
  it('respects unfinished event ownership, sanctuary and the Morrow quest gate',()=>{
    const {population,encounters:s}=session(),m=population.plan.morrow,[first,second]=w.events.events;
    const frame=(p:Readonly<{x:number;y:number}>,target:ReturnType<typeof hero>|null,quest=false)=>
      s.stepFrame({activation:near(p),target,morrowQuestActive:quest,deltaSeconds:.25});
    const e=first!.event;
    expect(frame(e.position,null).activeEventId).toBeNull();
    const local=frame(e.position,hero(e.position));
    expect(local.activeEventId).toBe(e.id);expect(local.eventLocal).toBe(true);
    expect(local.events.map(x=>x.id)).toEqual(e.enemySpawns.map(x=>x.id).sort());
    const away=frame(second!.event.position,hero(second!.event.position));
    expect(away.activeEventId).toBe(e.id);expect(away.eventLocal).toBe(false);
    expect(away.events).toEqual([]);expect(s.eventView(second!.event.id)!.status).toBe('available');
    expect(s.eventView(e.id)!.enemies.every(u=>u.intent===null)).toBe(true);
    expect(frame(m.approach,hero(m.approach)).bosses.map(x=>x.id)).not.toContain(m.id);
    expect(frame(m.approach,hero(m.approach),true).bosses.map(x=>x.id)).toContain(m.id);
    expect(frame(m.approach,null,true).bosses).toEqual([]);
  },30000);
  it('projects one canonical member attack from a completed frame windup without applying player damage',()=>{
    const {population,encounters:s}=session(),g=population.plan.starter,t=hero(g.anchor);
    const u=population.allUnits().find(x=>x.actor.id===g.members[0]!.id)!;
    expect(u.actor.type).toBe('wraith');
    population.refresh(near(g.anchor));
    expect(population.canEngage(u.actor.id,t)).toBe(true);
    const def=ENEMY_DEFINITIONS.wraith;
    u.intent={pattern:def.attack,x:t.x,y:t.y,radius:def.dangerRadius,remaining:.1,total:def.windup};
    const before=structuredClone(t),f=s.stepFrame({activation:near(g.anchor),target:t,morrowQuestActive:false,deltaSeconds:.25});
    expect(f.ordinary.find(x=>x.id===u.actor.id)?.result.status).toBe('attack-ready');
    expect(f.memberAttacks).toContainEqual(expect.objectContaining({status:'bolt',
      bolt:expect.objectContaining({hit:{sourceId:u.actor.id,targetId:t.id,type:'shadow',base:def.baseDamage+6},
        target:{x:t.x,y:t.y}})}));
    expect(t).toEqual(before);
    expect(u.intent).toBeNull();
    const next=s.stepFrame({activation:near(g.anchor),target:t,morrowQuestActive:false,deltaSeconds:.25});
    expect(next.memberAttacks.some(a=>a.status==='bolt'&&a.bolt.hit.sourceId===u.actor.id)).toBe(false);
  },30000);
  it('replays identical frame inputs on identical initial states without duplicating actors',()=>{
    const a=session(),b=session(),g=a.population.plan.starter;
    for(const p of [g.anchor,g.anchor,w.events.events[0]!.event.position,w.events.events[0]!.event.position,a.population.plan.morrow.approach]){
      const input={activation:near(p),target:hero(p),morrowQuestActive:true,deltaSeconds:.25};
      expect(a.encounters.stepFrame(input)).toEqual(b.encounters.stepFrame(input));
      expect(a.encounters.snapshot()).toEqual(b.encounters.snapshot());
    }
  },30000);
  it('advances a launched bolt once on subsequent frames and clears transient bolts only after a valid restore',()=>{
    const {population,encounters:s}=session(),g=population.plan.starter,t=hero(g.anchor);
    const wraith=population.allUnits().find(u=>u.actor.id===g.members[0]!.id)!;
    const frame=(deltaSeconds:number,target:ReturnType<typeof hero>|null=t)=>
      s.stepFrame({activation:near(g.anchor),target,morrowQuestActive:false,deltaSeconds});
    const launch=()=>{
      const def=ENEMY_DEFINITIONS.wraith;
      wraith.intent={pattern:def.attack,x:t.x,y:t.y,radius:def.dangerRadius,remaining:.01,total:def.windup};
      return frame(.02).bolts;
    };
    const first=launch();
    expect(first.active).toHaveLength(1);
    expect(first.ended).toEqual([]);
    const id=first.active[0]!.id, original=first.active[0]!.bolt;
    expect(s.restore({...s.snapshot(),version:0})).toBe(false);
    const flight=frame(.02).bolts;
    expect(flight.active[0]?.id).toBe(id);
    expect(flight.active[0]!.bolt.remaining).toBeCloseTo(original.remaining-.02);
    const hit=frame(.25).bolts;
    expect(hit.active).toEqual([]);
    expect(hit.ended).toEqual([{id,reason:'hit',hit:original.hit}]);
    expect(frame(.25).bolts.ended).toEqual([]);
    expect(t.health).toBe(100);

    const second=launch().active[0]!;
    expect(second.id).not.toBe(id);
    const cancelled=frame(.02,null).bolts;
    expect(cancelled).toEqual({active:[],ended:[{id:second.id,reason:'target-unavailable',hit:null}]});
    const third=launch().active[0]!;
    expect(s.restore(s.snapshot())).toBe(true);
    expect(frame(.25).bolts).toEqual({active:[],ended:[]});
    expect(launch().active[0]!.id).toBeGreaterThan(third.id);
  },30000);
});
