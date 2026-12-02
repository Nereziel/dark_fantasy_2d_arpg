// Temporary diagnostic; not an integration file.
import {it,expect} from 'vitest';
import {buildActIRegionSiteCandidate,ACT_I_SECONDARY_TRAIL_SITE_IDS} from '../../src/game/world/actIRegionSites';
import {planRegionTradeRoads} from '../../src/game/world/regionTradeRoads';
import {planRegionContextPois} from '../../src/game/world/regionContextPois';
import {planRegionFieldObjects} from '../../src/game/world/regionFieldObjects';
import {planRegionWorldEvents} from '../../src/game/world/regionWorldEvents';
import {worldEventReward} from '../../src/game/world/worldEvents';
import {ACTOR_RADIUS,createZoneNavigation} from '../../src/game/world/navigation';
import {regionSiteFootprintsSeparated} from '../../src/game/world/regionSiteReservations';
it('audits both legacy event slots on the same eight world roots',()=>{
  const results:unknown[]=[];
  for(let i=0;i<8;i++){
    const seed=Math.imul(i+1,0x85ebca6b)>>>0,c=buildActIRegionSiteCandidate(seed,{cellSize:20,bedCellSize:20,settlementMode:'native-pads'});
    if(c.status!=='accepted'){results.push({seed,sites:'rejected'});continue;}
    const roads=planRegionTradeRoads(c.biomes,c.sitePlan.sites,{routeQuality:'compact',secondarySiteIds:ACT_I_SECONDARY_TRAIL_SITE_IDS}),
      context=planRegionContextPois(c.biomes,c.sitePlan,roads),field=planRegionFieldObjects(c,roads,context),
      before=JSON.stringify({roads,context,field}),start=performance.now(),p=planRegionWorldEvents(c,roads,context,field),
      ms=Math.round(performance.now()-start);
    expect(JSON.stringify({roads,context,field})).toBe(before);
    if(p.status!=='planned'){results.push({seed,sites:'accepted',roads:roads.status,context:context.status,field:field.status,
      status:p.status,reason:p.reason,eventId:p.eventId,evidence:p.evidence,ms});continue;}
    if(context.status!=='planned'||field.status!=='planned')throw Error('Detached event prerequisites');
    const walls=[...c.terrain.surface.barriers,...c.sitePlan.sites.flatMap(s=>s.settlementPads?.buildings.map(b=>b.obstacle)??[])],
      nav=createZoneNavigation(c.bounds,walls);
    expect(p.events).toHaveLength(2);
    for(const a of p.events){
      expect(a.event.enemySpawns).toHaveLength(2);expect(worldEventReward(a.event.kind,3)).not.toBeNull();
      for(const s of a.event.enemySpawns){
        expect(nav.canOccupy(s.position,ACTOR_RADIUS)).toBe(true);
        expect(nav.movementSegmentClear(a.event.position,s.position,walls,ACTOR_RADIUS)).toBe(true);
      }
      for(const path of [a.outboundPath,a.returnPath])for(let j=1;j<path.length;j++)
        expect(nav.movementSegmentClear(path[j-1]!,path[j]!,walls,ACTOR_RADIUS)).toBe(true);
      for(const b of [...c.sitePlan.sites,...context.sites,...field.objects.map(o=>o.site),...p.events.filter(x=>x!==a).map(x=>x.site)])
        expect(regionSiteFootprintsSeparated(a.site,b)).toBe(true);
    }
    results.push({seed,sites:'accepted',status:p.status,ms,evidence:p.evidence,
      events:p.events.map(a=>({id:a.event.id,region:a.event.region,kind:a.event.kind,point:a.event.position,spawns:a.event.enemySpawns.length,
        context:a.site.context,segments:a.outboundPath.length+a.returnPath.length-2}))});
  }
  console.log('WG5I_PILOT '+JSON.stringify(results));
},120000);
