// MIT — #208 WG6d: distinct optional boss arenas, not additional ordinary waves.
import {describe,expect,it} from 'vitest';
import {buildActIRegionSiteCandidate,ACT_I_SECONDARY_TRAIL_SITE_IDS} from '../../src/game/world/actIRegionSites';
import {planRegionTradeRoads} from '../../src/game/world/regionTradeRoads';
import {planRegionContextPois} from '../../src/game/world/regionContextPois';
import {planRegionFieldObjects} from '../../src/game/world/regionFieldObjects';
import {planRegionWorldEvents} from '../../src/game/world/regionWorldEvents';
import {planRegionStoryPopulation} from '../../src/game/world/regionStoryPopulation';
import {planRegionPopulationDensity,REGION_POPULATION_ROAD_GAP} from '../../src/game/world/regionPopulationDensity';
import {planRegionOptionalBosses,REGION_OPTIONAL_BOSS_SPECS,REGION_OPTIONAL_BOSS_HALF_EXTENT} from '../../src/game/world/regionOptionalBosses';
import {getMiniBossDefinition} from '../../src/game/enemies/miniBossRules';
import {ACTOR_RADIUS,createZoneNavigation} from '../../src/game/world/navigation';
import {createRegionSiteFootprintTest} from '../../src/game/world/regionSuitability';
import {REGION_POPULATION_GROUP_GAP} from '../../src/game/world/regionOrdinaryPopulation';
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
type Rect={readonly x:number;readonly y:number;readonly width:number;readonly height:number};
const gap=(a:Rect,b:Rect)=>Math.hypot(Math.max(0,a.x-b.x-b.width,b.x-a.x-a.width),Math.max(0,a.y-b.y-b.height,b.y-a.y-a.height));
describe('#208 WG6d optional boss candidates',()=>{
  it('preserves canonical identities and protects all previous encounters, roads and reservations',()=>{
    const {c,roads,context,field,events}=fixture(),before=JSON.stringify({c,roads,context,field,events}),
      story=planRegionStoryPopulation(c,roads,context,field,events),density=planRegionPopulationDensity(c,roads,context,field,events),
      p=planRegionOptionalBosses(c,roads,context,field,events);
    if(story.status!=='planned'||density.status!=='planned'||p.status!=='planned')throw Error('Reference boss plan rejected');
    expect(p.bosses.length).toBeGreaterThan(0);
    expect(p.evidence.map(e=>e.id)).toEqual(REGION_OPTIONAL_BOSS_SPECS.map(s=>s.id));
    expect(p.starter).toEqual(story.starter);expect(p.hunt).toEqual(story.hunt);expect(p.morrow).toEqual(story.morrow);
    const removed=p.bosses.flatMap(b=>b.replacedGroupId?[b.replacedGroupId]:[]);
    expect(new Set(removed).size).toBe(removed.length);
    expect(p.ordinaryGroups).toEqual(story.ordinaryGroups.filter(g=>!removed.includes(g.id)));
    expect(p.ordinaryShortfall).toBe(story.ordinaryShortfall+removed.length);
    expect(p.manifest.groups).toEqual([...p.ordinaryGroups,p.starter,p.hunt]);
    const walls=[...c.terrain.surface.barriers,...c.sitePlan.sites.flatMap(s=>s.settlementPads?.buildings.map(b=>b.obstacle)??[])],
      nav=createZoneNavigation(c.bounds,walls),camp=c.sitePlan.sites.find(s=>s.id==='camp')!.point,
      nodes=new Map([...roads.nodes,...(roads.secondary?.nodes??[])].map(n=>[n.id,n.point]));
    for(const b of p.bosses){
      const spec=REGION_OPTIONAL_BOSS_SPECS.find(s=>s.id===b.id)!,def=getMiniBossDefinition(b.id)!;
      expect(b.type).toBe(def.enemyType);expect(b.feature.id).toBe(spec.featureId);expect(b.feature.position).toEqual(b.spawn);
      expect(b.feature.mandatory).toBe(false);expect(b.feature.radius).toBe(b.id==='corrupted_knight'?26:48);
      expect(b.feature.eventKind).toBe(b.id==='corrupted_knight'?'poi_discovered':'optional_encounter_discovered');
      expect(b.footprint.width).toBe(2*REGION_OPTIONAL_BOSS_HALF_EXTENT);
      expect(b.footprint.height).toBe(2*REGION_OPTIONAL_BOSS_HALF_EXTENT);
      expect(createRegionSiteFootprintTest(c.biomes,'exploration')(b.spawn,REGION_OPTIONAL_BOSS_HALF_EXTENT,REGION_OPTIONAL_BOSS_HALF_EXTENT)).toBe(true);
      expect(nav.canOccupy(b.spawn,REGION_OPTIONAL_BOSS_HALF_EXTENT)).toBe(true);
      for(const r of density.reservations)expect(gap(b.footprint,r.footprint)).toBeGreaterThanOrEqual(r.buffer);
      for(const g of [...p.ordinaryGroups,p.starter])expect(gap(b.footprint,g.homeFootprint)).toBeGreaterThanOrEqual(REGION_POPULATION_GROUP_GAP);
      for(const a of p.bosses.filter(a=>a!==b))expect(gap(a.footprint,b.footprint)).toBeGreaterThanOrEqual(REGION_POPULATION_GROUP_GAP);
      for(const e of [...roads.edges,...(roads.secondary?.edges??[])]){
        const x=nodes.get(e.from)!,y=nodes.get(e.to)!;
        expect(gap(b.footprint,{x:Math.min(x.x,y.x),y:Math.min(x.y,y.y),width:Math.abs(x.x-y.x),height:Math.abs(x.y-y.y)})).toBeGreaterThanOrEqual(REGION_POPULATION_ROAD_GAP);
      }
      expect(b.outboundPath[0]).toEqual(camp);expect(b.outboundPath.at(-1)).toEqual(b.approach);
      expect(b.returnPath[0]).toEqual(b.approach);expect(b.returnPath.at(-1)).toEqual(camp);
      for(const path of [b.outboundPath,b.returnPath])for(let i=1;i<path.length;i++)
        expect(nav.movementSegmentClear(path[i-1]!,path[i]!,walls,ACTOR_RADIUS)).toBe(true);
      expect(nav.hasLineOfSight(b.approach,b.spawn)).toBe(true);
      expect(nav.movementSegmentClear(b.approach,b.spawn,walls,ACTOR_RADIUS)).toBe(true);
    }
    const session=new WildernessPopulationSession(p.manifest,1,c.bounds);
    expect(session.allUnits().map(u=>u.actor.id)).toEqual(p.manifest.groups.flatMap(g=>g.members.map(m=>m.id)));
    expect(JSON.stringify({c,roads,context,field,events})).toBe(before);
  },30000);
  it('enforces ecological contexts and deterministic selection',()=>{
    const {c,roads,context,field,events}=fixture(),p=planRegionOptionalBosses(c,roads,context,field,events);
    if(p.status!=='planned')throw Error('Reference boss plan rejected');
    for(const b of p.bosses){
      if(b.id==='bandit_captain'){
        expect(b.context.roadDistance).toBeLessThanOrEqual(700);
        if(b.context.banditCampDistance!==null)expect(b.context.banditCampDistance).toBeLessThanOrEqual(1000);
      }else if(b.id==='brood_mother')expect(['woodland','deep-forest']).toContain(b.context.biome);
      else expect(b.context.corruptionIntensity>=.05||b.context.graveDistance<=600).toBe(true);
    }
    expect(planRegionOptionalBosses({...c,sitePlan:{...c.sitePlan,sites:[...c.sitePlan.sites].reverse()}},
      {...roads,nodes:[...roads.nodes].reverse(),edges:[...roads.edges].reverse()},
      {...context,sites:[...context.sites].reverse()},{...field,objects:[...field.objects].reverse()},
      {...events,events:[...events.events].reverse()})).toEqual(p);
  },30000);
  it('omits optional slots explicitly without harming the required roster and rejects detached prerequisites',()=>{
    const {c,roads,context,field,events}=fixture(),story=planRegionStoryPopulation(c,roads,context,field,events),
      p=planRegionOptionalBosses(c,roads,context,field,events,{maxAuditAttempts:0});
    if(story.status!=='planned'||p.status!=='planned')throw Error('Reference story plan rejected');
    expect(p.bosses).toEqual([]);expect(p.manifest).toEqual(story.manifest);
    expect(p.ordinaryShortfall).toBe(story.ordinaryShortfall);
    expect(p.evidence.every(e=>e.status==='omitted')).toBe(true);
    const q=planRegionOptionalBosses(c,roads,context,field,{...events,worldSeed:c.worldSeed^1});
    expect(q.status).toBe('rejected');expect('bosses' in q).toBe(false);expect('manifest' in q).toBe(false);
    expect(()=>planRegionOptionalBosses(c,roads,context,field,events,{maxAuditAttempts:NaN})).toThrow(RangeError);
  },30000);
});
