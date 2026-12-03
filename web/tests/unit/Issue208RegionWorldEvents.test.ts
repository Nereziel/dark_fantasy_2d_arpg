// MIT — #208 WG5i: actual-region finite one-shot event candidates.
import {describe,expect,it} from 'vitest';
import {buildActIRegionSiteCandidate,ACT_I_SECONDARY_TRAIL_SITE_IDS} from '../../src/game/world/actIRegionSites';
import {planRegionTradeRoads} from '../../src/game/world/regionTradeRoads';
import {planRegionContextPois,CONTEXT_POI_ROAD_GAP} from '../../src/game/world/regionContextPois';
import {planRegionFieldObjects} from '../../src/game/world/regionFieldObjects';
import {planRegionWorldEvents} from '../../src/game/world/regionWorldEvents';
import {worldEventReward,projectWorldEventCandidate,WORLD_EVENT_TRIGGER_RADIUS} from '../../src/game/world/worldEvents';
import {ACTOR_RADIUS,createZoneNavigation} from '../../src/game/world/navigation';
import {createRegionSiteFootprintTest} from '../../src/game/world/regionSuitability';
import {regionSiteFootprintsSeparated} from '../../src/game/world/regionSiteReservations';

const opts={cellSize:20 as const,bedCellSize:20 as const,settlementMode:'native-pads' as const};
function fixture(seed=2246822507){
  const c=buildActIRegionSiteCandidate(seed,opts);
  if(c.status!=='accepted')throw Error('Required reference region rejected');
  const roads=planRegionTradeRoads(c.biomes,c.sitePlan.sites,{routeQuality:'compact',secondarySiteIds:ACT_I_SECONDARY_TRAIL_SITE_IDS});
  if(roads.status!=='planned')throw Error('Reference roads rejected');
  const context=planRegionContextPois(c.biomes,c.sitePlan,roads);
  if(context.status!=='planned')throw Error('Reference context skipped');
  const field=planRegionFieldObjects(c,roads,context);
  if(field.status!=='planned')throw Error('Reference field objects rejected');
  return {c,roads,context,field};
}
describe('#208 WG5i region world events',()=>{
  it('places both canonical event identities, protects all earlier reservations, and retains exact event and reward metadata',()=>{
    const {c,roads,context,field}=fixture(),before=JSON.stringify({c,roads,context,field}),p=planRegionWorldEvents(c,roads,context,field);
    if(p.status!=='planned')throw Error('Event candidates rejected: '+p.reason+' '+p.eventId);
    expect(p.worldSeed).toBe(c.worldSeed);expect(p.terrainSeed).toBe(c.terrainSeed);
    expect(p.events.map(e=>e.event.id)).toEqual(['wild.event.1','wild.event.2']);
    const sites=[...c.sitePlan.sites,...context.sites,...field.objects.map(o=>o.site),...p.events.map(e=>e.site)];
    const nodes=new Map([...roads.nodes,...(roads.secondary?.nodes??[])].map(n=>[n.id,n.point]));
    for(const a of p.events){
      const e=a.event;
      expect(a.site.id).toBe(e.id);expect(a.site.point).toEqual(e.position);
      expect(a.site.footprint.width).toBe(240);expect(a.site.footprint.height).toBe(240);
      expect(a.feature).toEqual({id:e.id,kind:'event',position:e.position,radius:28,mandatory:false,presentationKey:'world.optionalEvent',eventKind:'world_event_discovered',visualKey:'wilderness_event'});
      expect(e.triggerRadius).toBe(WORLD_EVENT_TRIGGER_RADIUS);
      expect(e.enemySpawns).toHaveLength(2);
      expect(e.enemySpawns.map(s=>s.id)).toEqual([1,2].map(i=>'world-event.'+e.id+'.'+i));
      expect(e).toEqual(projectWorldEventCandidate(c.worldSeed,e.id,e.region,e.position,e.enemySpawns.map(s=>s.position)));
      expect(worldEventReward(e.kind,3)).not.toBeNull();
      expect(createRegionSiteFootprintTest(c.biomes,'camp')(a.site.point,120,120)).toBe(true);
      for(const b of sites.filter(b=>b.id!==a.site.id))expect(regionSiteFootprintsSeparated(a.site,b)).toBe(true);
      for(const edge of [...roads.edges,...(roads.secondary?.edges??[])]){
        const x=nodes.get(edge.from)!,y=nodes.get(edge.to)!,f=a.site.footprint;
        expect(Math.hypot(Math.max(0,Math.min(x.x,y.x)-f.x-f.width,f.x-Math.max(x.x,y.x)),
          Math.max(0,Math.min(x.y,y.y)-f.y-f.height,f.y-Math.max(x.y,y.y)))).toBeGreaterThanOrEqual(CONTEXT_POI_ROAD_GAP);
      }
    }
    expect(planRegionWorldEvents(c,roads,context,field)).toEqual(p);
    expect(planRegionWorldEvents({...c,sitePlan:{...c.sitePlan,sites:[...c.sitePlan.sites].reverse()}},roads,{...context,sites:[...context.sites].reverse()},{...field,objects:[...field.objects].reverse()})).toEqual(p);
    expect(JSON.stringify({c,roads,context,field})).toBe(before);
  },30000);
  it('audits the trigger and both exact spawn paths within reserved dry terrain',()=>{
    const {c,roads,context,field}=fixture(),p=planRegionWorldEvents(c,roads,context,field);
    if(p.status!=='planned')throw Error('Event candidates rejected: '+p.reason);
    const walls=[...c.terrain.surface.barriers,...c.sitePlan.sites.flatMap(s=>s.settlementPads?.buildings.map(b=>b.obstacle)??[])],
      nav=createZoneNavigation(c.bounds,walls),camp=c.sitePlan.sites.find(s=>s.id==='camp')!.point;
    for(const a of p.events){
      const e=a.event,f=a.site.footprint,[x,y]=e.enemySpawns;
      expect(Math.hypot(x!.position.x-y!.position.x,x!.position.y-y!.position.y)).toBeGreaterThanOrEqual(ACTOR_RADIUS*2);
      for(const spawn of e.enemySpawns){
        const q=spawn.position;
        expect(Math.hypot(q.x-e.position.x,q.y-e.position.y)).toBeLessThanOrEqual(75);
        expect(q.x-ACTOR_RADIUS).toBeGreaterThanOrEqual(f.x);expect(q.x+ACTOR_RADIUS).toBeLessThanOrEqual(f.x+f.width);
        expect(q.y-ACTOR_RADIUS).toBeGreaterThanOrEqual(f.y);expect(q.y+ACTOR_RADIUS).toBeLessThanOrEqual(f.y+f.height);
        expect(nav.canOccupy(q,ACTOR_RADIUS)).toBe(true);
        expect(nav.movementSegmentClear(e.position,q,walls,ACTOR_RADIUS)).toBe(true);
      }
      expect(a.outboundPath[0]).toEqual(camp);expect(a.outboundPath.at(-1)).toEqual(e.position);
      expect(a.returnPath[0]).toEqual(e.position);expect(a.returnPath.at(-1)).toEqual(camp);
      for(const path of [a.outboundPath,a.returnPath])for(let i=1;i<path.length;i++)
        expect(nav.movementSegmentClear(path[i-1]!,path[i]!,walls,ACTOR_RADIUS)).toBe(true);
    }
  },30000);
  it('rejects stale inputs, invalid field ownership and exhausted placement without partial events',()=>{
    const {c,roads,context,field}=fixture();
    for(const p of [
      planRegionWorldEvents(buildActIRegionSiteCandidate(397355436,opts),roads,context,field),
      planRegionWorldEvents(c,{status:'rejected',reason:'disconnected',candidateEdgeCount:0},context,field),
      planRegionWorldEvents(c,roads,context,{...field,worldSeed:c.worldSeed^1}),
      planRegionWorldEvents(c,roads,context,{...field,objects:field.objects.slice(1)}),
      planRegionWorldEvents(c,roads,context,{...field,objects:field.objects.map(o=>({...o,object:{...o.object,position:{x:o.object.position.x+1,y:o.object.position.y}}}))}),
      planRegionWorldEvents(c,roads,context,field,{maxAuditAttemptsPerSite:0})
    ]){
      expect(p.status).toBe('rejected');expect('events' in p).toBe(false);
    }
    expect(()=>planRegionWorldEvents(c,roads,context,field,{maxAuditAttemptsPerSite:NaN})).toThrow(RangeError);
    expect(()=>projectWorldEventCandidate(42,'wild.event.1','ashenRoad',{x:500,y:500},[{x:500,y:500},{x:501,y:500}])).toThrow(RangeError);
  },30000);
});
