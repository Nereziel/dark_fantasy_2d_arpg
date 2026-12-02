// Temporary branch-only pilot for the opt-in native-pad mode.
import { it, expect } from 'vitest';
import { buildActIRegionSiteCandidate, ACT_I_REGION_SITE_SPECS } from '../../src/game/world/actIRegionSites';
import { regionSiteFootprintsSeparated } from '../../src/game/world/regionSiteReservations';
import { createRegionSettlementEnvelopeTest, createRegionSettlementPadTest } from '../../src/game/world/regionSuitability';
import { SETTLEMENT_PAD_APRON, SETTLEMENT_COURT_HALF_WIDTH } from '../../src/game/world/regionSettlementPads';
it('compares native pad acceptance against the same eight strict pilot roots',()=>{
  const results=[];
  for(let i=0;i<8;i++){
    const seed=Math.imul(i+1,0x85ebca6b)>>>0,start=performance.now();
    const p=buildActIRegionSiteCandidate(seed,{cellSize:20,bedCellSize:20,settlementMode:'native-pads'});
    const ms=Math.round(performance.now()-start);
    const attempts=p.attempts.map(a=>({seed:a.terrainSeed,failure:a.failure,steps:a.searchSteps,
      missing:a.evidence.filter(e=>!e.localCount).map(e=>e.id),
      settlement:a.evidence.filter(e=>e.envelopeCount!==undefined).map(e=>({id:e.id,local:e.localCount,envelope:e.envelopeCount,padRejected:e.padRejectedCount}))}));
    if(p.status==='rejected'){results.push({seed,status:p.status,ms,attempts});continue;}
    const {sites,settlementPadAudit:audit}=p.sitePlan;
    expect(sites).toHaveLength(ACT_I_REGION_SITE_SPECS.length);
    expect(audit?.allAccessClear).toBe(true);
    expect(audit?.buildingCount).toBe(7);
    expect(audit?.conservativeAnchorAudit.allRequiredReachable).toBe(true);
    const strict=createRegionSettlementPadTest(p.biomes),envelope=createRegionSettlementEnvelopeTest(p.biomes);
    for(const a of sites){
      const spec=ACT_I_REGION_SITE_SPECS.find(s=>s.id===a.id)!;
      expect(a.displacement).toBeLessThanOrEqual(spec.maxDisplacement);
      expect(sites.every(b=>a===b||regionSiteFootprintsSeparated(a,b))).toBe(true);
      if(a.kind!=='settlement')continue;
      expect(a.footprint.width).toBe(spec.halfWidth*2);
      expect(a.footprint.height).toBe(spec.halfHeight*2);
      expect(envelope(a.point,spec.halfWidth,spec.halfHeight)).toBe(true);
      expect(strict(a.point,SETTLEMENT_COURT_HALF_WIDTH,SETTLEMENT_COURT_HALF_WIDTH)).toBe(true);
      expect(a.settlementPads).toBeDefined();
      for(const b of a.settlementPads!.buildings){
        const o=b.obstacle;
        expect(strict({x:o.x+o.width/2,y:o.y+o.height/2},o.width/2+SETTLEMENT_PAD_APRON,o.height/2+SETTLEMENT_PAD_APRON)).toBe(true);
      }
    }
    results.push({seed,status:p.status,ms,attempts,selected:p.selectedAttempt,terrainSeed:p.terrainSeed,
      buildingCount:audit!.buildingCount,checkedSegments:audit!.checkedSegmentCount,blockedCells:audit!.additionalBlockedCellCount,
      sites:sites.map(a=>({id:a.id,x:a.point.x,y:a.point.y,displacement:a.displacement,
        buildingDisplacement:a.settlementPads?.maxBuildingDisplacement}))});
  }
  console.log('WG4B_PILOT '+JSON.stringify(results));
},120000);
