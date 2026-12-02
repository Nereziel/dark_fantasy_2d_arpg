// Temporary branch-only pilot: not part of the production integration.
import { it, expect } from 'vitest';
import { buildRegionMacroGeography } from '../../src/game/world/macroGeography';
import { buildRegionReplayPassPlan } from '../../src/game/world/regionReplayPasses';
import { buildRegionBiomeField } from '../../src/game/world/regionBiomes';
it('reports fixed eight-seed biome coverage and patch sizes at working resolution20',()=>{
  const results=[];
  for(let i=0;i<8;i++){
    const seed=Math.imul(i+1,0x85ebca6b)>>>0;
    const s=buildRegionReplayPassPlan(buildRegionMacroGeography(seed),{cellSize:20,bedCellSize:20}).surface;
    const start=performance.now(),b=buildRegionBiomeField(s,seed),ms=performance.now()-start;
    expect(b.coverage.reduce((n,c)=>n+c.area,0)).toBe(s.bounds.width*s.bounds.height);
    results.push({seed,ms:Math.round(ms),coverage:b.coverage.map(c=>({biome:c.biome,
      area:c.area,fraction:c.fraction,patches:c.patchCount,largest:c.largestPatchArea,
      smallPatches:c.smallPatchCount,smallArea:c.smallPatchArea,blockedArea:c.blockedArea,
      crossingArea:c.crossingArea}))});
  }
  console.log('WG3A_PILOT '+JSON.stringify(results));
},120000);
