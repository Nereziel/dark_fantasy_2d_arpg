// Temporary diagnostic; not an integration file.
import {it,expect} from 'vitest';
import {buildActIRegionSiteCandidate,ACT_I_REGION_SITE_SPECS,ACT_I_SECONDARY_TRAIL_SITE_IDS} from '../../src/game/world/actIRegionSites';
import {GRAVEYARD_SETTLEMENT_CONTEXT_POLICY,regionSiteFootprintsSeparated,type RegionReservedSite} from '../../src/game/world/regionSiteReservations';
import {planRegionTradeRoads} from '../../src/game/world/regionTradeRoads';
import {planRegionContextPois} from '../../src/game/world/regionContextPois';
function gap(a:RegionReservedSite,b:RegionReservedSite):number{
  const x=a.footprint,y=b.footprint;
  return Math.hypot(Math.max(0,x.x-y.x-y.width,y.x-x.x-x.width),Math.max(0,x.y-y.y-y.height,y.y-x.y-x.height));
}
it('compares graveyard-only and combined context against the same eight legacy roots',()=>{
  const results=[];
  for(let i=0;i<8;i++){
    const seed=Math.imul(i+1,0x85ebca6b)>>>0;
    const opts={cellSize:20 as const,bedCellSize:20 as const,settlementMode:'native-pads' as const};
    const modes=['legacy','graveyard','combined'] as const;
    const summaries=modes.map(mode=>{
      const start=performance.now(),p=buildActIRegionSiteCandidate(seed,{...opts,
        graveyardContext:mode==='legacy'?'legacy':'settlement-adjacent',
        dungeonContext:mode==='combined'?'rock-adjacent':'legacy'}),ms=Math.round(performance.now()-start);
      const attempts=p.attempts.map(a=>({seed:a.terrainSeed,failure:a.failure,steps:a.searchSteps,
        graveyard:a.evidence.find(e=>e.id==='act1.abandoned_graveyard'),missing:a.evidence.filter(e=>!e.localCount).map(e=>e.id)}));
      if(p.status!=='accepted')return {mode,status:p.status,ms,attempts};
      expect(p.sitePlan.sites).toHaveLength(12);
      expect(p.sitePlan.settlementPadAudit?.allAccessClear).toBe(true);
      expect(p.sitePlan.settlementPadAudit?.conservativeAnchorAudit.allRequiredReachable).toBe(true);
      const sites=p.sitePlan.sites,g=sites.find(s=>s.id==='act1.abandoned_graveyard')!,
        town=[...sites.filter(s=>s.kind==='settlement')].sort((a,b)=>gap(g,a)-gap(g,b)||(a.id<b.id?-1:1))[0]!,
        distance=gap(g,town);
      if(mode!=='legacy'){
        expect(g.settlementContext).toEqual({kind:'graveyard',settlementId:town.id,gap:distance});
        expect(distance).toBeGreaterThanOrEqual(GRAVEYARD_SETTLEMENT_CONTEXT_POLICY.minGap);
        expect(distance).toBeLessThanOrEqual(GRAVEYARD_SETTLEMENT_CONTEXT_POLICY.maxGap);
      }
      if(mode==='combined')expect(sites.filter(s=>s.id==='mine'||s.id==='cave').every(s=>s.rockContext)).toBe(true);
      for(const s of sites){
        const spec=ACT_I_REGION_SITE_SPECS.find(a=>a.id===s.id)!;
        expect(s.footprint.width).toBe(spec.halfWidth*2);expect(s.footprint.height).toBe(spec.halfHeight*2);
        expect(s.displacement).toBeLessThanOrEqual(spec.maxDisplacement);
        for(const t of sites)if(t.id!==s.id)expect(regionSiteFootprintsSeparated(s,t)).toBe(true);
      }
      const roads=planRegionTradeRoads(p.biomes,sites,{routeQuality:'compact',secondarySiteIds:ACT_I_SECONDARY_TRAIL_SITE_IDS});
      const context=planRegionContextPois(p.biomes,p.sitePlan,roads);
      return {mode,status:p.status,ms,attempts,selected:p.selectedAttempt,terrainSeed:p.terrainSeed,
        graveyard:{point:g.point,displacement:g.displacement,nearestSettlement:town.id,gap:distance},
        roads:roads.status==='planned'?{status:roads.status,length:roads.totalLength,access:roads.secondary?.access.map(a=>({id:a.siteId,status:a.status}))}:{status:roads.status,reason:roads.reason},
        context:context.status==='planned'?context.sites.length:context.status};
    });
    results.push({seed,modes:summaries});
  }
  console.log('WG5C_PILOT '+JSON.stringify(results));
},120000);
