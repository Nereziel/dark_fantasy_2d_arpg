// MIT — #208 WG6a: sample area and protected territory on actual accepted region geometry.
import {describe,expect,it} from 'vitest';
import {buildActIRegionSiteCandidate,ACT_I_SECONDARY_TRAIL_SITE_IDS} from '../../src/game/world/actIRegionSites';
import {planRegionTradeRoads} from '../../src/game/world/regionTradeRoads';
import {planRegionContextPois} from '../../src/game/world/regionContextPois';
import {planRegionFieldObjects} from '../../src/game/world/regionFieldObjects';
import {planRegionWorldEvents} from '../../src/game/world/regionWorldEvents';
import {REGION_BIOMES} from '../../src/game/world/regionBiomes';
import {createRegionSiteFootprintTest} from '../../src/game/world/regionSuitability';
import {analyzeRegionSurfaceConnectivity} from '../../src/game/world/regionSurfaceConnectivity';
import {ACTOR_RADIUS} from '../../src/game/world/navigation';
import {planRegionPopulationDensity,REGION_POPULATION_DENSITY,REGION_POPULATION_HOME_RADIUS,
  REGION_POPULATION_ROAD_GAP,REGION_POPULATION_HUNT_HALF_EXTENT} from '../../src/game/world/regionPopulationDensity';

function fixture(seed=2246822507){
  const c=buildActIRegionSiteCandidate(seed,{cellSize:20,bedCellSize:20,settlementMode:'native-pads'});
  if(c.status!=='accepted')throw Error('Required reference region rejected');
  const roads=planRegionTradeRoads(c.biomes,c.sitePlan.sites,{routeQuality:'compact',secondarySiteIds:ACT_I_SECONDARY_TRAIL_SITE_IDS});
  if(roads.status!=='planned')throw Error('Reference roads rejected');
  const context=planRegionContextPois(c.biomes,c.sitePlan,roads);
  if(context.status!=='planned')throw Error('Reference context skipped');
  const field=planRegionFieldObjects(c,roads,context);
  if(field.status!=='planned')throw Error('Reference field objects rejected');
  const events=planRegionWorldEvents(c,roads,context,field);
  if(events.status!=='planned')throw Error('Reference events rejected');
  return {c,roads,context,field,events};
}
describe('#208 WG6a regional population density',()=>{
  it('classifies the owning sample lattice by actual protected footprints, legal terrain and area',()=>{
    const {c,roads,context,field,events}=fixture(),p=planRegionPopulationDensity(c,roads,context,field,events);
    if(p.status!=='planned')throw Error('Population density rejected: '+p.reason);
    expect(p.worldSeed).toBe(c.worldSeed);expect(p.terrainSeed).toBe(c.terrainSeed);
    expect(p.sampleSize).toBe(40);
    expect(p.sampleStatus.length).toBe(p.columns*p.rows);
    expect(p.reservations.map(r=>r.siteId)).toEqual([...c.sitePlan.sites,...context.sites,...field.objects.map(o=>o.site),...events.events.map(e=>e.site)].map(s=>s.id).sort());
    const hunt=p.reservations.find(r=>r.siteId==='act1.tainted_beasts')!;
    expect(hunt.footprint.width).toBe(2*REGION_POPULATION_HUNT_HALF_EXTENT);
    expect(hunt.footprint.height).toBe(2*REGION_POPULATION_HUNT_HALF_EXTENT);
    const graph=analyzeRegionSurfaceConnectivity(c.terrain.surface),
      clear=createRegionSiteFootprintTest(c.biomes,'exploration'),
      h=REGION_POPULATION_HOME_RADIUS+ACTOR_RADIUS,totals=REGION_BIOMES.map(()=>({area:0,count:0,eligible:0,eligibleArea:0})),
      nodes=new Map([...roads.nodes,...(roads.secondary?.nodes??[])].map(n=>[n.id,n.point])),
      segments=[...roads.edges,...(roads.secondary?.edges??[])].map(e=>[nodes.get(e.from)!,nodes.get(e.to)!] as const);
    for(let id=0;id<p.sampleStatus.length;id++){
      const x=id%p.columns*40,y=Math.floor(id/p.columns)*40,w=Math.min(40,c.bounds.width-x),height=Math.min(40,c.bounds.height-y),
        q={x:x+w/2,y:y+height/2},s=c.terrain.surface,biome=c.biomes.labels[Math.floor(q.y/s.cellSize)*s.columns+Math.floor(q.x/s.cellSize)]!,
        t=totals[biome]!,area=w*height;
      t.area+=area;t.count++;
      if(p.sampleStatus[id]!=='eligible')continue;
      t.eligible++;t.eligibleArea+=area;
      expect(graph.componentBySample[id]).toBe(c.sitePlan.componentId);
      expect(clear(q,h,h)).toBe(true);
      expect(REGION_POPULATION_DENSITY[REGION_BIOMES[biome]!]).toBeGreaterThan(0);
      for(const r of p.reservations){
        const f=r.footprint;
        expect(Math.hypot(Math.max(0,f.x-q.x-h,q.x-h-f.x-f.width),
          Math.max(0,f.y-q.y-h,q.y-h-f.y-f.height))).toBeGreaterThanOrEqual(r.buffer);
      }
      // Independent exact cardinal segment-to-home rectangle oracle.
      expect(segments.every(([a,b])=>Math.hypot(
        Math.max(0,Math.min(a.x,b.x)-q.x-h,q.x-h-Math.max(a.x,b.x)),
        Math.max(0,Math.min(a.y,b.y)-q.y-h,q.y-h-Math.max(a.y,b.y)))>=REGION_POPULATION_ROAD_GAP)).toBe(true);
    }
    expect(p.coverage.map(r=>r.sampledArea)).toEqual(totals.map(t=>t.area));
    expect(p.coverage.map(r=>r.sampleCount)).toEqual(totals.map(t=>t.count));
    expect(p.coverage.map(r=>r.eligibleSampleCount)).toEqual(totals.map(t=>t.eligible));
    expect(p.coverage.map(r=>r.eligibleSampledArea)).toEqual(totals.map(t=>t.eligibleArea));
    expect(p.coverage.reduce((n,r)=>n+r.sampledArea,0)).toBe(c.bounds.width*c.bounds.height);
    expect(p.targetGroups).toBe(p.coverage.reduce((n,r)=>n+Math.round(r.eligibleSampledArea*REGION_POPULATION_DENSITY[r.biome]/1e6),0));
    expect(p.targetGroups).toBeGreaterThan(0);
    expect(p.coverage.find(r=>r.biome==='water-reservation')!.eligibleSampleCount).toBe(0);
    expect(p.coverage.find(r=>r.biome==='wetland')!.targetGroups).toBe(0);
    expect(p.sampleStatus.includes('reserved')).toBe(true);
    expect(p.sampleStatus.includes('road')).toBe(true);
  },30000);
  it('replays deterministically, protects earlier plans and computes density from each actual region',()=>{
    const a=fixture(),before=JSON.stringify(a),p=planRegionPopulationDensity(a.c,a.roads,a.context,a.field,a.events);
    expect(p.status).toBe('planned');
    expect(planRegionPopulationDensity({...a.c,sitePlan:{...a.c.sitePlan,sites:[...a.c.sitePlan.sites].reverse()}},
      {...a.roads,nodes:[...a.roads.nodes].reverse(),edges:[...a.roads.edges].reverse()},
      {...a.context,sites:[...a.context.sites].reverse()},{...a.field,objects:[...a.field.objects].reverse()},
      {...a.events,events:[...a.events.events].reverse()})).toEqual(p);
    expect(JSON.stringify(a)).toBe(before);
    const b=fixture(198677718),q=planRegionPopulationDensity(b.c,b.roads,b.context,b.field,b.events);
    if(p.status!=='planned'||q.status!=='planned')throw Error('Reference density rejected');
    expect(q.coverage.map(r=>r.eligibleSampledArea)).not.toEqual(p.coverage.map(r=>r.eligibleSampledArea));
  },30000);
  it('rejects rejected or detached source manifests and never returns usable density data',()=>{
    const {c,roads,context,field,events}=fixture();
    for(const p of [
      planRegionPopulationDensity(buildActIRegionSiteCandidate(397355436,{cellSize:20,bedCellSize:20,settlementMode:'native-pads'}),roads,context,field,events),
      planRegionPopulationDensity(c,{status:'rejected',reason:'disconnected',candidateEdgeCount:0},context,field,events),
      planRegionPopulationDensity(c,roads,context,field,{...events,worldSeed:c.worldSeed^1}),
      planRegionPopulationDensity(c,roads,context,field,{...events,events:events.events.slice(1)}),
      planRegionPopulationDensity(c,roads,context,{...field,objects:field.objects.map(a=>({...a,site:{...a.site,point:{x:a.site.point.x+1,y:a.site.point.y}}}))},events),
      planRegionPopulationDensity(c,{...roads,nodes:roads.nodes.map((n,i)=>i?n:{...n,point:{x:n.point.x+1,y:n.point.y}})},context,field,events)
    ]){
      expect(p.status).toBe('rejected');expect('sampleStatus' in p).toBe(false);expect('coverage' in p).toBe(false);
    }
  },30000);
});
