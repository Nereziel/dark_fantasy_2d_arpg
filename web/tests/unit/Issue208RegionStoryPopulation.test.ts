// MIT — #208 WG6c: starter, canonical hunt and required named encounter.
import {describe,expect,it} from 'vitest';
import {buildActIRegionSiteCandidate,ACT_I_SECONDARY_TRAIL_SITE_IDS} from '../../src/game/world/actIRegionSites';
import {planRegionTradeRoads} from '../../src/game/world/regionTradeRoads';
import {planRegionContextPois} from '../../src/game/world/regionContextPois';
import {planRegionFieldObjects} from '../../src/game/world/regionFieldObjects';
import {planRegionWorldEvents} from '../../src/game/world/regionWorldEvents';
import {planRegionOrdinaryPopulation} from '../../src/game/world/regionOrdinaryPopulation';
import {planRegionStoryPopulation,REGION_STARTER_MAX_PATH,REGION_STARTER_GROUP_ID} from '../../src/game/world/regionStoryPopulation';
import {HUNT_GROUP_ID,HUNT_MEMBER_IDS,questKillCredits} from '../../src/game/world/questPopulation';
import {packTypesForWave} from '../../src/game/enemies/enemies';
import {ACTOR_RADIUS,createZoneNavigation} from '../../src/game/world/navigation';
import {WildernessPopulationSession} from '../../src/game/world/populationLifecycle';

function fixture(seed=2246822507){
  const c=buildActIRegionSiteCandidate(seed,{cellSize:20,bedCellSize:20,settlementMode:'native-pads'});
  if(c.status!=='accepted')throw Error('Required reference region rejected');
  const roads=planRegionTradeRoads(c.biomes,c.sitePlan.sites,{routeQuality:'compact',secondarySiteIds:ACT_I_SECONDARY_TRAIL_SITE_IDS}),
    context=planRegionContextPois(c.biomes,c.sitePlan,roads),field=planRegionFieldObjects(c,roads,context),
    events=planRegionWorldEvents(c,roads,context,field);
  if(roads.status!=='planned'||context.status!=='planned'||field.status!=='planned'||events.status!=='planned')throw Error('Reference prerequisites rejected');
  return {c,roads,context,field,events};
}
const length=(path:readonly Readonly<{x:number;y:number}>[])=>path.reduce((n,p,i)=>i?n+Math.hypot(p.x-path[i-1]!.x,p.y-path[i-1]!.y):n,0);
describe('#208 WG6c finite required story encounters',()=>{
  it('reuses one disjoint ordinary home for a nearby finite starter roster without adding territory',()=>{
    const {c,roads,context,field,events}=fixture(),before=JSON.stringify({c,roads,context,field,events}),
      ordinary=planRegionOrdinaryPopulation(c,roads,context,field,events),
      p=planRegionStoryPopulation(c,roads,context,field,events);
    if(p.status!=='planned'||ordinary.status!=='planned')throw Error('Story population rejected: '+(p.status==='rejected'?p.reason:'ordinary'));
    const source=ordinary.groups.find(g=>g.id===p.starter.replacedGroupId)!;
    expect(source).toBeDefined();expect(p.starter.id).toBe(REGION_STARTER_GROUP_ID);
    expect(p.starter.anchor).toEqual(source.anchor);expect(p.starter.homeFootprint).toEqual(source.homeFootprint);
    expect(p.starter.members.map(m=>m.type)).toEqual(packTypesForWave(0));
    expect(p.starter.members.map(m=>m.id)).toEqual(['wraith-1','skeleton-2','wolf-3']);
    expect(p.ordinaryGroups).toEqual(ordinary.groups.filter(g=>g.id!==source.id));
    expect(p.ordinaryGroups.length+1).toBe(ordinary.groups.length);
    expect(p.ordinaryShortfall).toBe(ordinary.shortfall+1);
    expect(length(p.starter.outboundPath)).toBeLessThanOrEqual(REGION_STARTER_MAX_PATH);
    expect(length(p.starter.returnPath)).toBeLessThanOrEqual(REGION_STARTER_MAX_PATH);
    expect(p.starter.homeFootprint).toEqual(source.homeFootprint);
    expect(JSON.stringify({c,roads,context,field,events})).toBe(before);
    expect(planRegionStoryPopulation(c,roads,context,field,events)).toEqual(p);
  },30000);
  it('preserves canonical hunt deaths, named identity and exact encounter access',()=>{
    const {c,roads,context,field,events}=fixture(),p=planRegionStoryPopulation(c,roads,context,field,events);
    if(p.status!=='planned')throw Error('Story population rejected: '+p.reason);
    const hunt=c.sitePlan.sites.find(s=>s.id==='act1.tainted_beasts')!,grave=c.sitePlan.sites.find(s=>s.id==='act1.grave_warden')!,
      camp=c.sitePlan.sites.find(s=>s.id==='camp')!.point,
      walls=[...c.terrain.surface.barriers,...c.sitePlan.sites.flatMap(s=>s.settlementPads?.buildings.map(b=>b.obstacle)??[])],
      nav=createZoneNavigation(c.bounds,walls);
    expect(p.hunt.id).toBe(HUNT_GROUP_ID);expect(p.hunt.anchor).toEqual(hunt.point);
    expect(p.hunt.territoryRadius).toBe(240);
    expect(p.hunt.members.map(m=>m.id)).toEqual([...HUNT_MEMBER_IDS]);
    expect(p.hunt.members.every(m=>m.type==='corruptedBoar')).toBe(true);
    expect(p.morrow).toMatchObject({id:'morrow_gravebound',type:'wraith',sourceId:'act1.grave_warden',spawn:grave.point,questId:'morrow_gravebound',eventId:'morrow_gravebound_slain'});
    for(const a of [p.starter,p.hunt,p.morrow]){
      expect(a.outboundPath[0]).toEqual(camp);expect(a.returnPath.at(-1)).toEqual(camp);
      for(const path of [a.outboundPath,a.returnPath])for(let i=1;i<path.length;i++)
        expect(nav.movementSegmentClear(path[i-1]!,path[i]!,walls,ACTOR_RADIUS)).toBe(true);
    }
    const all=p.manifest.groups.flatMap(g=>g.members);
    expect(new Set(all.map(m=>m.id)).size).toBe(all.length);
    for(const m of p.hunt.members){
      expect(m.spawn.x-ACTOR_RADIUS).toBeGreaterThanOrEqual(hunt.footprint.x);
      expect(m.spawn.x+ACTOR_RADIUS).toBeLessThanOrEqual(hunt.footprint.x+hunt.footprint.width);
      expect(m.spawn.y-ACTOR_RADIUS).toBeGreaterThanOrEqual(hunt.footprint.y);
      expect(m.spawn.y+ACTOR_RADIUS).toBeLessThanOrEqual(hunt.footprint.y+hunt.footprint.height);
      expect(nav.movementSegmentClear(hunt.point,m.spawn,walls,ACTOR_RADIUS)).toBe(true);
    }
    for(const m of all)expect(all.every(n=>m===n||Math.hypot(m.spawn.x-n.spawn.x,m.spawn.y-n.spawn.y)>=44)).toBe(true);
    const session=new WildernessPopulationSession(p.manifest,1,c.bounds);
    expect(session.allUnits().map(u=>u.actor.id)).toEqual(all.map(m=>m.id));
    // Only the three canonical hunt actors count; ordinary or starter deaths
    // must not masquerade as hunt kills. Existing ledger remains authoritative.
    const ledger={quests:[{questId:'blighted_pack',status:'active' as const,counters:{},processedEventIds:[],rewardClaimed:false}]};
    const deaths=all.map(m=>({id:m.id,type:m.type,alive:false,health:0}));
    expect(questKillCredits(p.hunt,deaths,ledger)).toEqual([...HUNT_MEMBER_IDS]);
    expect(questKillCredits(p.hunt,deaths,{quests:[{...ledger.quests[0]!,processedEventIds:[HUNT_MEMBER_IDS[0]]}]})).toEqual(HUNT_MEMBER_IDS.slice(1));
  },30000);
  it('fails atomically on detached world data and never substitutes an unrelated hunt or boss',()=>{
    const {c,roads,context,field,events}=fixture();
    for(const p of [
      planRegionStoryPopulation(buildActIRegionSiteCandidate(397355436,{cellSize:20,bedCellSize:20,settlementMode:'native-pads'}),roads,context,field,events),
      planRegionStoryPopulation(c,roads,context,field,{...events,worldSeed:c.worldSeed^1}),
      planRegionStoryPopulation({...c,sitePlan:{...c.sitePlan,sites:c.sitePlan.sites.filter(s=>s.id!=='act1.tainted_beasts')}},roads,context,field,events)
    ]){
      expect(p.status).toBe('rejected');expect('manifest' in p).toBe(false);expect('hunt' in p).toBe(false);
    }
  },30000);
});
