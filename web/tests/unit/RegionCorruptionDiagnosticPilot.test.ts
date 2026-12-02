// Temporary diagnostic pilot, not part of integration.
import { it, expect } from 'vitest';
import { buildRegionCandidateWithAnchorPlacement } from '../../src/game/world/regionCandidateAcceptance';
import { buildRegionBiomeField, REGION_BIOMES } from '../../src/game/world/regionBiomes';
import { buildRegionCorruptionField, canPlaceRegionCorruptionSource, type RegionCorruptionSource } from '../../src/game/world/regionCorruption';
it('measures explicit resolved story-fixture corruption across eight full-size world seeds',()=>{
  const results=[];
  const anchors=[{id:'Town fixture',point:{x:1100,y:2100},maxDisplacement:160},
    {id:'North fixture',point:{x:3100,y:900},maxDisplacement:160},
    {id:'East fixture',point:{x:5500,y:2500},maxDisplacement:160},
    {id:'Crypt fixture',point:{x:4300,y:3400},maxDisplacement:160}];
  const specs=[{id:'crypt-fixture',anchor:'Crypt fixture',kind:'crypt',radius:960,strength:.9},
    {id:'ruin-fixture',anchor:'North fixture',kind:'ruin',radius:640,strength:.65},
    {id:'ritual-fixture',anchor:'East fixture',kind:'ritual',radius:800,strength:.95}] as const;
  for(let i=0;i<8;i++){
    const seed=Math.imul(i+1,0x85ebca6b)>>>0;
    const p=buildRegionCandidateWithAnchorPlacement(seed,anchors,{cellSize:20,bedCellSize:20});
    if(p.status==='rejected'){results.push({seed,status:p.status,attempts:p.attempts.length});continue;}
    const b=buildRegionBiomeField(p.plan.surface,seed),sources:RegionCorruptionSource[]=[];
    const skipped=[];
    for(const spec of specs){
      const point=p.resolvedAnchors!.find(a=>a.id===spec.anchor)!.point;
      if(!canPlaceRegionCorruptionSource(b,point)){skipped.push(spec.id);continue;}
      sources.push({id:spec.id,kind:spec.kind,radius:spec.radius,strength:spec.strength,point});
    }
    const start=performance.now(),f=buildRegionCorruptionField(b,sources),ms=performance.now()-start;
    expect(f.coverage.reduce((n,c)=>n+c.area,0)).toBe(p.bounds.width*p.bounds.height);
    expect(f.intensity.every((v,i)=>REGION_BIOMES[b.labels[i]!]!=='water-reservation'||v===0)).toBe(true);
    results.push({seed,status:p.status,terrainSeed:p.terrainSeed,attempts:p.attempts.length,ms:Math.round(ms*10)/10,
      sources:f.sources,skipped,coverage:f.coverage,evidence:f.sourceEvidence});
  }
  console.log('WG3C_PILOT '+JSON.stringify(results));
},120000);
