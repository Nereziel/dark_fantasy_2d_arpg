// Temporary diagnostic pilot (not an integration file).
import { it,expect } from 'vitest';
import { buildActIRegionSiteCandidate,ACT_I_REGION_SITE_SPECS } from '../../src/game/world/actIRegionSites';
import { createRegionMixedDrySettlementEnvelopeTest,createRegionSettlementPadTest } from '../../src/game/world/regionSuitability';
import { SETTLEMENT_PAD_APRON,SETTLEMENT_COURT_HALF_WIDTH } from '../../src/game/world/regionSettlementPads';
it('compares native and mixed dry ecology on the same eight roots',()=>{
  const results=[];
  for(let i=0;i<8;i++){
    const seed=Math.imul(i+1,0x85ebca6b)>>>0;
    const start=performance.now(),native=buildActIRegionSiteCandidate(seed,{cellSize:20,bedCellSize:20,settlementMode:'native-pads'});
    const nativeMs=Math.round(performance.now()-start),startMixed=performance.now();
    const mixed=buildActIRegionSiteCandidate(seed,{cellSize:20,bedCellSize:20,settlementMode:'mixed-dry-pads'});
    const mixedMs=Math.round(performance.now()-startMixed);
    if(native.status==='accepted')expect(mixed.status).toBe('accepted');
    if(mixed.status==='accepted'){
      expect(mixed.worldSeed).toBe(seed);
      expect(mixed.sitePlan.sites).toHaveLength(12);
      expect(mixed.sitePlan.settlementPadAudit?.buildingCount).toBe(7);
      expect(mixed.sitePlan.settlementPadAudit?.allAccessClear).toBe(true);
      expect(mixed.sitePlan.settlementPadAudit?.conservativeAnchorAudit.allRequiredReachable).toBe(true);
      const envelope=createRegionMixedDrySettlementEnvelopeTest(mixed.biomes),pad=createRegionSettlementPadTest(mixed.biomes);
      for(const s of mixed.sitePlan.sites){
        const spec=ACT_I_REGION_SITE_SPECS.find(x=>x.id===s.id)!;
        expect(s.footprint.width).toBe(spec.halfWidth*2);expect(s.footprint.height).toBe(spec.halfHeight*2);
        if(!s.settlementPads)continue;
        expect(envelope(s.point,spec.halfWidth,spec.halfHeight)).toBe(true);
        expect(pad(s.point,SETTLEMENT_COURT_HALF_WIDTH,SETTLEMENT_COURT_HALF_WIDTH)).toBe(true);
        for(const a of s.settlementPads.buildings){
          const o=a.obstacle;expect(pad({x:o.x+o.width/2,y:o.y+o.height/2},o.width/2+SETTLEMENT_PAD_APRON,o.height/2+SETTLEMENT_PAD_APRON)).toBe(true);
        }
      }
    }
    const summarize=(p:typeof native)=>({status:p.status,attempts:p.attempts.map(a=>({seed:a.terrainSeed,failure:a.failure,missing:a.evidence.filter(e=>!e.localCount).map(e=>({id:e.id,envelope:e.envelopeCount}))})),
      ...(p.status==='accepted'?{selected:p.selectedAttempt,terrainSeed:p.terrainSeed,sites:p.sitePlan.sites.map(s=>({id:s.id,shift:Math.round(s.displacement)}))}:{})});
    results.push({seed,native:summarize(native),mixed:summarize(mixed),nativeMs,mixedMs});
  }
  console.log('WG4D_PILOT '+JSON.stringify(results));
},120000);
