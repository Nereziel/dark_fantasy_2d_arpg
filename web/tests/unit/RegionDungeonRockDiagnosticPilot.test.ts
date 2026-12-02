// Temporary diagnostic; not an integration file.
import {it,expect} from 'vitest';
import {buildActIRegionSiteCandidate,ACT_I_SECONDARY_TRAIL_SITE_IDS,ACT_I_REGION_SITE_SPECS} from '../../src/game/world/actIRegionSites';
import {createRegionDungeonRockContextTest} from '../../src/game/world/regionDungeonRockContext';
import {planRegionTradeRoads} from '../../src/game/world/regionTradeRoads';
import {planRegionContextPois} from '../../src/game/world/regionContextPois';
it('compares legacy and explicit rock context across eight reference roots',()=>{
  const results=[];
  for(let i=0;i<8;i++){
    const seed=Math.imul(i+1,0x85ebca6b)>>>0,opts={cellSize:20 as const,bedCellSize:20 as const,settlementMode:'native-pads' as const};
    const start=performance.now(),legacy=buildActIRegionSiteCandidate(seed,opts),legacyMs=Math.round(performance.now()-start),
      next=performance.now(),rock=buildActIRegionSiteCandidate(seed,{...opts,dungeonContext:'rock-adjacent'}),rockMs=Math.round(performance.now()-next);
    const summary=(c:typeof legacy)=>({status:c.status,attempts:c.attempts.map(a=>({seed:a.terrainSeed,failure:a.failure,
      missing:a.evidence.filter(e=>!e.localCount).map(e=>e.id),dungeons:a.evidence.filter(e=>e.id==='mine'||e.id==='cave')})),
      ...(c.status==='accepted'?{selected:c.selectedAttempt,terrainSeed:c.terrainSeed,sites:c.sitePlan.sites.filter(s=>s.id==='mine'||s.id==='cave').map(s=>({id:s.id,point:s.point,displacement:s.displacement,rock:s.rockContext}))}:{})});
    if(rock.status!=='accepted'){results.push({seed,legacy:summary(legacy),rock:summary(rock),legacyMs,rockMs});continue;}
    expect(rock.sitePlan.sites).toHaveLength(12);
    expect(rock.sitePlan.settlementPadAudit?.allAccessClear).toBe(true);
    expect(rock.sitePlan.settlementPadAudit?.conservativeAnchorAudit.allRequiredReachable).toBe(true);
    const test=createRegionDungeonRockContextTest(rock.biomes);
    for(const s of rock.sitePlan.sites){
      const spec=ACT_I_REGION_SITE_SPECS.find(a=>a.id===s.id)!;
      expect(s.footprint.width).toBe(spec.halfWidth*2);expect(s.footprint.height).toBe(spec.halfHeight*2);
      expect(s.displacement).toBeLessThanOrEqual(spec.maxDisplacement);
      if(s.id==='mine'||s.id==='cave'){
        expect(s.rockContext).toBeDefined();
        expect(s.rockContext).toEqual(test(s.id,s.point,spec.halfWidth,spec.halfHeight));
      }
    }
    const roads=planRegionTradeRoads(rock.biomes,rock.sitePlan.sites,{routeQuality:'compact',secondarySiteIds:ACT_I_SECONDARY_TRAIL_SITE_IDS}),
      context=planRegionContextPois(rock.biomes,rock.sitePlan,roads);
    results.push({seed,legacy:summary(legacy),rock:summary(rock),legacyMs,rockMs,
      roads:roads.status==='planned'?{status:roads.status,length:roads.totalLength,access:roads.secondary?.access.map(a=>({id:a.siteId,status:a.status}))}:{status:roads.status,reason:roads.reason},
      context:context.status==='planned'?context.sites.length:context.status});
  }
  console.log('WG5B_PILOT '+JSON.stringify(results));
},120000);
