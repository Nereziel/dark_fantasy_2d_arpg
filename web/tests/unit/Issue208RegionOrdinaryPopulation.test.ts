// MIT — #208 WG6b: finite ecological groups on the owning region.
import {describe,expect,it} from 'vitest';
import {buildActIRegionSiteCandidate,ACT_I_SECONDARY_TRAIL_SITE_IDS} from '../../src/game/world/actIRegionSites';
import {planRegionTradeRoads} from '../../src/game/world/regionTradeRoads';
import {planRegionContextPois} from '../../src/game/world/regionContextPois';
import {planRegionFieldObjects} from '../../src/game/world/regionFieldObjects';
import {planRegionWorldEvents} from '../../src/game/world/regionWorldEvents';
import {planRegionPopulationDensity,REGION_POPULATION_HOME_RADIUS} from '../../src/game/world/regionPopulationDensity';
import {planRegionOrdinaryPopulation,REGION_POPULATION_GROUP_GAP,REGION_POPULATION_MEMBER_GAP,
  REGION_POPULATION_ROSTERS,REGION_POPULATION_CONTEXT_POLICY} from '../../src/game/world/regionOrdinaryPopulation';
import {ACTOR_RADIUS,createZoneNavigation} from '../../src/game/world/navigation';
import {REGION_BIOMES} from '../../src/game/world/regionBiomes';
import {CHUNK_SIZE} from '../../src/game/world/chunkStreaming';
import {WildernessPopulationSession} from '../../src/game/world/populationLifecycle';
import {validEnemyType} from '../../src/game/enemies/enemies';

function fixture(seed=2246822507){
  const c=buildActIRegionSiteCandidate(seed,{cellSize:20,bedCellSize:20,settlementMode:'native-pads'});
  if(c.status!=='accepted')throw Error('Required reference region rejected');
  const roads=planRegionTradeRoads(c.biomes,c.sitePlan.sites,{routeQuality:'compact',secondarySiteIds:ACT_I_SECONDARY_TRAIL_SITE_IDS});
  if(roads.status!=='planned')throw Error('Reference roads rejected');
  const context=planRegionContextPois(c.biomes,c.sitePlan,roads);
  const field=planRegionFieldObjects(c,roads,context),events=planRegionWorldEvents(c,roads,context,field);
  if(context.status!=='planned'||field.status!=='planned'||events.status!=='planned')throw Error('Reference content rejected');
  return {c,roads,context,field,events};
}
const dist=(a:Readonly<{x:number;y:number}>,b:Readonly<{x:number;y:number}>)=>Math.hypot(a.x-b.x,a.y-b.y);
describe('#208 WG6b finite ordinary population',()=>{
  it('fills only eligible homes, records quota shortfalls and proves exact member and territory clearance',()=>{
    const {c,roads,context,field,events}=fixture(),before=JSON.stringify({c,roads,context,field,events}),
      p=planRegionOrdinaryPopulation(c,roads,context,field,events);
    if(p.status!=='planned')throw Error('Population rejected: '+p.reason);
    expect(p.seed).toBe(c.worldSeed);expect(p.terrainSeed).toBe(c.terrainSeed);
    expect(p.density).toEqual(planRegionPopulationDensity(c,roads,context,field,events));
    expect(p.groups.length).toBeGreaterThan(14);
    expect(p.groups.length).toBeLessThanOrEqual(p.density.targetGroups);
    expect(p.shortfall).toBe(p.density.targetGroups-p.groups.length);
    expect(p.coverage.reduce((n,r)=>n+r.placedGroups,0)).toBe(p.groups.length);
    const walls=[...c.terrain.surface.barriers,...c.sitePlan.sites.flatMap(s=>s.settlementPads?.buildings.map(b=>b.obstacle)??[])],
      nav=createZoneNavigation(c.bounds,walls),h=REGION_POPULATION_HOME_RADIUS+ACTOR_RADIUS,
      camp=c.sitePlan.sites.find(s=>s.id==='camp')!.point,ids=new Set<string>(),all=p.groups.flatMap(g=>g.members);
    for(const g of p.groups){
      expect(p.density.sampleStatus[g.homeSampleId]).toBe('eligible');
      const cx=Math.floor(g.anchor.x/CHUNK_SIZE),cy=Math.floor(g.anchor.y/CHUNK_SIZE);
      expect(g.homeChunkId).toBe('wilderness/'+cx+'/'+cy);
      expect(g.id).toBe('population-'+cx+'-'+cy+'-'+(g.homeSampleId+1));
      expect(ids.has(g.id)).toBe(false);ids.add(g.id);
      expect(g.territoryRadius).toBe(REGION_POPULATION_HOME_RADIUS);
      expect(nav.canOccupy(g.anchor,h)).toBe(true);
      expect(g.homeFootprint).toEqual({x:g.anchor.x-h,y:g.anchor.y-h,width:2*h,height:2*h});
      const s=c.terrain.surface,biome=REGION_BIOMES[c.biomes.labels[Math.floor(g.anchor.y/s.cellSize)*s.columns+Math.floor(g.anchor.x/s.cellSize)]!]!;
      expect(g.biome).toBe(biome);
      for(const other of p.groups.filter(x=>x!==g)){
        const gap=Math.hypot(Math.max(0,Math.abs(g.anchor.x-other.anchor.x)-2*h),Math.max(0,Math.abs(g.anchor.y-other.anchor.y)-2*h));
        expect(gap).toBeGreaterThanOrEqual(REGION_POPULATION_GROUP_GAP);
      }
      expect(g.members.length).toBeGreaterThanOrEqual(2);expect(g.members.length).toBeLessThanOrEqual(4);
      for(const [i,m] of g.members.entries()){
        expect(m.id).toBe(g.id+'-'+(i+1));expect(ids.has(m.id)).toBe(false);ids.add(m.id);
        expect(validEnemyType(m.type)).toBe(true);expect(REGION_POPULATION_ROSTERS[g.affinity]).toContain(m.type);
        expect(dist(m.spawn,g.anchor)).toBeLessThanOrEqual(g.territoryRadius);
        expect(nav.canOccupy(m.spawn,ACTOR_RADIUS)).toBe(true);
        expect(nav.movementSegmentClear(g.anchor,m.spawn,walls,ACTOR_RADIUS)).toBe(true);
        expect(all.filter(x=>x!==m).every(x=>dist(x.spawn,m.spawn)>=REGION_POPULATION_MEMBER_GAP)).toBe(true);
      }
    }
    // Independent exact continuous pathfinder checks from both directions on
    // representative selected homes; the planner uses a shared conservative graph.
    for(const g of [p.groups[0]!,p.groups[Math.floor(p.groups.length/2)]!,p.groups.at(-1)!]){
      expect(nav.findMovementPath(camp,g.anchor,ACTOR_RADIUS).length).toBeGreaterThan(0);
      expect(nav.findMovementPath(g.anchor,camp,ACTOR_RADIUS).length).toBeGreaterThan(0);
    }
    for(const r of p.coverage){
      expect(r.placedGroups).toBe(p.groups.filter(g=>g.biome===r.biome).length);
      expect(r.placedGroups+r.shortfall).toBe(r.targetGroups);
      expect(r.consideredCount).toBe(r.placedGroups+r.accessRejectedCount+r.spacingRejectedCount+r.localRejectedCount);
    }
    expect(JSON.stringify({c,roads,context,field,events})).toBe(before);
  },30000);
  it('uses actual ecological context and deterministic semantic identities independently of caller order',()=>{
    const {c,roads,context,field,events}=fixture(),p=planRegionOrdinaryPopulation(c,roads,context,field,events);
    if(p.status!=='planned')throw Error('Population rejected: '+p.reason);
    expect(p.corruptionSources.map(s=>s.id)).toEqual(['act1.corruption_site','act1.crypt_entrance']);
    for(const source of p.corruptionSources)expect(source.point).toEqual(c.sitePlan.sites.find(s=>s.id===source.id)!.point);
    for(const g of p.groups){
      const ctx=g.context;
      if(g.affinity==='cultist')expect(ctx.corruptionIntensity).toBeGreaterThanOrEqual(REGION_POPULATION_CONTEXT_POLICY.cultistIntensity);
      if(g.affinity==='undead'){
        expect(ctx.corruptionIntensity).toBeLessThan(REGION_POPULATION_CONTEXT_POLICY.cultistIntensity);
        expect(ctx.graveDistance).toBeLessThanOrEqual(REGION_POPULATION_CONTEXT_POLICY.graveDistance);
      }
      if(g.affinity==='bandit'){
        expect(ctx.roadDistance).toBeLessThanOrEqual(REGION_POPULATION_CONTEXT_POLICY.banditRoadDistance);
        expect(g.biome).not.toBe('highland');
      }
      if(g.threat==='low')expect(g.members).toHaveLength(2);
      if(g.threat==='high')expect(g.members.length).toBeGreaterThanOrEqual(3);
    }
    expect(planRegionOrdinaryPopulation({...c,sitePlan:{...c.sitePlan,sites:[...c.sitePlan.sites].reverse()}},
      {...roads,nodes:[...roads.nodes].reverse(),edges:[...roads.edges].reverse()},
      {...context,sites:[...context.sites].reverse()},{...field,objects:[...field.objects].reverse()},
      {...events,events:[...events.events].reverse()})).toEqual(p);
    const b=fixture(198677718),q=planRegionOrdinaryPopulation(b.c,b.roads,b.context,b.field,b.events);
    if(q.status!=='planned')throw Error('Reference population rejected');
    expect(q.groups.map(g=>g.anchor)).not.toEqual(p.groups.map(g=>g.anchor));
    // Existing session constructor can consume the finite roster, without
    // authorizing the candidate for runtime use.
    const session=new WildernessPopulationSession(p,1,c.bounds);
    expect(session.allUnits().map(u=>u.actor.id)).toEqual(p.groups.flatMap(g=>g.members.map(m=>m.id)));
  },30000);
  it('rejects detached upstream geometry and a blocked camp without publishing actors',()=>{
    const {c,roads,context,field,events}=fixture(),camp=c.sitePlan.sites.find(s=>s.id==='camp')!.point,
      surface={...c.terrain.surface,barriers:[...c.terrain.surface.barriers,{id:'fixture/camp-wall',x:camp.x-20,y:camp.y-20,width:40,height:40}]};
    for(const p of [
      planRegionOrdinaryPopulation(buildActIRegionSiteCandidate(397355436,{cellSize:20,bedCellSize:20,settlementMode:'native-pads'}),roads,context,field,events),
      planRegionOrdinaryPopulation(c,roads,context,field,{...events,terrainSeed:(c.terrainSeed+1)>>>0}),
      planRegionOrdinaryPopulation({...c,terrain:{...c.terrain,surface},biomes:{...c.biomes,surface}},roads,context,field,events)
    ]){
      expect(p.status).toBe('rejected');expect('groups' in p).toBe(false);
    }
  },30000);
});
