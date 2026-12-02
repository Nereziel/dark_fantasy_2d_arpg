// Temporary branch-only acceptance pilot.
import { it, expect } from 'vitest';
import { buildActIRegionSiteCandidate, ACT_I_REGION_SITE_SPECS } from '../../src/game/world/actIRegionSites';
import { regionSiteFootprintsSeparated } from '../../src/game/world/regionSiteReservations';
import { createRegionSiteFootprintTest } from '../../src/game/world/regionSuitability';
it('measures all mandatory semantic reservations on eight full-size world seeds',()=>{
  const results=[];
  for(let i=0;i<8;i++){
    const seed=Math.imul(i+1,0x85ebca6b)>>>0,start=performance.now();
    const p=buildActIRegionSiteCandidate(seed,{cellSize:20,bedCellSize:20});
    const ms=performance.now()-start;
    if(p.status==='rejected'){
      results.push({seed,status:p.status,ms:Math.round(ms),attempts:p.attempts.map(a=>({seed:a.terrainSeed,failure:a.failure,steps:a.searchSteps,missing:a.evidence.filter(e=>!e.localCount).map(e=>e.id)}))});
      continue;
    }
    const {sites,audit,componentId}=p.sitePlan;
    expect(sites).toHaveLength(ACT_I_REGION_SITE_SPECS.length);
    expect(audit.allRequiredReachable).toBe(true);
    expect(audit.commonComponentIds).toContain(componentId);
    for(const a of sites){
      const spec=ACT_I_REGION_SITE_SPECS.find(s=>s.id===a.id)!;
      expect(a.displacement).toBeLessThanOrEqual(spec.maxDisplacement);
      expect(createRegionSiteFootprintTest(p.biomes,a.kind)(a.point,spec.halfWidth,spec.halfHeight)).toBe(true);
      expect(sites.every(b=>a===b||regionSiteFootprintsSeparated(a,b))).toBe(true);
    }
    results.push({seed,status:p.status,ms:Math.round(ms),terrainSeed:p.terrainSeed,selected:p.selectedAttempt,componentId,
      attempts:p.attempts.map(a=>({seed:a.terrainSeed,failure:a.failure,steps:a.searchSteps,missing:a.evidence.filter(e=>!e.localCount).map(e=>e.id)})),
      sites:sites.map(a=>({id:a.id,x:a.point.x,y:a.point.y,displacement:Math.round(a.displacement*10)/10}))});
  }
  console.log('WG4A_PILOT '+JSON.stringify(results));
},120000);
