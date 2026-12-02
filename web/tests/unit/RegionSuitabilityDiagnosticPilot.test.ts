// Temporary branch-only pilot, not part of integration.
import { it, expect } from 'vitest';
import { buildRegionMacroGeography } from '../../src/game/world/macroGeography';
import { buildRegionReplayPassPlan } from '../../src/game/world/regionReplayPasses';
import { buildRegionBiomeField } from '../../src/game/world/regionBiomes';
import { buildRegionSuitability } from '../../src/game/world/regionSuitability';
it('measures contextual suitability for eight fixed full-size replay regions',()=>{
  const results=[];
  for(let i=0;i<8;i++){
    const seed=Math.imul(i+1,0x85ebca6b)>>>0;
    const s=buildRegionReplayPassPlan(buildRegionMacroGeography(seed),{cellSize:20,bedCellSize:20}).surface;
    const b=buildRegionBiomeField(s,seed);
    const start=performance.now(),f=buildRegionSuitability(b),ms=performance.now()-start;
    expect(f.coverage.find(c=>c.kind==='road')!.sampleCount).toBe(f.connectivity.walkableSampleCount);
    results.push({seed,ms:Math.round(ms*10)/10,components:f.connectivity.components.length,coverage:f.coverage});
  }
  console.log('WG3B_PILOT '+JSON.stringify(results));
},120000);
