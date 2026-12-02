// Temporary diagnostic; not an integration file.
import {it,expect} from 'vitest';
import {buildActIRegionSiteCandidate,ACT_I_SECONDARY_TRAIL_SITE_IDS} from '../../src/game/world/actIRegionSites';
import {planRegionTradeRoads} from '../../src/game/world/regionTradeRoads';
import {planRegionContextPois} from '../../src/game/world/regionContextPois';
import {planRegionFieldObjects} from '../../src/game/world/regionFieldObjects';
import {ACTOR_RADIUS,createZoneNavigation} from '../../src/game/world/navigation';
import {regionSiteFootprintsSeparated} from '../../src/game/world/regionSiteReservations';
it('audits both canonical field objects across eight reference roots',()=>{
  const results:unknown[]=[];
  for(let i=0;i<8;i++){
    const seed=Math.imul(i+1,0x85ebca6b)>>>0,c=buildActIRegionSiteCandidate(seed,{cellSize:20,bedCellSize:20,settlementMode:'native-pads'});
    if(c.status!=='accepted'){results.push({seed,sites:'rejected'});continue;}
    const roads=planRegionTradeRoads(c.biomes,c.sitePlan.sites,{routeQuality:'compact',secondarySiteIds:ACT_I_SECONDARY_TRAIL_SITE_IDS}),
      context=planRegionContextPois(c.biomes,c.sitePlan,roads),before=JSON.stringify({roads,context}),
      start=performance.now(),p=planRegionFieldObjects(c,roads,context),ms=Math.round(performance.now()-start);
    expect(JSON.stringify({roads,context})).toBe(before);
    if(p.status!=='planned'){results.push({seed,sites:'accepted',roads:roads.status,context:context.status,status:p.status,
      reason:p.reason,objectId:p.objectId,evidence:p.evidence,ms});continue;}
    if(context.status!=='planned')throw Error('Detached context');
    const walls=[...c.terrain.surface.barriers,...c.sitePlan.sites.flatMap(s=>s.settlementPads?.buildings.map(b=>b.obstacle)??[])],
      nav=createZoneNavigation(c.bounds,walls);
    expect(p.objects).toHaveLength(2);
    for(const a of p.objects){
      expect(nav.canOccupy(a.object.position,ACTOR_RADIUS)).toBe(true);
      expect(nav.canOccupy(a.approach,ACTOR_RADIUS)).toBe(true);
      expect(nav.hasLineOfSight(a.approach,a.object.position)).toBe(true);
      for(const path of [a.outboundPath,a.returnPath])for(let j=1;j<path.length;j++)
        expect(nav.movementSegmentClear(path[j-1]!,path[j]!,walls,ACTOR_RADIUS)).toBe(true);
      for(const b of [...c.sitePlan.sites,...context.sites,...p.objects.filter(x=>x!==a).map(x=>x.site)])
        expect(regionSiteFootprintsSeparated(a.site,b)).toBe(true);
    }
    results.push({seed,sites:'accepted',status:p.status,ms,evidence:p.evidence,
      objects:p.objects.map(a=>({id:a.object.id,point:a.object.position,context:a.site.context,segments:a.outboundPath.length+a.returnPath.length-2}))});
  }
  console.log('WG5H_PILOT '+JSON.stringify(results));
},120000);
