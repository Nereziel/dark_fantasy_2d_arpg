// MIT — #208 WG5h: retain existing checkpoint/chest identities on actual region geometry.
import {describe,expect,it} from 'vitest';
import {buildActIRegionSiteCandidate,ACT_I_SECONDARY_TRAIL_SITE_IDS} from '../../src/game/world/actIRegionSites';
import {planRegionTradeRoads} from '../../src/game/world/regionTradeRoads';
import {planRegionContextPois,CONTEXT_POI_ROAD_GAP} from '../../src/game/world/regionContextPois';
import {planRegionFieldObjects,REGION_FIELD_OBJECT_SITE_IDS} from '../../src/game/world/regionFieldObjects';
import {WORLD_OBJECTS} from '../../src/game/world/interactables';
import {waypointDefinition} from '../../src/game/world/waypointTravel';
import {ACTOR_RADIUS,createZoneNavigation} from '../../src/game/world/navigation';
import {regionSiteFootprintsSeparated} from '../../src/game/world/regionSiteReservations';
import {createRegionSiteFootprintTest} from '../../src/game/world/regionSuitability';

const opts={cellSize:20 as const,bedCellSize:20 as const,settlementMode:'native-pads' as const};
function fixture(){
  const c=buildActIRegionSiteCandidate(2246822507,opts);
  if(c.status!=='accepted')throw Error('Required reference region rejected');
  const roads=planRegionTradeRoads(c.biomes,c.sitePlan.sites,{routeQuality:'compact',secondarySiteIds:ACT_I_SECONDARY_TRAIL_SITE_IDS});
  if(roads.status!=='planned')throw Error('Reference roads rejected');
  const context=planRegionContextPois(c.biomes,c.sitePlan,roads);
  if(context.status!=='planned')throw Error('Reference context skipped');
  return {c,roads,context};
}
describe('#208 WG5h field object reservations',()=>{
  it('reserves the actual field checkpoint and chest without moving or aliasing earlier POIs',()=>{
    const {c,roads,context}=fixture(),before=JSON.stringify({c,roads,context}),p=planRegionFieldObjects(c,roads,context);
    if(p.status!=='planned')throw Error('Field objects rejected: '+p.reason+' '+p.objectId);
    expect(p.worldSeed).toBe(c.worldSeed);expect(p.terrainSeed).toBe(c.terrainSeed);
    expect(p.objects.map(o=>o.object.id)).toEqual(WORLD_OBJECTS.map(o=>o.id));
    expect(p.objects.map(o=>o.site.id)).toEqual(WORLD_OBJECTS.map(o=>REGION_FIELD_OBJECT_SITE_IDS[o.id]));
    const all=[...c.sitePlan.sites,...context.sites,...p.objects.map(o=>o.site)];
    for(const a of p.objects){
      const original=WORLD_OBJECTS.find(o=>o.id===a.object.id)!;
      expect(a.object).toEqual({...original,position:a.site.point});
      expect(a.object.position).not.toEqual(original.position);
      expect(a.site.id).not.toBe('act1.context.shrine');
      expect(createRegionSiteFootprintTest(c.biomes,'exploration')(a.site.point,a.site.footprint.width/2,a.site.footprint.height/2)).toBe(true);
      for(const b of all.filter(b=>b.id!==a.site.id))expect(regionSiteFootprintsSeparated(a.site,b)).toBe(true);
      const nodes=new Map([...roads.nodes,...(roads.secondary?.nodes??[])].map(n=>[n.id,n.point]));
      for(const e of [...roads.edges,...(roads.secondary?.edges??[])]){
        const x=nodes.get(e.from)!,y=nodes.get(e.to)!,f=a.site.footprint;
        const dx=Math.max(0,Math.min(x.x,y.x)-f.x-f.width,f.x-Math.max(x.x,y.x)),
          dy=Math.max(0,Math.min(x.y,y.y)-f.y-f.height,f.y-Math.max(x.y,y.y));
        expect(Math.hypot(dx,dy)).toBeGreaterThanOrEqual(CONTEXT_POI_ROAD_GAP);
      }
    }
    const shrine=p.objects.find(o=>o.object.id==='soul-shrine')!;
    expect(p.fieldWaypoint).toEqual({...waypointDefinition('shrine.soul-shrine'),position:shrine.object.position});
    expect(JSON.stringify({c,roads,context})).toBe(before);
    expect(planRegionFieldObjects(c,roads,context)).toEqual(p);
    expect(planRegionFieldObjects({...c,sitePlan:{...c.sitePlan,sites:[...c.sitePlan.sites].reverse()}},roads,{...context,sites:[...context.sites].reverse()})).toEqual(p);
  },30000);
  it('proves interaction and departure geometry using exact bidirectional camp paths',()=>{
    const {c,roads,context}=fixture(),p=planRegionFieldObjects(c,roads,context);
    if(p.status!=='planned')throw Error('Field objects rejected: '+p.reason);
    const walls=[...c.terrain.surface.barriers,...c.sitePlan.sites.flatMap(s=>s.settlementPads?.buildings.map(b=>b.obstacle)??[])],
      nav=createZoneNavigation(c.bounds,walls),camp=c.sitePlan.sites.find(s=>s.id==='camp')!.point;
    for(const a of p.objects){
      const o=a.object,f=a.site.footprint,q=a.approach;
      expect(Math.hypot(q.x-o.position.x,q.y-o.position.y)).toBeGreaterThanOrEqual(o.hitRadius+ACTOR_RADIUS-1e-8);
      expect(Math.hypot(q.x-o.position.x,q.y-o.position.y)).toBeLessThanOrEqual(o.reach);
      expect(q.x-ACTOR_RADIUS).toBeGreaterThanOrEqual(f.x);expect(q.x+ACTOR_RADIUS).toBeLessThanOrEqual(f.x+f.width);
      expect(q.y-ACTOR_RADIUS).toBeGreaterThanOrEqual(f.y);expect(q.y+ACTOR_RADIUS).toBeLessThanOrEqual(f.y+f.height);
      expect(nav.hasLineOfSight(q,o.position)).toBe(true);
      expect(nav.movementSegmentClear(o.position,q,walls,ACTOR_RADIUS)).toBe(true);
      for(const path of [a.outboundPath,a.returnPath])for(let i=1;i<path.length;i++)
        expect(nav.movementSegmentClear(path[i-1]!,path[i]!,walls,ACTOR_RADIUS)).toBe(true);
      expect(a.outboundPath[0]).toEqual(camp);expect(a.outboundPath.at(-1)).toEqual(q);
      expect(a.returnPath[0]).toEqual(q);expect(a.returnPath.at(-1)).toEqual(camp);
    }
  },30000);
  it('rejects missing upstream plans, detached optional reservations and exhausted budget atomically',()=>{
    const {c,roads,context}=fixture();
    for(const p of [
      planRegionFieldObjects(buildActIRegionSiteCandidate(397355436,opts),roads,context),
      planRegionFieldObjects(c,{status:'rejected',reason:'disconnected',candidateEdgeCount:0},context),
      planRegionFieldObjects(c,roads,{status:'skipped',reason:'road-network-rejected'}),
      planRegionFieldObjects(c,roads,{...context,sites:context.sites.map((s,i)=>i? s:{...s,point:{x:s.point.x+1,y:s.point.y}})}),
      planRegionFieldObjects(c,roads,context,{maxAuditAttemptsPerSite:0})
    ]){
      expect(p.status).toBe('rejected');expect('objects' in p).toBe(false);expect('fieldWaypoint' in p).toBe(false);
    }
    expect(()=>planRegionFieldObjects(c,roads,context,{maxAuditAttemptsPerSite:NaN})).toThrow(RangeError);
  },30000);
});
