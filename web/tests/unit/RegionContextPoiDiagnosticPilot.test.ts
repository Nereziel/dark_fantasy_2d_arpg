// Temporary diagnostic; never integrated into the production package.
import {it,expect} from 'vitest';
import {buildActIRegionSiteCandidate,ACT_I_SECONDARY_TRAIL_SITE_IDS} from '../../src/game/world/actIRegionSites';
import {planRegionTradeRoads} from '../../src/game/world/regionTradeRoads';
import {planRegionContextPois,REGION_CONTEXT_POI_SPECS,CONTEXT_POI_ROAD_GAP} from '../../src/game/world/regionContextPois';
import {regionSiteFootprintsSeparated} from '../../src/game/world/regionSiteReservations';
import {auditRegionSettlementPads} from '../../src/game/world/regionSettlementPads';
it('measures contextual coverage across the same eight reference world seeds',()=>{
  const results=[];
  for(let i=0;i<8;i++){
    const seed=Math.imul(i+1,0x85ebca6b)>>>0;
    const c=buildActIRegionSiteCandidate(seed,{cellSize:20,bedCellSize:20,settlementMode:'native-pads'});
    if(c.status!=='accepted'){results.push({seed,sites:'rejected'});continue;}
    const roads=planRegionTradeRoads(c.biomes,c.sitePlan.sites,{routeQuality:'compact',secondarySiteIds:ACT_I_SECONDARY_TRAIL_SITE_IDS});
    if(roads.status!=='planned'){results.push({seed,sites:'accepted',roads:'rejected'});continue;}
    const before=JSON.stringify({sites:c.sitePlan.sites,roads}),start=performance.now(),p=planRegionContextPois(c.biomes,c.sitePlan,roads),ms=Math.round(performance.now()-start);
    if(p.status!=='planned')throw Error('Context stage skipped unexpectedly');
    expect(JSON.stringify({sites:c.sitePlan.sites,roads})).toBe(before);
    const audit=auditRegionSettlementPads(c.biomes,[...c.sitePlan.sites,...p.sites]);
    expect(audit.allAccessClear&&audit.conservativeAnchorAudit.allRequiredReachable).toBe(true);
    for(const a of p.sites){
      const spec=REGION_CONTEXT_POI_SPECS.find(x=>x.id===a.id)!;
      expect(spec.biomes).toContain(a.context.biome);
      expect(a.context.roadGap).toBeGreaterThanOrEqual(CONTEXT_POI_ROAD_GAP);
      for(const b of [...c.sitePlan.sites,...p.sites.filter(b=>b.id!==a.id)])expect(regionSiteFootprintsSeparated(a,b)).toBe(true);
    }
    results.push({seed,sites:'accepted',roads:'planned',ms,context:p.sites.map(s=>({id:s.id,point:s.point,context:s.context})),evidence:p.evidence});
  }
  console.log('WG5A_PILOT '+JSON.stringify(results));
},120000);
