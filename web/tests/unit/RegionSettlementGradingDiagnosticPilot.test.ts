// Temporary diagnostic pilot (not an integration file).
import { it, expect } from 'vitest';
import { buildActIRegionSiteCandidate, ACT_I_REGION_SITE_SPECS } from '../../src/game/world/actIRegionSites';
import { buildRegionMacroGeography } from '../../src/game/world/macroGeography';
import { buildRegionReplayPassPlan, regionReplayDrainageUnchanged } from '../../src/game/world/regionReplayPasses';
import { buildRegionBiomeField } from '../../src/game/world/regionBiomes';
import { inspectRegionSettlementEnvelope, type RegionSiteVeto } from '../../src/game/world/regionSuitability';
import { analyzeRegionSurfaceConnectivity } from '../../src/game/world/regionSurfaceConnectivity';
import { MAX_SETTLEMENT_GRADE_REPLAYS, MAX_SETTLEMENT_GRADE_PROPOSALS } from '../../src/game/world/regionSettlementGradingSearch';
it('measures grading acceptance and envelope vetoes for the same eight world roots',()=>{
  const results=[];
  for(let i=0;i<8;i++){
    const seed=Math.imul(i+1,0x85ebca6b)>>>0,start=performance.now();
    const p=buildActIRegionSiteCandidate(seed,{cellSize:20,bedCellSize:20,settlementMode:'graded-pads'});
    const ms=Math.round(performance.now()-start);
    const attempts=p.attempts.map(a=>({seed:a.terrainSeed,failure:a.failure,grading:a.grading,
      missing:a.evidence.filter(e=>!e.localCount).map(e=>({id:e.id,envelope:e.envelopeCount}))}));
    for(const a of p.attempts){
      expect(a.grading!.replayCount).toBeLessThanOrEqual(MAX_SETTLEMENT_GRADE_REPLAYS);
      expect(a.grading!.proposalCount).toBeLessThanOrEqual(MAX_SETTLEMENT_GRADE_PROPOSALS);
    }
    const vetoes=[];
    for(const a of p.attempts){
      const missing=a.evidence.filter(e=>e.envelopeCount===0&&e.localCount===0);
      if(!missing.length)continue;
      const t=buildRegionReplayPassPlan(buildRegionMacroGeography(a.terrainSeed),{cellSize:20,bedCellSize:20}).surface;
      const b=buildRegionBiomeField(t,seed),g=analyzeRegionSurfaceConnectivity(t);
      for(const m of missing){
        const spec=ACT_I_REGION_SITE_SPECS.find(s=>s.id===m.id)!;
        const target={x:spec.anchor.x*t.bounds.width,y:spec.anchor.y*t.bounds.height};
        let considered=0,unwalkable=0,outside=0,valid=0,minVetoCount=Infinity;
        const counts={blocked:0,water:0,crossing:0,grade:0,waterDistance:0,biome:0};
        const only={...counts};
        for(let id=0;id<g.componentBySample.length;id++){
          const x=id%g.columns*40+20,y=Math.floor(id/g.columns)*40+20;
          if(Math.hypot(x-target.x,y-target.y)>spec.maxDisplacement)continue;
          if(g.componentBySample[id]!<0){unwalkable++;continue;}
          const result=inspectRegionSettlementEnvelope(b,{x,y},spec.halfWidth,spec.halfHeight);
          if(result.outside){outside++;continue;}
          considered++;
          const keys=(Object.keys(counts) as RegionSiteVeto[]).filter(k=>result.counts[k]>0);
          for(const k of keys)counts[k]++;
          if(keys.length===1)only[keys[0]!]++;
          if(!keys.length)valid++;
          minVetoCount=Math.min(minVetoCount,keys.length);
        }
        expect(valid).toBe(0);
        vetoes.push({terrainSeed:a.terrainSeed,id:m.id,considered,unwalkable,outside,counts,only,
          minVetoCount:Number.isFinite(minVetoCount)?minVetoCount:null});
      }
    }
    if(p.status==='accepted'){
      expect(p.sitePlan.sites).toHaveLength(12);
      expect(p.sitePlan.settlementPadAudit?.buildingCount).toBe(7);
      expect(p.sitePlan.settlementPadAudit?.allAccessClear).toBe(true);
      expect(p.sitePlan.settlementPadAudit?.conservativeAnchorAudit.allRequiredReachable).toBe(true);
      if(p.attempts[p.selectedAttempt]!.grading!.trials.some(t=>t.result==='accepted')){
        const native=buildRegionReplayPassPlan(buildRegionMacroGeography(p.terrainSeed),{cellSize:20,bedCellSize:20}).surface;
        expect(regionReplayDrainageUnchanged(native,p.terrain.surface)).toBe(true);
        expect(native.barriers).toEqual(p.terrain.surface.barriers);
      }
    }
    results.push({seed,status:p.status,ms,attempts,vetoes});
  }
  console.log('WG4C_PILOT '+JSON.stringify(results));
},120000);
